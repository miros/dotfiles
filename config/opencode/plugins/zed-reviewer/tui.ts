import { Plugin } from "@opencode/plugin/tui"
import type { EditBufferRenderable, Renderable } from "@opentui/core"
import { ZedReviewer } from "./rpc"

function findPrompt(renderable: Renderable): EditBufferRenderable | undefined {
  if (!renderable.visible || renderable.isDestroyed) return
  const traits = (renderable as unknown as { traits?: { owner?: string; role?: string } }).traits
  if (traits?.owner === "opencode" && traits.role === "prompt") return renderable as unknown as EditBufferRenderable
  for (const child of renderable.getChildren()) {
    const editor = findPrompt(child)
    if (editor) return editor
  }
}

export default Plugin.define({
  id: "local.zed-reviewer.tui",
  setup(context) {
    const reviewer = () => context.client.rpc(ZedReviewer)

    const stopReviews = reviewer().events.on("review", async (event) => {
      const { reviewID, sessionID, text } = event.data as { reviewID: string; sessionID: string; text: string }
      const route = context.ui.router.current()
      if (route.type !== "session" || route.sessionID !== sessionID) return
      const editor = findPrompt(context.renderer.root)
      if (!editor) return
      const separator = editor.plainText.trim() ? "\n\n" : ""
      editor.clearSelection()
      editor.gotoBufferEnd()
      editor.insertText(`${separator}${text}`)
      editor.focus()
      await reviewer().ack({ reviewID }, { location: event.location })
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "local.zed-reviewer.start",
          title: "Start Zed review in this session",
          group: "Zed reviewer",
          palette: true,
          slash: { name: "start-zed-review" },
          enabled: () => context.ui.router.current().type === "session",
          async run() {
            const route = context.ui.router.current()
            if (route.type !== "session") return
            try {
              await reviewer().start({ sessionID: route.sessionID })
              context.ui.toast.show({ title: "Zed reviewer", message: "Zed reviews go to this session", variant: "success" })
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              context.ui.toast.show({ title: "Zed reviewer", message, variant: "error" })
            }
          },
        },
      ],
    }))

    return stopReviews
  },
})
