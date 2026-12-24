import { afterEach, expect, mock, test } from "bun:test"
import type { Plugin } from "@opencode/plugin/tui"
import type { ScrollBoxRenderable } from "@opentui/core"
import { createComponent, createElement, insert, setProp, testRender, type JSX } from "@opentui/solid"
import { createSignal, Show } from "solid-js"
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
  sidebarOpen?: boolean
  contentAbove?: number
} = {}) {
  const now = options.now ?? Date.parse("2026-12-22T17:00:00Z")
  const [store, setStore] = createStore<LimitsStoreState>(
    options.initial ?? { collapsed: false, providers: {} },
  )
  const [modelProviderID, setModelProviderID] = createSignal<string | undefined>(options.modelProviderID)
  const handlers = new Map<string, Set<() => void>>()
  const commands: KeymapCommand[] = []
  const [sidebarOpen, setSidebarOpen] = createSignal(options.sidebarOpen ?? true)
  const dispatch = mock((command: string) => {
    if (command === "session.sidebar.toggle") setSidebarOpen(open => !open)
  })
  const slots = new Map<string, Slot>()

  const fetchers: ProviderFetchers = options.fetchers ?? {
    claude: mock(async () => ({
      buckets: [
        { id: "five_hour", label: "5h", remainingPercent: 100 },
        { id: "seven_day", label: "7d", remainingPercent: 100, resetAt: "2026-12-29T10:00:00Z" },
      ],
    })),
    antigravity: mock(async () => ({
      buckets: [
        { id: "gemini-5h", label: "5h", remainingPercent: 98, resetAt: "2026-12-22T21:56:00Z" },
        { id: "gemini-weekly", label: "7d", remainingPercent: 96, resetAt: "2026-12-25T22:00:00Z" },
      ],
    })),
    openai: mock(async () => ({
      buckets: [
        { id: "primary", label: "5h", remainingPercent: 95, resetAt: "2026-12-22T21:20:00Z" },
        { id: "secondary", label: "7d", remainingPercent: 91, resetAt: "2026-12-28T19:00:00Z" },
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
      dispatch,
      layer: (factory: () => { commands?: KeymapCommand[] }) => {
        commands.push(...(factory().commands ?? []))
      },
    },
    ui: {
      router: {
        current: () => ({ type: "session", sessionID: "s1" }),
      },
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

  let sidebar: ScrollBoxRenderable | undefined
  const view = await testRender(
    () => {
      const container = createElement("box")
      setProp(container, "height", "100%")
      insert(container, () => createComponent(Show, {
        keyed: true,
        get when() { return sidebarOpen() },
        get children() {
          const scrollBox = createElement("scrollbox")
          setProp(scrollBox, "flexGrow", 1)
          setProp(scrollBox, "minHeight", 0)
          setProp(scrollBox, "verticalScrollbarOptions", { visible: false })
          setProp(scrollBox, "horizontalScrollbarOptions", { visible: false })
          const content = createElement("box")
          setProp(content, "flexShrink", 0)
          const above = createElement("box")
          setProp(above, "height", options.contentAbove ?? 0)
          setProp(above, "flexShrink", 0)
          insert(content, [above, slots.get("sidebar.content")!.render({ sessionID: "s1" })])
          insert(scrollBox, content)
          sidebar = scrollBox as unknown as ScrollBoxRenderable
          return scrollBox as unknown as JSX.Element
        },
      }))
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
    sidebar: () => sidebar!,
    setSidebarOpen,
    store,
    commands,
    dispatch,
    fetchers,
    setModelProviderID,
    emit: (type: string) => {
      for (const handler of handlers.get(type) ?? []) handler()
    },
  }
}

test("renders remaining percentages and reset times in sidebar.content", async () => {
  const harness = await createHarness()
  const frame = harness.captureCharFrame()

  expect(frame).toContain("▼ Token Limits [↻]")
  expect(frame.indexOf("Claude")).toBeLessThan(frame.indexOf("OpenAI"))
  expect(frame.indexOf("OpenAI")).toBeLessThan(frame.indexOf("Google"))
  expect(frame).toContain("■■■■■■■■■■■■  98% 4h 56m")
  expect(frame).toContain(" 91% 6d 2h")
})

test("toggles collapse via command and shows compact summary", async () => {
  const harness = await createHarness()
  const toggle = harness.commands.find(cmd => cmd.id === "local.token-limits.toggle")
  expect(toggle).toBeDefined()

  await toggle!.run()
  await harness.flush()

  const frame = harness.captureCharFrame()
  expect(harness.store.collapsed).toBe(true)
  expect(frame).toContain("▶ Token Limits (C:100 O:91 G:96)")
  expect(frame).not.toContain("Google")
})

test("aligns bars and percentages across 0%, partial, and 100% rows", async () => {
  const harness = await createHarness({
    fetchers: {
      claude: async () => ({
        buckets: [
          { id: "five_hour", label: "5h", remainingPercent: 0 },
          { id: "seven_day", label: "7d", remainingPercent: 8 },
        ],
      }),
      antigravity: async () => ({
        buckets: [{ id: "gemini-5h", label: "5h", remainingPercent: 100 }],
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

test("shows the reset countdown for the lowest limit with the sidebar hidden", async () => {
  const harness = await createHarness({
    sidebarOpen: false,
    modelProviderID: "openai",
    fetchers: {
      claude: async () => ({ buckets: [] }),
      antigravity: async () => ({ buckets: [] }),
      openai: async () => ({
        buckets: [
          { id: "primary", label: "5h", remainingPercent: 8, resetAt: "2026-12-22T17:30:00Z" },
          { id: "secondary", label: "7d", remainingPercent: 0, resetAt: "2026-12-22T19:15:00Z" },
        ],
      }),
    },
  })

  expect(harness.footer.captureCharFrame().trim()).toBe("l:0% (2h 15m)")
})

test("shows footer warning only when current model provider is in red zone", async () => {
  const harness = await createHarness({
    modelProviderID: "anthropic",
    fetchers: {
      claude: async () => ({
        buckets: [
          { id: "five_hour", label: "5h", remainingPercent: 8 },
          { id: "seven_day", label: "7d", remainingPercent: 60 },
        ],
      }),
      antigravity: async () => ({
        buckets: [
          { id: "gemini-5h", label: "5h", remainingPercent: 80 },
          { id: "gemini-weekly", label: "7d", remainingPercent: 5 },
        ],
      }),
      openai: async () => ({
        buckets: [
          { id: "primary", label: "5h", remainingPercent: 15 },
          { id: "secondary", label: "7d", remainingPercent: 50 },
        ],
      }),
    },
  })

  expect(harness.footer.captureCharFrame().trim()).toBe("l:8%")

  harness.setModelProviderID("openai")
  await harness.footer.flush()
  expect(harness.footer.captureCharFrame().trim()).toBe("")

  harness.setModelProviderID("antigravity")
  await harness.footer.flush()
  expect(harness.footer.captureCharFrame()).toContain("l:5%")
})

test("clicking footer warning expands limits and opens hidden sidebar", async () => {
  const harness = await createHarness({
    sidebarOpen: false,
    modelProviderID: "anthropic",
    initial: { collapsed: true, providers: {} },
    fetchers: {
      claude: async () => ({
        buckets: [{ id: "five_hour", label: "5h", remainingPercent: 6 }],
      }),
      antigravity: async () => ({ buckets: [] }),
      openai: async () => ({ buckets: [] }),
    },
  })

  expect(harness.footer.captureCharFrame()).toContain("l:6%")
  await harness.footer.mockMouse.click(1, 0)
  await harness.footer.flush()
  expect(harness.store.collapsed).toBe(false)
  expect(harness.dispatch).toHaveBeenCalledWith("session.sidebar.toggle")
})

test("highlights active model provider with left bar in sidebar", async () => {
  const harness = await createHarness({ modelProviderID: "antigravity" })
  const firstLines = harness.captureCharFrame().split("\n")
  expect(firstLines.find(line => line.includes("Google"))).toContain(" ▍Google")
  expect(firstLines.find(line => line.includes("OpenAI"))?.trimEnd()).toBe("  OpenAI")

  harness.setModelProviderID("openai")
  await harness.flush()
  const nextLines = harness.captureCharFrame().split("\n")
  expect(nextLines.find(line => line.includes("OpenAI"))).toContain(" ▍OpenAI")
  expect(nextLines.find(line => line.includes("Google"))?.trimEnd()).toBe("  Google")
})

test("/limits expands limits, opens hidden sidebar, and refreshes all providers", async () => {
  const closed = await createHarness({
    sidebarOpen: false,
    initial: { collapsed: true, providers: {} },
  })
  const closedCmd = closed.commands.find(cmd => cmd.slash?.name === "limits")
  expect(closedCmd).toBeDefined()

  await closedCmd!.run()
  expect(closed.store.collapsed).toBe(false)
  expect(closed.dispatch).toHaveBeenCalledWith("session.sidebar.toggle")
  expect(closed.fetchers.claude).toHaveBeenCalledTimes(2)
  expect(closed.fetchers.antigravity).toHaveBeenCalledTimes(2)
  expect(closed.fetchers.openai).toHaveBeenCalledTimes(2)

  const open = await createHarness({
    sidebarOpen: true,
    initial: { collapsed: true, providers: {} },
  })
  const openCmd = open.commands.find(cmd => cmd.slash?.name === "limits")
  await openCmd!.run()
  expect(open.store.collapsed).toBe(false)
  expect(open.dispatch).not.toHaveBeenCalled()
})

test("/limits scrolls an open sidebar to the limits section", async () => {
  const harness = await createHarness({ contentAbove: 40 })
  expect(harness.captureCharFrame()).not.toContain("Token Limits")

  await harness.commands.find(cmd => cmd.slash?.name === "limits")!.run()
  await harness.flush()

  expect(harness.captureCharFrame()).toContain("Token Limits")
  expect(harness.captureCharFrame()).toContain("OpenAI")
})

test("/limits scrolls to the limits section after opening a hidden sidebar", async () => {
  const harness = await createHarness({
    contentAbove: 40,
    sidebarOpen: false,
    initial: { collapsed: true, providers: {} },
  })

  await harness.commands.find(cmd => cmd.slash?.name === "limits")!.run()
  await harness.flush()

  expect(harness.captureCharFrame()).toContain("Token Limits")
  expect(harness.captureCharFrame()).toContain("OpenAI")
})

test("opening the sidebar without /limits keeps its scroll position", async () => {
  const harness = await createHarness({ contentAbove: 40, sidebarOpen: false })

  harness.setSidebarOpen(true)
  await harness.flush()

  expect(harness.sidebar().scrollTop).toBe(0)
  expect(harness.captureCharFrame()).not.toContain("Token Limits")
})
