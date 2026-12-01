import { execFile } from "node:child_process"
import { appendFile, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { HISTORY_FILE, historyHeader } from "./history"

export const MARKER = "@oc"

export interface Marker {
  /** 0-based index of the line with the marker. */
  readonly line: number
  /** 0-based index of the last comment line, including continuation lines. */
  readonly end: number
  /** Code before the comment on the marker line; empty when the line has only the comment. */
  readonly code: string
  readonly text: string
}

const MARKER_LINE = new RegExp(String.raw`^(.*?)(\/\/+|#|--|\/\*|<!--)\s*${MARKER}\b(.*)$`)
const BLOCK_CLOSE: Record<string, string> = { "/*": "*/", "<!--": "-->" }
const RUN_OPTIONS = { maxBuffer: 64 * 1024 * 1024 }

const run = promisify(execFile)

function normalizeNewlines(text: string) {
  return text.replace(/\r\n?/g, "\n")
}

function fenceFor(code: string) {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((match) => match[0].length))
  return "`".repeat(Math.max(3, longest + 1))
}

function parseMarkerLine(line: string) {
  const match = MARKER_LINE.exec(line)
  if (!match) return
  const [, code, open, rest] = match
  const close = BLOCK_CLOSE[open]
  if (!close) return { code, open, text: rest.trim(), block: false }
  const body = rest.trimEnd()
  if (!body.endsWith(close)) return
  return { code, open, text: body.slice(0, -close.length).trim(), block: true }
}

function continuationText(line: string, open: string) {
  const trimmed = line.trim()
  if (!trimmed.startsWith(open) || MARKER_LINE.test(line)) return
  return trimmed.slice(open.length).trim()
}

function trimBlankEdges(lines: string[]) {
  while (lines.length && !lines[0]) lines.shift()
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  return lines
}

/** Finds @oc comments whose marker line is changed. A comment continues on the next changed lines with the same line comment syntax. */
export function findMarkers(lines: readonly string[], isChanged: (index: number) => boolean): Marker[] {
  const markers: Marker[] = []
  for (let index = 0; index < lines.length; index++) {
    const parsed = parseMarkerLine(lines[index])
    if (!parsed || !isChanged(index)) continue
    const text = [parsed.text]
    let end = index
    while (!parsed.block && end + 1 < lines.length && isChanged(end + 1)) {
      const next = continuationText(lines[end + 1], parsed.open)
      if (next === undefined) break
      text.push(next)
      end++
    }
    markers.push({ line: index, end, code: parsed.code.trimEnd(), text: trimBlankEdges(text).join("\n") })
    index = end
  }
  return markers
}

export interface Target {
  /** 1-based line in the updated lines. */
  readonly line: number
  /** The code line the comment refers to; undefined when the file has no code. */
  readonly code?: string
}

/** Removes the comments and returns the code line each comment refers to in the updated lines. */
export function removeMarkers(lines: readonly string[], markers: readonly Marker[]) {
  const kept = [...lines]
  const deleted = new Set<number>()
  for (const marker of markers) {
    if (marker.code.trim()) kept[marker.line] = marker.code
    else deleted.add(marker.line)
    for (let index = marker.line + 1; index <= marker.end; index++) deleted.add(index)
  }
  const updated = kept.filter((_, index) => !deleted.has(index))
  const targets = markers.map((marker): Target => {
    const position = marker.line - [...deleted].filter((line) => line < marker.line).length
    if (marker.code.trim()) return { line: position + 1, code: updated[position] }
    let index = position - 1
    while (index >= 0 && !updated[index].trim()) index--
    // A comment at the top of a file has no code above it, so it refers to the code below.
    if (index < 0) {
      index = position
      while (index < updated.length && !updated[index].trim()) index++
    }
    if (index < updated.length) return { line: index + 1, code: updated[index] }
    return { line: Math.max(updated.length, 1) }
  })
  return { lines: updated, targets }
}

/** Reads the 0-based working tree line indexes that `git diff -U0` reports as added or changed. */
export function changedLines(diff: string) {
  const changed = new Set<number>()
  for (const match of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(match[1]) - 1
    const count = match[2] === undefined ? 1 : Number(match[2])
    for (let index = 0; index < count; index++) changed.add(start + index)
  }
  return changed
}

export const PROMPT_HEADER = `My ${MARKER} code comments, removed from the files (not in git diff):`

export function formatComment(file: string, line: string, text: string, code?: string) {
  const parts = [`${file}:${line}`]
  if (code?.trim()) {
    const fence = fenceFor(code)
    parts.push(`${fence}${path.extname(file).slice(1)}\n${code.trim()}\n${fence}`)
  }
  if (text) parts.push(text)
  return parts.join("\n")
}

async function git(directory: string, args: string[]) {
  return (await run("git", args, { ...RUN_OPTIONS, cwd: directory })).stdout
}

/** Without git history, every line counts as changed. */
async function changedLineFilter(directory: string) {
  const all = () => true
  try {
    await git(directory, ["rev-parse", "--verify", "HEAD"])
  } catch {
    return async () => all
  }
  return async (file: string) => {
    try {
      await git(directory, ["ls-files", "--error-unmatch", "--", file])
    } catch {
      return all
    }
    const changed = changedLines(await git(directory, ["diff", "-U0", "--no-color", "--no-ext-diff", "HEAD", "--", file]))
    return (index: number) => changed.has(index)
  }
}

async function filesWithMarker(directory: string) {
  try {
    const args = ["--files-with-matches", "--fixed-strings", "--hidden", "--glob", "!.git", "--null", "--", MARKER, "."]
    const { stdout } = await run("rg", args, { ...RUN_OPTIONS, cwd: directory })
    return stdout.split("\0").filter(Boolean).map((file) => path.resolve(directory, file)).sort()
  } catch (error) {
    // rg exits with 1 when nothing matches.
    if ((error as { code?: unknown }).code === 1) return []
    throw error
  }
}

/** Removes uncommitted @oc comments under the directory, logs them to the history file and returns the prompt text. */
export async function collectComments(directory: string, historyFile = HISTORY_FILE) {
  const isChangedIn = await changedLineFilter(directory)
  const edits: { file: string; content: string }[] = []
  const prompt: string[] = []
  const history: string[] = []
  for (const file of await filesWithMarker(directory)) {
    const original = await readFile(file, "utf8")
    const lines = normalizeNewlines(original).split("\n")
    const markers = findMarkers(lines, await isChangedIn(file))
    if (!markers.length) continue
    const updated = removeMarkers(lines, markers)
    const eol = original.includes("\r\n") ? "\r\n" : "\n"
    edits.push({ file, content: updated.lines.join(eol) })
    markers.forEach((marker, index) => {
      const target = updated.targets[index]
      const range = marker.line === marker.end ? `${marker.line + 1}` : `${marker.line + 1}-${marker.end + 1}`
      history.push(formatComment(file, range, marker.text, target.code))
      prompt.push(formatComment(file, `${target.line}`, marker.text, target.code))
    })
  }
  if (!history.length) return ""
  await appendFile(historyFile, `${historyHeader()}${history.join("\n\n")}\n\nstatus: collected by /check-review-comments\n\n`)
  for (const edit of edits) await writeFile(edit.file, edit.content)
  return [PROMPT_HEADER, ...prompt].join("\n\n")
}
