import { Plugin } from "@opencode/plugin"
import { collectComments } from "./comments"
import { ZedReviewer } from "./rpc"

const TARGET_KEY = "target-session"
const ACK_TIMEOUT_MS = 2000
const NO_TARGET_MESSAGE = "Run /start-zed-review in an OpenCode session"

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
        await registration.events.emit("target", { sessionID })
        return {}
      },
      target: async (_input, context) => {
        const sessionID = await ctx.storage.get(TARGET_KEY)
        if (typeof sessionID !== "string") return context.error("no_target", NO_TARGET_MESSAGE, {})
        return { sessionID }
      },
      review: async (input, context) => {
        const { text } = input as { text: string }
        const sessionID = await ctx.storage.get(TARGET_KEY)
        if (typeof sessionID !== "string") return context.error("no_target", NO_TARGET_MESSAGE, {})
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
      collect: async (input, context) => {
        const { directory } = input as { directory: string }
        try {
          return { text: await collectComments(directory) }
        } catch (error) {
          return context.error("failed", error instanceof Error ? error.message : String(error), {})
        }
      },
    })

    return () => registration.dispose()
  },
})
