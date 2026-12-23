import { expect, test } from "bun:test"
import type { SessionMessageInfo } from "@opencode/client"
import { findStops } from "./turns"

const user = (id: string, text = id) => ({ id, type: "user", text }) as SessionMessageInfo
const assistant = (id: string, ...content: object[]) => ({ id, type: "assistant", content }) as unknown as SessionMessageInfo
const text = (value: string) => ({ type: "text", text: value })
const tool = { type: "tool", id: "call" }
const reasoning = { type: "reasoning", text: "thinking" }
const ids = (messages: SessionMessageInfo[], reverted?: string) => findStops(messages, reverted).map(stop => stop.messageID)

test("stops at each prompt and the last text reply before the next prompt", () => {
  expect(ids([
    user("u1"), assistant("a1", text("one")),
    user("u2"), assistant("a2", text("two")),
  ])).toEqual(["u1", "a1", "u2", "a2"])
})

test("skips interim replies and tool-only messages", () => {
  expect(ids([
    user("u1"),
    assistant("interim", text("checking"), tool),
    assistant("final", reasoning, text("done")),
    assistant("tools", tool),
    user("u2"),
    assistant("blank", text("  ")),
  ])).toEqual(["u1", "final", "u2"])
})

test("targets the reply text instead of the thinking above it", () => {
  const stops = findStops([assistant("a1", reasoning, text(" "), text("done"))])
  expect(stops[0]!.rowIDs[0]).toBe("session-part:a1:text:1")
})

test("ignores undone messages", () => {
  expect(ids([user("u1"), assistant("a1", text("one")), user("u2"), assistant("a2", text("two"))], "u2"))
    .toEqual(["u1", "a1"])
})
