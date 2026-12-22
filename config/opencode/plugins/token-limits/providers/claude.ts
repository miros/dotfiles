import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { clampPercent } from "../format"
import type { LimitBucket, ProviderFetchResult } from "../types"

const TIMEOUT_MS = 10_000

type ClaudeBucket = {
  utilization?: number | null
  resets_at?: string | null
}

type ClaudeLimitEntry = {
  kind?: string
  group?: string
  percent?: number | null
  resets_at?: string | null
}

type ClaudeControlResponse = {
  type?: string
  response?: {
    subtype?: string
    request_id?: string
    error?: string
    response?: {
      rate_limits_available?: boolean
      rate_limits?: {
        five_hour?: ClaudeBucket | null
        seven_day?: ClaudeBucket | null
        seven_day_sonnet?: ClaudeBucket | null
        seven_day_opus?: ClaudeBucket | null
        limits?: readonly ClaudeLimitEntry[]
      } | null
    }
  }
}

function toBucket(id: string, label: string, raw?: ClaudeBucket | null): LimitBucket | undefined {
  if (!raw || typeof raw.utilization !== "number") return undefined
  return {
    id,
    label,
    remainingPercent: clampPercent(100 - raw.utilization),
    resetAt: raw.resets_at || undefined,
  }
}

export function parseClaudeUsage(message: ClaudeControlResponse): ProviderFetchResult {
  const outer = message.response
  if (!outer || outer.subtype !== "success") {
    throw new Error(outer?.error || "claude get_usage failed")
  }
  const data = outer.response
  if (!data?.rate_limits_available || !data.rate_limits) {
    return { buckets: [], unavailable: true }
  }
  const rl = data.rate_limits
  const buckets: LimitBucket[] = []

  const fiveHour = toBucket("five_hour", "5h", rl.five_hour)
  const sevenDay = toBucket("seven_day", "7d", rl.seven_day)
  if (fiveHour) buckets.push(fiveHour)
  if (sevenDay) buckets.push(sevenDay)

  if (buckets.length === 0 && Array.isArray(rl.limits)) {
    for (const entry of rl.limits) {
      if (typeof entry.percent !== "number") continue
      const label = entry.group === "session" ? "5h" : entry.group === "weekly" ? "7d" : entry.kind ?? "?"
      buckets.push({
        id: entry.kind ?? label,
        label,
        remainingPercent: clampPercent(100 - entry.percent),
        resetAt: entry.resets_at || undefined,
      })
    }
  }

  return { buckets }
}

export function fetchClaudeLimits(signal?: AbortSignal): Promise<ProviderFetchResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "claude",
      [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--disable-slash-commands",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    )

    let settled = false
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
      let msg: ClaudeControlResponse
      try {
        msg = JSON.parse(line) as ClaudeControlResponse
      } catch {
        return
      }
      if (msg.type === "control_response" && msg.response?.request_id === "2") {
        finish(() => {
          try {
            resolve(parseClaudeUsage(msg))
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
        finish(() => reject(new Error(`claude exited (${code ?? "signal"})`)))
      }
    })

    send({ type: "control_request", request_id: "1", request: { subtype: "initialize" } })
    send({ type: "control_request", request_id: "2", request: { subtype: "get_usage" } })
  })
}
