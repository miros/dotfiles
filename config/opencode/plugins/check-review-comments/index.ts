import { Plugin } from "@opencode/plugin"
import { collectComments } from "./comments"
import { CheckReviewComments } from "./rpc"

export default Plugin.define({
  id: "local.check-review-comments",
  async setup(ctx) {
    const registration = await ctx.rpc.register(CheckReviewComments, {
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
