import { Rpc } from "@opencode/plugin/rpc"

const strings = (...keys: string[]) => ({
  type: "object",
  properties: Object.fromEntries(keys.map((key) => [key, { type: "string" }])),
  required: keys,
  additionalProperties: false,
}) as const

export const ZedReviewer = Rpc.define({
  id: "zed-reviewer",
  methods: {
    start: { input: strings("sessionID"), output: strings() },
    review: {
      input: strings("text"),
      output: strings("sessionID"),
      errors: { no_target: strings(), not_delivered: strings("sessionID") },
    },
    ack: { input: strings("reviewID"), output: strings() },
    target: { input: strings(), output: strings("sessionID"), errors: { no_target: strings() } },
    collect: { input: strings("directory"), output: strings("text"), errors: { failed: strings() } },
  },
  events: {
    review: { schema: strings("reviewID", "sessionID", "text") },
    target: { schema: strings("sessionID") },
  },
})
