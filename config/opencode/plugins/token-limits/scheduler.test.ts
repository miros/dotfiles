import { afterEach, describe, expect, mock, test } from "bun:test"
import { createLimitsScheduler } from "./scheduler"
import type { LimitsStoreState, ProviderFetchers, ProviderId } from "./types"

function createStore(initial: LimitsStoreState = { collapsed: false, providers: {} }) {
  const state: LimitsStoreState = structuredClone(initial)
  return {
    getState: () => state,
    updateState: (mutation: (draft: LimitsStoreState) => void) => {
      mutation(state)
    },
  }
}

const disposers: Array<() => void> = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
})

describe("createLimitsScheduler", () => {
  test("deduplicates concurrent refreshes for the same provider", async () => {
    let release!: () => void
    const claudeFetch = mock(
      () =>
        new Promise<{ buckets: Array<{ id: string; label: string; remainingPercent: number }> }>(resolve => {
          release = () => resolve({ buckets: [{ id: "5h", label: "5h", remainingPercent: 10 }] })
        }),
    )
    const fetchers: ProviderFetchers = {
      claude: claudeFetch,
      antigravity: async () => ({ buckets: [] }),
      openai: async () => ({ buckets: [] }),
    }
    const store = createStore()
    const scheduler = createLimitsScheduler({ fetchers, ...store })
    disposers.push(() => scheduler.dispose())

    const first = scheduler.refreshProvider("claude", { force: true })
    const second = scheduler.refreshProvider("claude", { force: true })
    release()
    await Promise.all([first, second])

    expect(claudeFetch).toHaveBeenCalledTimes(1)
    expect(store.getState().providers.claude?.buckets[0]?.remainingPercent).toBe(10)
  })

  test("skips refresh when shared cache is still within cooldown", async () => {
    let currentTime = 100_000
    const claudeFetch = mock(async () => ({ buckets: [{ id: "5h", label: "5h", remainingPercent: 20 }] }))
    const fetchers: ProviderFetchers = {
      claude: claudeFetch,
      antigravity: async () => ({ buckets: [] }),
      openai: async () => ({ buckets: [] }),
    }
    const store = createStore({
      collapsed: false,
      providers: {
        claude: {
          provider: "claude",
          label: "Claude",
          buckets: [{ id: "5h", label: "5h", remainingPercent: 12 }],
          fetchedAt: 90_000,
        },
      },
    })
    const scheduler = createLimitsScheduler({
      fetchers,
      ...store,
      now: () => currentTime,
      eventCooldownMs: 60_000,
    })
    disposers.push(() => scheduler.dispose())

    await scheduler.notifySessionEnded("claude")
    expect(claudeFetch).toHaveBeenCalledTimes(0)

    currentTime = 160_000
    await scheduler.notifySessionEnded("claude")
    expect(claudeFetch).toHaveBeenCalledTimes(1)
    expect(store.getState().providers.claude?.buckets[0]?.remainingPercent).toBe(20)
  })

  test("preserves cached buckets and backs off on error until forced", async () => {
    let currentTime = 1_000_000
    let shouldFail = true
    const openaiFetch = mock(async () => {
      if (shouldFail) throw new Error("timeout")
      return { buckets: [{ id: "5h", label: "5h", remainingPercent: 30 }] }
    })
    const fetchers: ProviderFetchers = {
      claude: async () => ({ buckets: [] }),
      antigravity: async () => ({ buckets: [] }),
      openai: openaiFetch,
    }
    const store = createStore({
      collapsed: false,
      providers: {
        openai: {
          provider: "openai",
          label: "OpenAI",
          buckets: [{ id: "5h", label: "5h", remainingPercent: 5 }],
          fetchedAt: 500_000,
        },
      },
    })
    const scheduler = createLimitsScheduler({
      fetchers,
      ...store,
      now: () => currentTime,
      baseBackoffMs: 60_000,
    })
    disposers.push(() => scheduler.dispose())

    await scheduler.refreshProvider("openai", { force: true })
    expect(store.getState().providers.openai?.error).toBe("timeout")
    expect(store.getState().providers.openai?.buckets[0]?.remainingPercent).toBe(5)

    // Within backoff window, non-forced refresh is skipped
    currentTime += 30_000
    await scheduler.refreshProvider("openai", { minAgeMs: 0 })
    expect(openaiFetch).toHaveBeenCalledTimes(1)

    // Forced refresh bypasses backoff and clears error
    shouldFail = false
    await scheduler.refreshProvider("openai", { force: true })
    expect(openaiFetch).toHaveBeenCalledTimes(2)
    expect(store.getState().providers.openai?.error).toBeUndefined()
    expect(store.getState().providers.openai?.buckets[0]?.remainingPercent).toBe(30)
  })

  test("refreshes all providers in parallel on refreshAll", async () => {
    const called: ProviderId[] = []
    const make = (id: ProviderId) => async () => {
      called.push(id)
      return { buckets: [{ id: "5h", label: "5h", remainingPercent: 1 }] }
    }
    const store = createStore()
    const scheduler = createLimitsScheduler({
      fetchers: { claude: make("claude"), antigravity: make("antigravity"), openai: make("openai") },
      ...store,
    })
    disposers.push(() => scheduler.dispose())

    await scheduler.refreshAll(true)
    expect(called.sort()).toEqual(["antigravity", "claude", "openai"])
  })
})
