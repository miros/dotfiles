import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { Plugin } from "@opencode/plugin/tui"
import type { KeymapCommand, KeymapLayer } from "@opencode/plugin/tui/context"
import * as childProcess from "node:child_process"
import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import plugin from "./tui"

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  mock.restore()
})

function createHarness(text?: string) {
  const directory = mkdtempSync(join(tmpdir(), "open-default-test-"))
  const file = join(directory, "some file.ts")
  const folder = join(directory, "some folder")
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  writeFileSync(file, "export const value = 1\n")
  mkdirSync(folder)

  const keyInput = new EventEmitter()
  let leaderPending = false
  let command: KeymapCommand | undefined
  const execFile = spyOn(childProcess, "execFile").mockReturnValue({} as childProcess.ChildProcess)
  const toast = mock(() => {})
  const context = {
    renderer: {
      keyInput,
      getSelection: () => text === undefined ? null : {
        getSelectedText: () => text,
        selectedRenderables: [],
      },
    },
    data: { session: { get: () => ({ location: { directory } }) } },
    keymap: {
      pending: () => leaderPending ? [{ key: "leader" }] : [],
      layer: (factory: () => KeymapLayer) => { command = factory().commands?.[0] },
    },
    ui: {
      router: { current: () => ({ type: "session", sessionID: "session-a" }) },
      toast: { show: toast },
    },
  } as unknown as Plugin.Context
  const stop = plugin.setup(context) as () => void
  cleanups.push(stop)
  if (!command) throw new Error("Open command was not registered")
  const openCommand = command

  return {
    directory, file, folder, command: openCommand, execFile, toast,
    failOpen(stderr: string) {
      const callback = execFile.mock.calls.at(-1)?.find(arg => typeof arg === "function")
      if (!callback) throw new Error("No open callback to fail")
      callback(new Error("open failed"), "", stderr)
    },
    pressLeader() {
      keyInput.emit("keypress")
      text = undefined
      leaderPending = true
    },
    pressO() {
      keyInput.emit("keypress")
      leaderPending = false
      return openCommand.run(undefined, {} as NonNullable<Parameters<KeymapCommand["run"]>[1]>)
    },
  }
}

test("opens the file from a line reference after the leader clears the selection", async () => {
  const view = createHarness("`some file.ts:42:7`")
  expect(view.command.bind).toBe("<leader>o,alt+o")
  view.pressLeader()
  expect(view.execFile).not.toHaveBeenCalled()
  await view.pressO()
  expect(view.execFile).toHaveBeenCalledWith("/usr/bin/open", [view.file], expect.any(Function))
})

test("opens a selected folder", async () => {
  const view = createHarness("some folder")
  await view.command.run()
  expect(view.execFile).toHaveBeenCalledWith("/usr/bin/open", [view.folder], expect.any(Function))
})

test("opens the file's containing folder when no app can open the file", async () => {
  const view = createHarness("some folder/build.apk")
  const file = join(view.folder, "build.apk")
  writeFileSync(file, "")
  await view.command.run()
  expect(view.execFile).toHaveBeenNthCalledWith(1, "/usr/bin/open", [file], expect.any(Function))

  view.failOpen("Error Domain=NSOSStatusErrorDomain Code=-10814 \"kLSApplicationNotFoundErr\"")

  expect(view.execFile).toHaveBeenNthCalledWith(2, "/usr/bin/open", [view.folder], expect.any(Function))
  expect(view.toast).not.toHaveBeenCalled()
})

test("reports other open errors without opening the containing folder", async () => {
  const view = createHarness("some file.ts")
  await view.command.run()

  view.failOpen("Permission denied\n")

  expect(view.execFile).toHaveBeenCalledTimes(1)
  expect(view.toast).toHaveBeenCalledWith({
    title: "Open with Default App",
    message: "Permission denied",
    variant: "error",
  })
})

test("opens the session folder without a selection", async () => {
  const view = createHarness()
  await view.command.run()
  expect(view.execFile).toHaveBeenCalledWith("/usr/bin/open", [view.directory], expect.any(Function))
})

test("shows an error for an invalid selection without opening the session folder", async () => {
  const view = createHarness("missing.ts")
  await view.command.run()
  expect(view.execFile).not.toHaveBeenCalled()
  expect(view.toast).toHaveBeenCalledWith({
    title: "Open with Default App",
    message: "Select an existing file or folder path",
    variant: "error",
  })
})
