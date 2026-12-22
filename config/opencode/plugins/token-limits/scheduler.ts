import {
  PROVIDER_LABELS,
  PROVIDER_ORDER,
  type LimitsStoreState,
  type ProviderFetchers,
  type ProviderId,
} from "./types"

export const DEFAULT_POLL_INTERVAL_MS = 60_000
export const DEFAULT_EVENT_COOLDOWN_MS = 15_000
export const DEFAULT_BASE_BACKOFF_MS = 30_000
export const DEFAULT_MAX_BACKOFF_MS = 5 * 60_000
export const DEFAULT_RESET_BUFFER_MS = 2_000
const STALE_LEEWAY_MS = 2_000

export type SchedulerOptions = {
  readonly fetchers: ProviderFetchers
  readonly getState: () => LimitsStoreState
  readonly updateState: (mutation: (draft: LimitsStoreState) => void) => Promise<void> | void
  readonly now?: () => number
  readonly pollIntervalMs?: number
  readonly eventCooldownMs?: number
  readonly baseBackoffMs?: number
  readonly maxBackoffMs?: number
  readonly resetBufferMs?: number
  readonly onRefreshingChange?: (refreshing: boolean) => void
}

export type LimitsScheduler = {
  start(): void
  refreshAll(force?: boolean): Promise<void>
  refreshProvider(provider: ProviderId, options?: { force?: boolean; minAgeMs?: number }): Promise<void>
  notifySessionEnded(provider?: ProviderId): Promise<void>
  dispose(): void
}

export function createLimitsScheduler(options: SchedulerOptions): LimitsScheduler {
  const now = options.now ?? Date.now
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const eventCooldownMs = options.eventCooldownMs ?? DEFAULT_EVENT_COOLDOWN_MS
  const baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS
  const maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
  const resetBufferMs = options.resetBufferMs ?? DEFAULT_RESET_BUFFER_MS

  const inFlight = new Map<ProviderId, Promise<void>>()
  const controllers = new Map<ProviderId, AbortController>()
  const failures = new Map<ProviderId, number>()
  const backoffUntil = new Map<ProviderId, number>()

  let disposed = false
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let resetTimer: ReturnType<typeof setTimeout> | undefined

  function emitRefreshing() {
    options.onRefreshingChange?.(inFlight.size > 0)
  }

  function scheduleNextReset() {
    if (resetTimer) {
      clearTimeout(resetTimer)
      resetTimer = undefined
    }
    if (disposed) return

    const current = now()
    let earliest: { provider: ProviderId; at: number } | undefined
    const providers = options.getState().providers

    for (const id of PROVIDER_ORDER) {
      const snapshot = providers[id]
      if (!snapshot || snapshot.unavailable) continue
      for (const bucket of snapshot.buckets) {
        if (!bucket.resetAt) continue
        const at = Date.parse(bucket.resetAt)
        if (!Number.isFinite(at) || at <= current) continue
        if (!earliest || at < earliest.at) {
          earliest = { provider: id, at }
        }
      }
    }

    if (!earliest) return
    const delay = Math.min(earliest.at - current + resetBufferMs, 2_147_483_647)
    const targetProvider = earliest.provider
    resetTimer = setTimeout(() => {
      resetTimer = undefined
      if (!disposed) {
        void refreshProvider(targetProvider, { force: true })
      }
    }, delay)
  }

  async function refreshProvider(
    provider: ProviderId,
    refreshOptions: { force?: boolean; minAgeMs?: number } = {},
  ): Promise<void> {
    if (disposed) return
    const existing = inFlight.get(provider)
    if (existing) return existing

    const force = refreshOptions.force ?? false
    const minAgeMs = refreshOptions.minAgeMs ?? Math.max(0, pollIntervalMs - STALE_LEEWAY_MS)
    const current = now()

    if (!force) {
      const blockedUntil = backoffUntil.get(provider) ?? 0
      if (current < blockedUntil) return

      const cached = options.getState().providers[provider]
      if (cached && cached.fetchedAt > 0 && current - cached.fetchedAt < minAgeMs) {
        return
      }
    }

    const controller = new AbortController()
    controllers.set(provider, controller)

    const task = (async () => {
      try {
        const result = await options.fetchers[provider](controller.signal)
        if (disposed) return
        failures.delete(provider)
        backoffUntil.delete(provider)
        const fetchedAt = now()
        await options.updateState(draft => {
          draft.providers[provider] = {
            provider,
            label: PROVIDER_LABELS[provider],
            buckets: [...result.buckets],
            fetchedAt,
            unavailable: result.unavailable,
            error: undefined,
          }
        })
      } catch (error) {
        if (disposed || controller.signal.aborted) return
        const count = (failures.get(provider) ?? 0) + 1
        failures.set(provider, count)
        const delay = Math.min(maxBackoffMs, baseBackoffMs * 2 ** (count - 1))
        backoffUntil.set(provider, now() + delay)
        const message = error instanceof Error ? error.message : String(error)
        await options.updateState(draft => {
          const prev = draft.providers[provider]
          draft.providers[provider] = {
            provider,
            label: PROVIDER_LABELS[provider],
            buckets: prev ? [...prev.buckets] : [],
            fetchedAt: prev?.fetchedAt ?? 0,
            unavailable: prev?.unavailable,
            error: message,
          }
        })
      } finally {
        controllers.delete(provider)
        inFlight.delete(provider)
        emitRefreshing()
        scheduleNextReset()
      }
    })()

    inFlight.set(provider, task)
    emitRefreshing()
    return task
  }

  async function refreshAll(force = false): Promise<void> {
    await Promise.all(PROVIDER_ORDER.map(provider => refreshProvider(provider, { force })))
  }

  async function notifySessionEnded(provider?: ProviderId): Promise<void> {
    if (!provider) return
    await refreshProvider(provider, { minAgeMs: eventCooldownMs })
  }

  function start() {
    if (disposed) return
    scheduleNextReset()
    void refreshAll(false)
    pollTimer = setInterval(() => {
      void refreshAll(false)
    }, pollIntervalMs)
  }

  function dispose() {
    disposed = true
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = undefined
    }
    if (resetTimer) {
      clearTimeout(resetTimer)
      resetTimer = undefined
    }
    for (const controller of controllers.values()) {
      controller.abort()
    }
    controllers.clear()
    inFlight.clear()
  }

  return {
    start,
    refreshAll,
    refreshProvider,
    notifySessionEnded,
    dispose,
  }
}
