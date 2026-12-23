import { Plugin } from "@opencode/plugin/tui"
import type { Renderable, ScrollBoxRenderable } from "@opentui/core"
import { findStops, type Stop } from "./turns"

type Direction = "previous" | "next"

const POLL_MS = 10
const LOAD_TIMEOUT_MS = 2_000
const MAX_LOADS = 200

function closestScrollBox(row: Renderable) {
  for (let node = row.parent; node; node = node.parent) {
    if ("scrollChildIntoView" in node) return node as ScrollBoxRenderable
  }
}

function findRow(root: Renderable, stop: Stop) {
  for (const id of stop.rowIDs) {
    const row = root.findDescendantById(id)
    if (row) return row
  }
}

function rowOffset(scrollBox: ScrollBoxRenderable, row: Renderable) {
  return row.y - scrollBox.viewport.y
}

export default Plugin.define({
  id: "local.turn-jump.tui",
  setup(context) {
    let latestJump = 0

    const messagesOf = (sessionID: string) => context.data.session.message.list(sessionID) ?? []
    const stopsOf = (sessionID: string) =>
      findStops(messagesOf(sessionID), context.data.session.get(sessionID)?.revert?.messageID)

    const findTargetIndex = (
      sessionID: string,
      scrollBox: ScrollBoxRenderable,
      stops: Stop[],
      firstRenderedID: string,
      direction: Direction,
    ) => {
      const order = new Map(messagesOf(sessionID).map((message, index) => [message.id as string, index]))
      const firstRendered = order.get(firstRenderedID)!
      const isAboveRendered = (stop: Stop) => order.get(stop.messageID)! <= firstRendered

      if (direction === "previous") {
        return stops.findLastIndex(stop => {
          const row = findRow(scrollBox, stop)
          return row ? rowOffset(scrollBox, row) < 0 : isAboveRendered(stop)
        })
      }
      const index = stops.findIndex(stop => {
        const row = findRow(scrollBox, stop)
        if (!row) return !isAboveRendered(stop)
        const offset = rowOffset(scrollBox, row)
        return offset > stop.inset && offset + row.height > scrollBox.viewport.height
      })
      return index === -1 ? stops.length : index
    }

    const waitForRows = async (scrollBox: ScrollBoxRenderable, direction: Direction, isCurrent: () => boolean) => {
      const edgeRow = () => scrollBox.getChildren().at(direction === "previous" ? 0 : -1)
      const before = edgeRow()
      scrollBox.scrollTo(direction === "previous" ? 0 : scrollBox.scrollHeight)
      context.keymap.dispatch(direction === "previous" ? "session.line.up" : "session.line.down")
      const deadline = Date.now() + LOAD_TIMEOUT_MS
      while (edgeRow() === before) {
        if (Date.now() >= deadline) return false
        await Bun.sleep(POLL_MS)
        if (!isCurrent() || scrollBox.isDestroyed) return false
      }
      // OpenCode adjusts the scroll position in the layout that adds the rows.
      await new Promise<void>(resolve => {
        const timeout = setTimeout(resolve, LOAD_TIMEOUT_MS)
        scrollBox.afterLayout(() => {
          clearTimeout(timeout)
          resolve()
        })
      })
      return isCurrent() && !scrollBox.isDestroyed
    }

    const jump = async (direction: Direction) => {
      const route = context.ui.router.current()
      if (route.type !== "session") return
      const { sessionID } = route
      const jumpID = ++latestJump
      const isCurrent = () => {
        const current = context.ui.router.current()
        return jumpID === latestJump && current.type === "session" && current.sessionID === sessionID
      }

      const stops = stopsOf(sessionID)
      const root = context.renderer.root
      const rendered = messagesOf(sessionID).find(message => root.findDescendantById(message.id))
      const scrollBox = rendered && closestScrollBox(root.findDescendantById(rendered.id)!)
      if (!rendered || !scrollBox) {
        context.keymap.dispatch(`session.message.user.${direction}`)
        return
      }

      const targetIndex = findTargetIndex(sessionID, scrollBox, stops, rendered.id, direction)
      if (targetIndex >= stops.length && direction === "next") return
      const targetID = stops[targetIndex]?.messageID
      const oldestID = stops[0]?.messageID

      const findTarget = () => {
        const loaded = stopsOf(sessionID)
        if (targetID) return loaded.find(stop => stop.messageID === targetID)
        if (!oldestID) return loaded.at(-1)
        return loaded[loaded.findIndex(stop => stop.messageID === oldestID) - 1]
      }

      for (let loads = 0; loads <= MAX_LOADS; loads++) {
        const target = findTarget()
        const row = target && findRow(scrollBox, target)
        if (row) {
          scrollBox.scrollChildIntoView(row, { align: "start", inset: target.inset })
          return
        }
        if (!(await waitForRows(scrollBox, direction, isCurrent))) return
      }
    }

    context.keymap.layer(() => ({
      commands: [
        {
          id: "local.turn-jump.previous",
          title: "Previous prompt or final reply",
          group: "Session",
          bind: "alt+[",
          palette: true,
          run: () => jump("previous"),
        },
        {
          id: "local.turn-jump.next",
          title: "Next prompt or final reply",
          group: "Session",
          bind: "alt+]",
          palette: true,
          run: () => jump("next"),
        },
      ],
      bindings: ["local.turn-jump.previous", "local.turn-jump.next"],
    }))

    return () => {
      latestJump++
    }
  },
})
