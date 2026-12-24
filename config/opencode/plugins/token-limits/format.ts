import type { LimitBucket } from "./types"

export const WARN_THRESHOLD = 25
export const ERROR_THRESHOLD = 10

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function formatReset(resetAt?: string, now = Date.now()): string {
  if (!resetAt) return "—"
  const target = Date.parse(resetAt)
  if (!Number.isFinite(target)) return "—"
  const diffMs = target - now
  if (diffMs <= 0) return "<1m"
  const totalMinutes = Math.floor(diffMs / 60_000)
  if (totalMinutes < 1) return "<1m"
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  return `${minutes}m`
}

export function splitBar(remainingPercent: number, width = 12): { filled: string; empty: string } {
  const clamped = clampPercent(remainingPercent)
  const filledCount = Math.round((clamped / 100) * width)
  return {
    filled: "■".repeat(filledCount),
    empty: "■".repeat(width - filledCount),
  }
}

export function formatWindowLabel(minutes: number): string {
  if (minutes === 300) return "5h"
  if (minutes === 10080) return "7d"
  if (minutes % 1440 === 0) return `${minutes / 1440}d`
  if (minutes % 60 === 0) return `${minutes / 60}h`
  return `${minutes}m`
}

export function lowestRemainingPercent(buckets: readonly LimitBucket[]): number | undefined {
  if (buckets.length === 0) return undefined
  let lowest = 100
  for (const bucket of buckets) {
    if (bucket.remainingPercent < lowest) lowest = bucket.remainingPercent
  }
  return lowest
}

export function formatFooterWarning(buckets: readonly LimitBucket[], now = Date.now()): string | undefined {
  const lowest = lowestRemainingPercent(buckets)
  if (lowest === undefined || lowest > ERROR_THRESHOLD) return undefined
  const bucket = buckets.find(bucket => bucket.remainingPercent === lowest)
  const reset = formatReset(bucket?.resetAt, now)
  return reset === "—" ? `l:${lowest}%` : `l:${lowest}% (${reset})`
}

export function formatShortError(error: string): string {
  const cleaned = error.trim().replace(/\s+/g, " ")
  if (cleaned.length <= 18) return cleaned
  return `${cleaned.slice(0, 17)}…`
}
