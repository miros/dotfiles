import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { clampPercent, formatWindowLabel } from "../format"
import type { LimitBucket, ProviderFetchResult } from "../types"

const TIMEOUT_MS = 10_000

type CodexWindow = {
  usedPercent?: number
  windowDurationMins?: number
  resetsAt?: number
}

type CodexRateLimitsResponse = {
  id?: number
  error?: { code?: number; message?: string }
  result?: {
    rateLimits?: {
      primary?: CodexWindow | null
      secondary?: CodexWindow | null
    } | null
  }
}

function parseWindow(id: string, window?: CodexWindow | null): LimitBucket | undefined {
  if (!window || typeof window.usedPercent !== "number") return undefined
  const label =
    typeof window.windowDurationMins === "number"
      ? formatWindowLabel(window.windowDurationMins)
      : id
  const resetAt =
    typeof window.resetsAt === "number" && Number.isFinite(window.resetsAt)
      ? new Date(window.resetsAt * 1000).toISOString()
      : undefined
  return {
    id,
    label,
    remainingPercent: clampPercent(100 - window.usedPercent),
    resetAt,
  }
}

export function parseOpenAIRateLimits(response: CodexRateLimitsResponse): ProviderFetchResult {
  if (response.error) {
    if (response.error.code === -32600) {
      return { buckets: [], unavailable: true }
    }
    throw new Error(response.error.message || `codex error ${response.error.code ?? ""}`.trim())
  }
  const limits = response.result?.rateLimits
  if (!limits) {
    return { buckets: [], unavailable: true }
  }
  const buckets: LimitBucket[] = []
  const primary = parseWindow("primary", limits.primary)
  const secondary = parseWindow("secondary", limits.secondary)
  if (primary) buckets.push(primary)
  if (secondary) buckets.push(secondary)
  return { buckets }
}

export function fetchOpenAILimits(signal?: AbortSignal): Promise<ProviderFetchResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("codex", ["app-server"], {
      stdio: ["pipe", "pipe", "pipe"],
    })

    let settled = false
    let sentRead = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      rl.close()
      try {
        child.stdin.end()
      } catch {}
      child.kill("SIGTERM")
      fn()
    }

    const onAbort = () => finish(() => reject(new Error("aborted")))
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener("abort", onAbort, { once: true })

    const timer = setTimeout(() => {
      finish(() => reject(new Error("timeout")))
    }, TIMEOUT_MS)

    const send = (message: Record<string, unknown>) => {
      child.stdin.write(`${JSON.stringify(message)}\n`)
    }

    const rl = createInterface({ input: child.stdout })
    rl.on("line", line => {
      let msg: CodexRateLimitsResponse
      try {
        msg = JSON.parse(line) as CodexRateLimitsResponse
      } catch {
        return
      }
      if (msg.id === 1 && !sentRead) {
        sentRead = true
        send({ method: "initialized" })
        send({ id: 2, method: "account/rateLimits/read" })
        return
      }
      if (msg.id === 2) {
        finish(() => {
          try {
            resolve(parseOpenAIRateLimits(msg))
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        })
      }
    })

    child.on("error", error => {
      const code = (error as NodeJS.ErrnoException).code
      finish(() => {
        if (code === "ENOENT") {
          resolve({ buckets: [], unavailable: true })
          return
        }
        reject(error)
      })
    })

    child.on("exit", code => {
      if (!settled) {
        finish(() => reject(new Error(`codex exited (${code ?? "signal"})`)))
      }
    })

    send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "opencode-token-limits", version: "0.1.0" } },
    })
  })
}
