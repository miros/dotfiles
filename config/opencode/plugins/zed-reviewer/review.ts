export interface SplitSelection {
  readonly lines: readonly string[]
  /** Index of the first selection line that belongs to the trailing review comment. */
  readonly commentStart: number
  /** Index of the last selection line that belongs to the trailing review comment. */
  readonly commentEnd: number
  readonly code: string
  readonly comment: string
}

export interface Located {
  /** 0-based file line where the selection starts. */
  readonly startLine: number
  readonly startColumn: number
  /** Text between the selection end and the end of its last line. */
  readonly rest: string
}

const LINE_COMMENT = /^(\/\/+!?|#(?![[!])|--)/
const BLOCKS = [
  { open: "/*", close: "*/" },
  { open: "<!--", close: "-->" },
] as const

export function normalizeNewlines(text: string) {
  return text.replace(/\r\n?/g, "\n")
}

function blockStart(lines: readonly string[], end: number) {
  const last = lines[end].trim()
  for (const block of BLOCKS) {
    if (!last.endsWith(block.close)) continue
    for (let index = end; index >= 0; index--) {
      if (lines[index].trim().startsWith(block.open)) return { index, block }
    }
  }
}

function stripLineComment(line: string) {
  return line.trim().replace(LINE_COMMENT, "").replace(/^ /, "")
}

function stripBlockComment(lines: readonly string[], block: (typeof BLOCKS)[number]) {
  return lines.map((line, index) => {
    let text = line.trim()
    if (index === 0) text = text.slice(block.open.length)
    if (index === lines.length - 1) text = text.slice(0, text.length - block.close.length)
    if (block.open === "/*" && index > 0) text = text.replace(/^\*(?!\/)/, "")
    return text.trim()
  })
}

function trimBlankEdges(lines: string[]) {
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines
}

/** Splits a selection into code and the comment lines at its end. Without such comment lines, the whole selection is code. */
export function splitSelection(selected: string): SplitSelection | undefined {
  const lines = normalizeNewlines(selected).split("\n")
  let commentEnd = lines.length - 1
  while (commentEnd >= 0 && !lines[commentEnd].trim()) commentEnd--
  if (commentEnd < 0) return

  const commentParts: string[][] = []
  let index = commentEnd
  while (index >= 0) {
    const line = lines[index].trim()
    if (LINE_COMMENT.test(line)) {
      commentParts.unshift([stripLineComment(line)])
      index--
      continue
    }
    const block = blockStart(lines, index)
    if (!block) break
    commentParts.unshift(stripBlockComment(lines.slice(block.index, index + 1), block.block))
    index = block.index - 1
  }

  const comment = trimBlankEdges(commentParts.flat().map((line) => line.trimEnd())).join("\n")
  const commentStart = comment ? index + 1 : commentEnd + 1
  const code = trimBlankEdges(lines.slice(0, commentStart)).join("\n")
  return { lines, commentStart, commentEnd, code, comment }
}

/** Finds the occurrence of the selection that contains the 1-based cursor row. */
export function locateSelection(content: string, selected: string, cursorRow: number): Located | undefined {
  const target = cursorRow - 1
  const selectedLineCount = selected.split("\n").length
  let offset = content.indexOf(selected)
  while (offset >= 0) {
    const before = content.slice(0, offset)
    const startLine = before.split("\n").length - 1
    if (startLine <= target && target <= startLine + selectedLineCount - 1) {
      const startColumn = offset - (before.lastIndexOf("\n") + 1)
      const end = offset + selected.length
      const lineEnd = content.indexOf("\n", end)
      const rest = content.slice(end, lineEnd < 0 ? content.length : lineEnd)
      return { startLine, startColumn, rest }
    }
    offset = content.indexOf(selected, offset + 1)
  }
}

/** Removes the review comment lines from the file content, or explains why it cannot. */
export function removeComment(content: string, split: SplitSelection, located: Located): string | { error: string } {
  if (!split.comment) return content
  const lines = content.split("\n")
  const first = located.startLine + split.commentStart
  const last = located.startLine + split.commentEnd
  const startsMidLine = split.commentStart === 0 && lines[first].slice(0, located.startColumn).trim() !== ""
  const endsBeforeCode = split.commentEnd === split.lines.length - 1
    && !LINE_COMMENT.test(split.lines[split.commentEnd].trim()) && located.rest.trim() !== ""
  if (startsMidLine || endsBeforeCode) {
    return { error: "The review comment shares a line with code" }
  }
  lines.splice(first, last - first + 1)
  return lines.join("\n")
}

export function fenceFor(code: string) {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((match) => match[0].length))
  return "`".repeat(Math.max(3, longest + 1))
}

function lineRange(start: number, end: number) {
  return start === end ? `${start}` : `${start}-${end}`
}

/** Builds the text inserted into the OpenCode prompt. */
export function formatReview(file: string, split: SplitSelection, located: Located) {
  const language = file.includes(".") ? file.slice(file.lastIndexOf(".") + 1) : ""
  if (!split.code) {
    const start = located.startLine + split.commentStart + 1
    return `${file}:${lineRange(start, located.startLine + split.commentEnd + 1)}\n${split.comment}`
  }
  const start = located.startLine + split.lines.findIndex((line) => line.trim()) + 1
  const end = start + split.code.split("\n").length - 1
  const fence = fenceFor(split.code)
  const comment = split.comment ? `\n${split.comment}` : ""
  return `${file}:${lineRange(start, end)}\n${fence}${language}\n${split.code}\n${fence}${comment}`
}
