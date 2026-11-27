import { stat } from "node:fs/promises"
import { homedir } from "node:os"
import { resolve } from "node:path"

type Location = { directory: string }

interface PathContext {
  location: Location | undefined
  renderer: {
    currentFocusedEditor: unknown
    getSelection(): {
      selectedRenderables: readonly unknown[]
      getSelectedText(): string
    } | null | undefined
    keyInput: {
      prependListener(event: "keypress", listener: () => void): unknown
      off(event: "keypress", listener: () => void): unknown
    }
  }
  keymap: { pending(): readonly unknown[] }
  data: {
    session: { get(id: string): { location?: Location | undefined } | undefined }
    location: { default(): Location | undefined }
  }
  ui: { router: { current(): { type: string; sessionID?: string } | undefined } }
}

type SelectedPath = { path: string; line?: string }
type PathTarget =
  | { status: "ready"; directory: string; selection?: SelectedPath }
  | { status: "no-directory" }
  | { status: "invalid-selection" }

const wrappers = [
  ["**", "**"], ["__", "__"], ["*", "*"], ["_", "_"],
  ["`", "`"], ['"', '"'], ["'", "'"], ["“", "”"], ["‘", "’"],
  ["(", ")"], ["[", "]"], ["{", "}"], ["<", ">"],
] as const

async function existingPath(directory: string, path: string, allowDirectories: boolean) {
  if (!path || /[\r\n]/.test(path)) return
  const absolute = resolve(directory, path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : path)
  try {
    const info = await stat(absolute)
    if (info.isFile() || (allowDirectories && info.isDirectory())) return absolute
  } catch {
    return
  }
}

async function resolveSelection(directory: string, text: string, allowDirectories: boolean): Promise<SelectedPath | undefined> {
  let path = text
  while (path) {
    const exactPath = await existingPath(directory, path, allowDirectories)
    if (exactPath) return { path: exactPath }

    const position = path.match(/:(\d+)(?::\d+|[-–]\d*)?$/)
    if (position && Number(position[1]) >= 1) {
      const file = await existingPath(directory, path.slice(0, -position[0].length), false)
      if (file) return { path: file, line: position[1] }
    }

    const wrapper = wrappers.find(([start, end]) =>
      path.length >= start.length + end.length && path.startsWith(start) && path.endsWith(end))
    if (wrapper) path = path.slice(wrapper[0].length, -wrapper[1].length)
    else if (/[,:.;!?…)\]}>`"'”’]$/.test(path)) path = path.slice(0, -1)
    else if (/^[`"'“‘]/.test(path)) path = path.slice(1)
    else break
  }
}

export function trackSelectedPath(context: PathContext, { allowDirectories = false } = {}) {
  const readSelection = (sessionID: string | undefined) => {
    if (!sessionID) return
    const selected = context.renderer.getSelection()
    const editor = context.renderer.currentFocusedEditor
    if (!selected || (editor && selected.selectedRenderables.includes(editor))) return
    const text = selected.getSelectedText().trim()
    if (text) return { text, sessionID }
  }
  const currentSessionID = () => {
    const route = context.ui.router.current()
    if (route?.type === "session") return route.sessionID
  }

  let captured: ReturnType<typeof readSelection>
  const captureSelection = () => {
    // The leader key can clear the highlight before the command runs.
    if (context.renderer.getSelection() || context.keymap.pending().length === 0) {
      captured = readSelection(currentSessionID())
    }
  }
  context.renderer.keyInput.prependListener("keypress", captureSelection)

  return {
    async read(fromKeyboard: boolean): Promise<PathTarget> {
      const sessionID = currentSessionID()
      const selected = readSelection(sessionID) ?? (fromKeyboard && captured?.sessionID === sessionID ? captured : undefined)
      captured = undefined

      const sessionDirectory = sessionID ? context.data.session.get(sessionID)?.location?.directory : undefined
      const directory = sessionDirectory || (context.location ?? context.data.location.default())?.directory
      if (!directory) return { status: "no-directory" }
      if (!selected) return { status: "ready", directory }

      const selection = await resolveSelection(directory, selected.text, allowDirectories)
      if (!selection) return { status: "invalid-selection" }
      return { status: "ready", directory, selection }
    },
    dispose() {
      context.renderer.keyInput.off("keypress", captureSelection)
    },
  }
}
