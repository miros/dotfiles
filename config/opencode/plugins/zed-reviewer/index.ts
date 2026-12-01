import { Plugin } from "@opencode/plugin"
import { ZedReviewer } from "./rpc"

const TARGET_KEY = "target-session"
const ACK_TIMEOUT_MS = 2000

export default Plugin.define({
  id: "local.zed-reviewer",
  async setup(ctx) {
    const pendingAcks = new Map<string, () => void>()

    const waitForAck = (reviewID: string, signal: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        const finish = (delivered: boolean) => {
          pendingAcks.delete(reviewID)
          resolve(delivered)
        }
        AbortSignal.any([signal, AbortSignal.timeout(ACK_TIMEOUT_MS)]).addEventListener("abort", () => finish(false))
        pendingAcks.set(reviewID, () => finish(true))
      })

    const registration = await ctx.rpc.register(ZedReviewer, {
      start: async (input) => {
        const { sessionID } = input as { sessionID: string }
        await ctx.storage.set(TARGET_KEY, sessionID)
        return {}
      },
      review: async (input, context) => {
        const { text } = input as { text: string }
        const sessionID = await ctx.storage.get(TARGET_KEY)
        if (typeof sessionID !== "string") {
          return context.error("no_target", "Run /start-zed-review in an OpenCode session", {})
        }
        const reviewID = crypto.randomUUID()
        const delivered = waitForAck(reviewID, context.signal)
        await registration.events.emit("review", { reviewID, sessionID, text })
        if (!(await delivered)) {
          return context.error("not_delivered", "No OpenCode TUI shows the review session", { sessionID })
        }
        return { sessionID }
      },
      ack: async (input) => {
        const { reviewID } = input as { reviewID: string }
        pendingAcks.get(reviewID)?.()
        return {}
      },
    })

    return () => registration.dispose()
  },
})
