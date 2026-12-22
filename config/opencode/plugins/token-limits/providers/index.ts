import type { ProviderFetchers, ProviderId } from "../types"
import { fetchAntigravityLimits } from "./antigravity"
import { fetchClaudeLimits } from "./claude"
import { fetchOpenAILimits } from "./openai"

export const defaultFetchers: ProviderFetchers = {
  claude: fetchClaudeLimits,
  antigravity: fetchAntigravityLimits,
  openai: fetchOpenAILimits,
}

export function providerForModelProviderID(providerID?: string): ProviderId | undefined {
  if (!providerID) return undefined
  const id = providerID.toLowerCase()
  if (id.includes("antigravity") || id.includes("google") || id.includes("gemini") || id === "agy") {
    return "antigravity"
  }
  if (id.includes("anthropic") || id.includes("claude") || id.includes("cliproxyapi")) {
    return "claude"
  }
  if (id.includes("openai") || id.includes("codex") || id.includes("chatgpt")) {
    return "openai"
  }
  return undefined
}
