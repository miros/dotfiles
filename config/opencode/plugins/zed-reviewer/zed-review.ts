import { appendFile, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { formatReview, locateSelection, normalizeNewlines, removeComment, splitSelection } from "./review"

const HISTORY_FILE = path.join(homedir(), "zed-reviewer")

type ReviewResult =
  | { status: "delivered"; sessionID: string }
  | { status: "failed"; message: string }

function fail(message: string): never {
  console.error(message)
  Bun.spawnSync([
    "osascript",
    "-e", "on run argv",
    "-e", "display notification (item 1 of argv) with title \"Zed reviewer\"",
    "-e", "end run",
    message,
  ])
  process.exit(1)
}

function sendReview(text: string): ReviewResult {
  const result = Bun.spawnSync([
    "opencode", "api", "post", "/api/rpc/zed-reviewer/review", "--data", JSON.stringify({ input: { text } }),
  ])
  const stdout = result.stdout.toString()
  const stderr = result.stderr.toString()
  try {
    const body = JSON.parse(stdout) as { output?: { sessionID?: string }; message?: string }
    const sessionID = body.output?.sessionID
    if (result.exitCode === 0 && sessionID) return { status: "delivered", sessionID }
    return { status: "failed", message: body.message ?? (stderr.trim() || stdout.trim()) }
  } catch {
    return { status: "failed", message: stderr.trim() || stdout.trim() || `opencode exited with code ${result.exitCode}` }
  }
}

const selected = process.env.ZED_SELECTED_TEXT
const file = process.env.ZED_FILE
const row = Number(process.env.ZED_ROW)
if (!selected?.trim()) fail("Select code with a review comment at the end")
if (!file || !Number.isInteger(row)) fail("Zed did not pass the file and cursor row")

const split = splitSelection(selected)
if (!split) fail("The selection must end with a comment")

const original = await readFile(file, "utf8")
const eol = original.includes("\r\n") ? "\r\n" : "\n"
const content = normalizeNewlines(original)
const located = locateSelection(content, normalizeNewlines(selected), row)
if (!located) fail("The selection was not found in the saved file")

const updated = removeComment(content, split, located)
if (typeof updated !== "string") fail(updated.error)

const text = formatReview(file, split, located)
await appendFile(HISTORY_FILE, `## ${new Date().toLocaleString("sv-SE")}\n\n${text}\n\n`)

const result = sendReview(text)
if (result.status === "failed") {
  await appendFile(HISTORY_FILE, `status: not delivered: ${result.message}\n\n`)
  fail(result.message)
}

if ((await readFile(file, "utf8")) !== original) {
  await appendFile(HISTORY_FILE, `status: delivered to ${result.sessionID}, comment kept: file changed\n\n`)
  fail("The file changed while sending; the review comment was kept")
}
await writeFile(file, eol === "\n" ? updated : updated.replaceAll("\n", eol))
await appendFile(HISTORY_FILE, `status: delivered to ${result.sessionID}\n\n`)
