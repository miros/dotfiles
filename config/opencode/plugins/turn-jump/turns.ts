import type { SessionMessageInfo } from "@opencode/client"

export type Stop = {
  readonly messageID: string
  /** IDs OpenCode may give the row that shows this stop, most specific first. */
  readonly rowIDs: readonly string[]
  readonly inset: number
}

function replyStop(message: SessionMessageInfo): Stop | undefined {
  if (message.type !== "assistant") return
  const textIndex = message.content
    .filter(part => part.type === "text")
    .findIndex(part => part.text.trim())
  if (textIndex === -1) return
  return {
    messageID: message.id,
    rowIDs: [`session-part:${message.id}:text:${textIndex}`, message.id],
    inset: 1,
  }
}

export function findStops(messages: readonly SessionMessageInfo[], revertedFromID?: string): Stop[] {
  const stops: Stop[] = []
  let finalReply: Stop | undefined
  for (const message of messages) {
    if (message.id === revertedFromID) break
    if (message.type === "user" && message.text.trim()) {
      if (finalReply) stops.push(finalReply)
      finalReply = undefined
      stops.push({ messageID: message.id, rowIDs: [message.id], inset: 0 })
      continue
    }
    finalReply = replyStop(message) ?? finalReply
  }
  if (finalReply) stops.push(finalReply)
  return stops
}
