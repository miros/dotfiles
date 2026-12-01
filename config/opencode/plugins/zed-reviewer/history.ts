import { homedir } from "node:os"
import path from "node:path"

export const HISTORY_FILE = path.join(homedir(), "zed-reviewer")

export function historyHeader() {
  return `## ${new Date().toLocaleString("sv-SE")}\n\n`
}
