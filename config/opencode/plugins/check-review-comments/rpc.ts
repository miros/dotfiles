import { Rpc } from "@opencode/plugin/rpc"

const strings = (...keys: string[]) => ({
  type: "object",
  properties: Object.fromEntries(keys.map((key) => [key, { type: "string" }])),
  required: keys,
  additionalProperties: false,
}) as const

export const CheckReviewComments = Rpc.define({
  id: "check-review-comments",
  methods: {
    collect: { input: strings("directory"), output: strings("text"), errors: { failed: strings() } },
  },
  events: {},
})
