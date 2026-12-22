import { execFile } from "node:child_process"
import { clampPercent } from "../format"
import type { LimitBucket, ProviderFetchResult } from "../types"

const TIMEOUT_MS = 10_000

type AgyBucket = {
  id?: string
  window?: string
  remaining_fraction?: number
  reset_time?: string
}

type AgyGroup = {
  name?: string
  buckets?: readonly AgyBucket[]
}

type AgyUsagePayload = {
  status?: string
  command?: {
    data?: {
      groups?: readonly AgyGroup[]
    }
  }
}

function windowLabel(window?: string): string {
  if (window === "5h") return "5h"
  if (window === "weekly") return "7d"
  return window ?? "?"
}

function windowRank(label: string): number {
  if (label === "5h") return 0
  if (label === "7d") return 1
  return 2
}

export function parseAntigravityUsage(raw: string): ProviderFetchResult {
  const payload = JSON.parse(raw) as AgyUsagePayload
  const groups = payload.command?.data?.groups
  if (!Array.isArray(groups)) {
    throw new Error("Invalid agy usage response")
  }
  const geminiGroup = groups.find(
    (group: AgyGroup) =>
      group.name?.toLowerCase().includes("gemini") ||
      group.buckets?.some((bucket: AgyBucket) => bucket.id?.startsWith("gemini-")),
  )
  const rawBuckets: readonly AgyBucket[] | undefined = geminiGroup?.buckets
  if (!Array.isArray(rawBuckets)) {
    return { buckets: [], unavailable: true }
  }
  const buckets: LimitBucket[] = rawBuckets
    .filter((bucket: AgyBucket) => typeof bucket.remaining_fraction === "number")
    .map((bucket: AgyBucket): LimitBucket => {
      const label = windowLabel(bucket.window)
      return {
        id: bucket.id ?? `agy-${label}`,
        label,
        usedPercent: clampPercent((1 - bucket.remaining_fraction!) * 100),
        resetAt: bucket.reset_time || undefined,
      }
    })
    .sort((a: LimitBucket, b: LimitBucket) => windowRank(a.label) - windowRank(b.label))

  return { buckets }
}

export function fetchAntigravityLimits(signal?: AbortSignal): Promise<ProviderFetchResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "agy",
      ["usage", "--json"],
      { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, signal },
      (error, stdout) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (code === "ENOENT") {
            resolve({ buckets: [], unavailable: true })
            return
          }
          if ((error as { killed?: boolean }).killed || code === "ABORT_ERR") {
            reject(new Error("timeout"))
            return
          }
          reject(new Error(error.message || "agy failed"))
          return
        }
        try {
          resolve(parseAntigravityUsage(stdout))
        } catch (parseError) {
          reject(parseError instanceof Error ? parseError : new Error(String(parseError)))
        }
      },
    )
    child.stdin?.end()
  })
}
