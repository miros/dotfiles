import { Plugin } from "@opencode/plugin/tui"
import type { EditBufferRenderable, Renderable } from "@opentui/core"
import { createSignal, Show } from "solid-js"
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

    const [target, setTarget] = createSignal<string>()
    // A missing target only hides the marker.
    reviewer().target({}).then((output) => setTarget((output as { sessionID: string }).sessionID), () => {})
    const stopTarget = reviewer().events.on("target", (event) => {
      setTarget(event.data.sessionID as string)
    })
    const stopMarker = context.ui.slot({
      append: "prompt.footer.status",
      render: (input) => (
        <Show when={input.sessionID && input.sessionID === target()}>
          <text fg={context.theme.text.muted}>◆Z</text>
        </Show>
      ),
    })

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

    const showError = (error: unknown) => {
      const message = (error as { message?: string } | undefined)?.message ?? String(error)
      context.ui.toast.show({ title: "Zed reviewer", message, variant: "error" })
    }

    const stopReviews = reviewer().events.on("review", async (event) => {
      const { reviewID, sessionID, text } = event.data as { reviewID: string; sessionID: string; text: string }
      const route = context.ui.router.current()
      if (route.type !== "session" || route.sessionID !== sessionID) return
      if (!appendToPrompt(text)) return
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
          enabled: () => context.ui.router.current().type !== "plugin",
          async run() {
            const route = context.ui.router.current()
            if (route.type === "plugin") return
            try {
              // The home screen has no session until the first message, so create one to receive reviews.
              const sessionID = route.type === "session" ? route.sessionID : (await context.client.session.create({
                title: "Zed review",
                location: { directory: (context.location ?? context.data.location.default()).directory },
              })).id
              await reviewer().start({ sessionID })
              if (route.type === "home") context.ui.router.navigate({ type: "session", sessionID })
              context.ui.toast.show({ title: "Zed reviewer", message: "Zed reviews go to this session", variant: "success" })
            } catch (error) {
              showError(error)
            }
          },
        },
        {
          id: "local.zed-reviewer.check-comments",
          title: "Move @oc code comments into the prompt",
          group: "Zed reviewer",
          palette: true,
          slash: { name: "check-comments" },
          enabled: () => context.ui.router.current().type !== "plugin",
          async run() {
            const route = context.ui.router.current()
            if (route.type === "plugin") return
            const session = route.type === "session" ? context.data.session.get(route.sessionID) : undefined
            const root = session?.location.directory ?? (context.location ?? context.data.location.default()).directory
            const directory = session?.subpath ? `${root}/${session.subpath}` : root
            try {
              const { text } = (await reviewer().collect({ directory })) as { text: string }
              if (!text) {
                context.ui.toast.show({ title: "Zed reviewer", message: "No uncommitted @oc comments found", variant: "info" })
              } else if (!appendToPrompt(text)) {
                context.ui.toast.show({ title: "Zed reviewer", message: "No prompt found; comments are saved in ~/zed-reviewer", variant: "warning" })
              }
            } catch (error) {
              showError(error)
            }
          },
        },
      ],
    }))

    return () => {
      stopReviews()
      stopTarget()
      stopMarker()
    }
  },
})
