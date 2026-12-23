import { afterEach, expect, mock, test } from "bun:test"
import type { SessionMessageInfo } from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import type { KeymapCommand } from "@opencode/plugin/tui/context"
import { BoxRenderable, ScrollBoxRenderable } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import plugin from "./tui"

type Row = { id: string; height: number }

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

const VIEW_HEIGHT = 10
const user = (id: string) => ({ id, type: "user", text: id }) as SessionMessageInfo
const reply = (id: string) => ({ id, type: "assistant", content: [{ type: "text", text: id }] }) as unknown as SessionMessageInfo

const MESSAGES = [user("u1"), reply("step1"), reply("a1"), user("u2"), reply("step2"), reply("a2")]
const ROWS: Row[] = [
  { id: "u1", height: 3 },
  { id: "step1", height: 20 },
  { id: "a1", height: 20 },
  { id: "u2", height: 3 },
  { id: "step2", height: 20 },
  { id: "a2", height: 20 },
]

async function createHarness(options: {
  rows?: Row[]
  messages?: SessionMessageInfo[]
  renderedFrom?: number
  loadedFrom?: number
} = {}) {
  const rows = options.rows ?? ROWS
  const allMessages = options.messages ?? MESSAGES
  let renderedFrom = options.renderedFrom ?? 0
  let loadedFrom = options.loadedFrom ?? 0
  const setup = await createTestRenderer({ width: 40, height: VIEW_HEIGHT })
  const { renderer } = setup
  cleanups.push(() => renderer.destroy())

  const scrollBox = new ScrollBoxRenderable(renderer, {
    height: VIEW_HEIGHT,
    stickyScroll: true,
    stickyStart: "bottom",
    verticalScrollbarOptions: { visible: false },
    horizontalScrollbarOptions: { visible: false },
  })
  renderer.root.add(scrollBox)
  const createRow = (row: Row) => new BoxRenderable(renderer, { id: row.id, height: row.height, marginTop: 1, flexShrink: 0 })
  for (const row of rows.slice(renderedFrom)) scrollBox.add(createRow(row))

  const dispatch = mock((command: string) => {
    if (command !== "session.line.up" || renderedFrom === 0) return
    renderedFrom--
    loadedFrom = Math.min(loadedFrom, renderedFrom)
    scrollBox.add(createRow(rows[renderedFrom]!), 0)
    scrollBox.afterLayout(() => scrollBox.scrollBy(-1))
  })
  const commands: KeymapCommand[] = []
  const cleanup = plugin.setup({
    renderer,
    data: {
      session: {
        get: () => ({ id: "s1" }),
        message: { list: () => allMessages.slice(loadedFrom) },
      },
    },
    keymap: {
      dispatch,
      layer: (factory: () => { commands: KeymapCommand[] }) => commands.push(...factory().commands),
    },
    ui: { router: { current: () => ({ type: "session", sessionID: "s1" }) } },
  } as unknown as Plugin.Context)
  if (typeof cleanup === "function") cleanups.push(() => void cleanup())

  await setup.renderOnce()
  await setup.renderOnce()

  return {
    scrollBox,
    dispatch,
    render: setup.renderOnce,
    offset: (id: string) => scrollBox.findDescendantById(id)!.y - scrollBox.viewport.y,
    addRow: (row: Row) => scrollBox.add(createRow(row)),
    pressWithoutRender: (key: "alt+[" | "alt+]") => {
      void commands.find(command => command.bind === key)!.run()
    },
    async press(key: "alt+[" | "alt+]") {
      let done = false
      const run = Promise.resolve(commands.find(command => command.bind === key)!.run()).then(() => { done = true })
      while (!done) {
        await setup.renderOnce()
        await Bun.sleep(1)
      }
      await run
      await setup.renderOnce()
      await setup.renderOnce()
    },
  }
}

test("alt+[ and alt+] move between prompts and final replies", async () => {
  const view = await createHarness()

  await view.press("alt+[")
  expect(view.offset("a2")).toBe(1)
  await view.press("alt+[")
  expect(view.offset("u2")).toBe(0)
  await view.press("alt+[")
  expect(view.offset("a1")).toBe(1)
  await view.press("alt+[")
  expect(view.offset("u1")).toBe(0)

  await view.press("alt+]")
  expect(view.offset("a1")).toBe(1)
  await view.press("alt+]")
  expect(view.offset("u2")).toBe(0)
  await view.press("alt+]")
  expect(view.offset("a2")).toBe(1)
})

const SHORT_LAST_TURN = {
  messages: [user("u1"), reply("a1"), user("u2"), reply("a2")],
  rows: [{ id: "u1", height: 3 }, { id: "a1", height: 20 }, { id: "u2", height: 1 }, { id: "a2", height: 2 }],
}

test("alt+[ skips a visible prompt and reply", async () => {
  const view = await createHarness(SHORT_LAST_TURN)
  await view.press("alt+[")
  expect(view.offset("a1")).toBe(1)

  await view.press("alt+]")
  view.scrollBox.scrollTo(view.scrollBox.scrollHeight)
  await view.render()
  await view.press("alt+[")
  expect(view.offset("a1")).toBe(1)
})

test("alt+[ goes to the start of a partly visible reply", async () => {
  const view = await createHarness()
  await view.press("alt+[")
  view.scrollBox.scrollBy(5)
  await view.render()
  expect(view.offset("a2")).toBe(-4)
  await view.press("alt+[")
  expect(view.offset("a2")).toBe(1)
})

test("alt+] skips fully visible stops", async () => {
  const view = await createHarness({
    messages: [user("u1"), reply("a1"), user("u2"), reply("a2")],
    rows: [{ id: "u1", height: 1 }, { id: "a1", height: 2 }, { id: "u2", height: 20 }, { id: "a2", height: 20 }],
  })
  view.scrollBox.scrollTo(0)
  await view.render()
  await view.press("alt+]")
  expect(view.offset("u2")).toBe(0)
})

test("alt+] moves a partly visible reply to the top", async () => {
  const view = await createHarness({
    messages: [user("u1"), reply("a1")],
    rows: [{ id: "u1", height: 3 }, { id: "a1", height: 30 }],
  })
  view.scrollBox.scrollTo(0)
  await view.render()
  expect(view.offset("a1")).toBeLessThan(VIEW_HEIGHT)
  await view.press("alt+]")
  expect(view.offset("a1")).toBe(1)
})

test("alt+] stays in place when nothing below is hidden", async () => {
  const view = await createHarness(SHORT_LAST_TURN)
  const before = view.scrollBox.scrollTop
  await view.press("alt+]")
  expect(view.scrollBox.scrollTop).toBe(before)
})

test("quick repeated presses each move one stop", async () => {
  const view = await createHarness()
  view.pressWithoutRender("alt+[")
  view.pressWithoutRender("alt+[")
  view.pressWithoutRender("alt+[")
  await view.render()
  await view.render()
  expect(view.offset("a1")).toBe(1)
})

test("uses the scroll position after manual scrolling", async () => {
  const view = await createHarness()
  await view.press("alt+[")
  expect(view.offset("a2")).toBe(1)

  view.scrollBox.scrollTo(30)
  await view.render()
  await view.press("alt+]")

  expect(view.offset("u2")).toBe(0)
})

test("loads older messages when the target is not rendered", async () => {
  const view = await createHarness({ renderedFrom: 5 })
  await view.press("alt+[")
  await view.press("alt+[")
  expect(view.offset("u2")).toBe(0)
})

test("loads older history when the first loaded stop is reached", async () => {
  const view = await createHarness({ renderedFrom: 3, loadedFrom: 3 })
  await view.press("alt+[")
  await view.press("alt+[")
  await view.press("alt+[")
  expect(view.offset("a1")).toBe(1)
})

test("stays at the stop while new output arrives", async () => {
  const view = await createHarness()
  await view.press("alt+[")
  view.addRow({ id: "new", height: 15 })
  await view.render()
  await view.render()
  expect(view.offset("a2")).toBe(1)
})

test("falls back to the built-in prompt jump when no message row is found", async () => {
  const view = await createHarness({ rows: [{ id: "unknown", height: 30 }] })
  await view.press("alt+[")
  expect(view.dispatch).toHaveBeenCalledWith("session.message.user.previous")
})
