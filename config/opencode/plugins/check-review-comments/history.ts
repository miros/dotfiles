import { homedir } from "node:os"
import path from "node:path"

export const HISTORY_FILE = path.join(homedir(), "check-review-comments")

export function historyHeader() {
  return `## ${new Date().toLocaleString("sv-SE")}\n\n`
}
