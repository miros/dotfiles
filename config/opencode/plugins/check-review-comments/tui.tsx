import { Plugin } from "@opencode/plugin/tui"
import type { EditBufferRenderable, Renderable } from "@opentui/core"
import { CheckReviewComments } from "./rpc"

const TITLE = "Check review comments"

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
  id: "local.check-review-comments.tui",
  setup(context) {
    const appendToPrompt = (text: string) => {
      const editor = findPrompt(context.renderer.root)
      if (!editor) return false
      const separator = editor.plainText.trim() ? "\n\n" : ""
      editor.clearSelection()
      editor.gotoBufferEnd()
      editor.insertText(`${separator}${text}`)
      editor.focus()
      return true
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "local.check-review-comments.run",
          title: "Move @oc code comments into the prompt",
          group: TITLE,
          palette: true,
          slash: { name: "check-review-comments" },
          enabled: () => context.ui.router.current().type !== "plugin",
          async run() {
            const route = context.ui.router.current()
            if (route.type === "plugin") return
            const session = route.type === "session" ? context.data.session.get(route.sessionID) : undefined
            const root = session?.location.directory ?? (context.location ?? context.data.location.default()).directory
            const directory = session?.subpath ? `${root}/${session.subpath}` : root
            try {
              const { text } = (await context.client.rpc(CheckReviewComments).collect({ directory })) as { text: string }
              if (!text) {
                context.ui.toast.show({ title: TITLE, message: "No uncommitted @oc comments found", variant: "info" })
              } else if (!appendToPrompt(text)) {
                context.ui.toast.show({ title: TITLE, message: "No prompt found; comments are saved in ~/check-review-comments", variant: "warning" })
              }
            } catch (error) {
              const message = (error as { message?: string } | undefined)?.message ?? String(error)
              context.ui.toast.show({ title: TITLE, message, variant: "error" })
            }
          },
        },
      ],
    }))
  },
})
