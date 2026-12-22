import { afterEach, expect, mock, test } from "bun:test"
import type { Plugin } from "@opencode/plugin/tui"
import { createElement, insert, testRender, type JSX } from "@opentui/solid"
import { createSignal } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { createTokenLimitsPlugin } from "./tui"
import type { LimitsStoreState, ProviderFetchers } from "./types"

type Slot = {
  append: string
  render(input: { sessionID: string }): JSX.Element
}

type KeymapCommand = {
  id?: string
  slash?: { name: string }
  run: () => void | Promise<void>
}

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

async function createHarness(options: {
  fetchers?: ProviderFetchers
  initial?: LimitsStoreState
  now?: number
  modelProviderID?: string
} = {}) {
  const now = options.now ?? Date.parse("2026-12-22T17:00:00Z")
  const [store, setStore] = createStore<LimitsStoreState>(
    options.initial ?? { collapsed: false, providers: {} },
  )
  const [modelProviderID, setModelProviderID] = createSignal<string | undefined>(options.modelProviderID)
  const handlers = new Map<string, Set<() => void>>()
  const commands: KeymapCommand[] = []
  const slots = new Map<string, Slot>()

  const fetchers: ProviderFetchers = options.fetchers ?? {
    claude: mock(async () => ({
      buckets: [
        { id: "five_hour", label: "5h", usedPercent: 0 },
        { id: "seven_day", label: "7d", usedPercent: 0, resetAt: "2026-12-29T10:00:00Z" },
      ],
    })),
    antigravity: mock(async () => ({
      buckets: [
        { id: "gemini-5h", label: "5h", usedPercent: 2, resetAt: "2026-12-22T21:56:00Z" },
        { id: "gemini-weekly", label: "7d", usedPercent: 4, resetAt: "2026-12-25T22:00:00Z" },
      ],
    })),
    openai: mock(async () => ({
      buckets: [
        { id: "primary", label: "5h", usedPercent: 5, resetAt: "2026-12-22T21:20:00Z" },
        { id: "secondary", label: "7d", usedPercent: 9, resetAt: "2026-12-28T19:00:00Z" },
      ],
    })),
  }

  const context = {
    storage: {
      store: <T extends object>() => [
        store as unknown as T,
        async (mutation: (draft: T) => void) => {
          setStore(produce(mutation as unknown as (draft: LimitsStoreState) => void))
        },
      ],
    },
    data: {
      on: (type: string, handler: () => void) => {
        const set = handlers.get(type) ?? new Set()
        set.add(handler)
        handlers.set(type, set)
        return () => set.delete(handler)
      },
    },
    theme: {
      text: {
        base: "#ffffff",
        muted: "#888888",
        faint: "#444444",
        feedback: {
          warning: { base: "#e0af68", muted: "#e0af68" },
          error: { base: "#f7768e", muted: "#f7768e" },
          success: { base: "#9ece6a", muted: "#9ece6a" },
          info: { base: "#7aa2f7", muted: "#7aa2f7" },
        },
      },
      hue: {
        accent: { 500: "#7aa2f7" },
      },
    },
    keymap: {
      layer: (factory: () => { commands?: KeymapCommand[] }) => {
        commands.push(...(factory().commands ?? []))
      },
    },
    ui: {
      model: {
        current: () => {
          const providerID = modelProviderID()
          return providerID ? { providerID, modelID: "m" } : undefined
        },
      },
      slot: (claim: Slot) => {
        slots.set(claim.append, claim)
        return () => {}
      },
    },
  } as unknown as Plugin.Context

  const plugin = createTokenLimitsPlugin({
    fetchers,
    now: () => now,
    pollIntervalMs: 300_000,
    eventCooldownMs: 60_000,
  })
  const cleanup = plugin.setup(context)
  if (typeof cleanup === "function") cleanups.push(cleanup)

  const view = await testRender(
    () => {
      const container = createElement("box")
      insert(container, () => slots.get("sidebar.content")!.render({ sessionID: "s1" }))
      return container as unknown as JSX.Element
    },
    { width: 34, height: 18 },
  )
  cleanups.push(() => view.renderer.destroy())

  const footer = await testRender(
    () => {
      const container = createElement("box")
      insert(container, () => slots.get("prompt.footer.status")!.render({ sessionID: "s1" }))
      return container as unknown as JSX.Element
    },
    { width: 34, height: 2 },
  )
  cleanups.push(() => footer.renderer.destroy())

  await view.flush()
  await footer.flush()
  await Promise.resolve()
  await view.flush()
  await footer.flush()

  return {
    ...view,
    footer,
    store,
    commands,
    fetchers,
    setModelProviderID,
    emit: (type: string) => {
      for (const handler of handlers.get(type) ?? []) handler()
    },
  }
}

test("renders used percentages and reset times in sidebar.content", async () => {
  const harness = await createHarness()
  const frame = harness.captureCharFrame()

  expect(frame).toContain("▼ Token Limits [↻]")
  expect(frame.indexOf("Claude")).toBeLessThan(frame.indexOf("OpenAI"))
  expect(frame.indexOf("OpenAI")).toBeLessThan(frame.indexOf("Google"))
  expect(frame).toContain("■■■■■■■■■■■■  2% 4h 56m")
  expect(frame).toContain(" 9% 6d 2h")
})

test("toggles collapse via command and shows compact summary", async () => {
  const harness = await createHarness()
  const toggle = harness.commands.find(cmd => cmd.id === "local.token-limits.toggle")
  expect(toggle).toBeDefined()

  await toggle!.run()
  await harness.flush()

  const frame = harness.captureCharFrame()
  expect(harness.store.collapsed).toBe(true)
  expect(frame).toContain("▶ Token Limits (C:0% O:9% G:4%)")
  expect(frame).not.toContain("Google")
})

test("aligns bars and percentages across 0%, partial, and 100% rows", async () => {
  const harness = await createHarness({
    fetchers: {
      claude: async () => ({
        buckets: [
          { id: "five_hour", label: "5h", usedPercent: 0 },
          { id: "seven_day", label: "7d", usedPercent: 8 },
        ],
      }),
      antigravity: async () => ({
        buckets: [{ id: "gemini-5h", label: "5h", usedPercent: 100 }],
      }),
      openai: async () => ({ buckets: [], unavailable: true }),
    },
  })
  const lines = harness.captureCharFrame().split("\n")
  const zeroRow = lines.find(line => line.includes("0%"))!
  const partialRow = lines.find(line => line.includes("8%"))!
  const fullRow = lines.find(line => line.includes("100%"))!

  expect(zeroRow.indexOf("■")).toBe(partialRow.indexOf("■"))
  expect(fullRow.indexOf("■")).toBe(partialRow.indexOf("■"))
  expect(zeroRow.indexOf("%")).toBe(partialRow.indexOf("%"))
  expect(fullRow.indexOf("%")).toBe(partialRow.indexOf("%"))
})

test("shows footer warning only when current model provider is in red zone", async () => {
  const harness = await createHarness({
    modelProviderID: "anthropic",
    fetchers: {
      claude: async () => ({
        buckets: [
          { id: "five_hour", label: "5h", usedPercent: 92 },
          { id: "seven_day", label: "7d", usedPercent: 40 },
        ],
      }),
      antigravity: async () => ({
        buckets: [
          { id: "gemini-5h", label: "5h", usedPercent: 20 },
          { id: "gemini-weekly", label: "7d", usedPercent: 95 },
        ],
      }),
      openai: async () => ({
        buckets: [
          { id: "primary", label: "5h", usedPercent: 85 },
          { id: "secondary", label: "7d", usedPercent: 50 },
        ],
      }),
    },
  })

  expect(harness.footer.captureCharFrame()).toContain("l:92%")

  harness.setModelProviderID("openai")
  await harness.footer.flush()
  expect(harness.footer.captureCharFrame().trim()).toBe("")

  harness.setModelProviderID("antigravity")
  await harness.footer.flush()
  expect(harness.footer.captureCharFrame()).toContain("l:95%")
})

test("highlights active model provider with left bar in sidebar", async () => {
  const harness = await createHarness({ modelProviderID: "antigravity" })
  const firstLines = harness.captureCharFrame().split("\n")
  expect(firstLines.find(line => line.includes("Google"))).toContain("┃ Google")
  expect(firstLines.find(line => line.includes("OpenAI"))).not.toContain("┃")

  harness.setModelProviderID("openai")
  await harness.flush()
  const nextLines = harness.captureCharFrame().split("\n")
  expect(nextLines.find(line => line.includes("OpenAI"))).toContain("┃ OpenAI")
  expect(nextLines.find(line => line.includes("Google"))).not.toContain("┃")
})

test("registers /limits command to force-refresh all providers", async () => {
  const harness = await createHarness()
  const refresh = harness.commands.find(cmd => cmd.slash?.name === "limits")
  expect(refresh).toBeDefined()

  await refresh!.run()
  expect(harness.fetchers.claude).toHaveBeenCalledTimes(2)
  expect(harness.fetchers.antigravity).toHaveBeenCalledTimes(2)
  expect(harness.fetchers.openai).toHaveBeenCalledTimes(2)
})
