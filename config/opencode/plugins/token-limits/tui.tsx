import { Plugin } from "@opencode/plugin/tui"
import type { Renderable, ScrollBoxRenderable } from "@opentui/core"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { TokenLimitsFooterWarning, TokenLimitsPanel } from "./panel"
import { defaultFetchers, providerForModelProviderID } from "./providers"
import { createLimitsScheduler } from "./scheduler"
import type { LimitsStoreState, ProviderFetchers } from "./types"

const INITIAL_STATE: LimitsStoreState = {
  collapsed: false,
  providers: {},
}

export type TokenLimitsPluginOptions = {
  readonly fetchers?: ProviderFetchers
  readonly now?: () => number
  readonly pollIntervalMs?: number
  readonly eventCooldownMs?: number
}

function scrollToPanel(panel: Renderable) {
  for (let node = panel.parent; node; node = node.parent) {
    if (!("scrollChildIntoView" in node)) continue
    const scrollBox = node as ScrollBoxRenderable
    scrollBox.scrollChildIntoView(panel, { align: "start" })
    return
  }
}

export function createTokenLimitsPlugin(options: TokenLimitsPluginOptions = {}) {
  const fetchers = options.fetchers ?? defaultFetchers

  return Plugin.define({
    id: "local.token-limits.tui",
    setup(context) {
      const [state, saveState] = context.storage.store<LimitsStoreState>("state", {
        initial: INITIAL_STATE,
      })
      const [refreshing, setRefreshing] = createSignal(false)

      const scheduler = createLimitsScheduler({
        fetchers,
        getState: () => state,
        updateState: saveState,
        now: options.now,
        pollIntervalMs: options.pollIntervalMs,
        eventCooldownMs: options.eventCooldownMs,
        onRefreshingChange: setRefreshing,
      })

      const toggle = () => {
        const expanding = state.collapsed
        void saveState(draft => {
          draft.collapsed = !draft.collapsed
        })
        if (expanding) {
          void scheduler.refreshAll(false)
        }
      }

      const refresh = () => {
        void scheduler.refreshAll(true)
      }

      const visiblePanels = new Map<string, Set<Renderable>>()
      const pendingScroll = new Set<string>()

      const openLimits = async () => {
        if (state.collapsed) {
          await saveState(draft => {
            draft.collapsed = false
          })
        }
        const route = context.ui.router.current()
        if (route.type === "session") {
          const panels = visiblePanels.get(route.sessionID)
          if (panels) {
            panels.forEach(scrollToPanel)
          } else {
            pendingScroll.add(route.sessionID)
            context.keymap.dispatch("session.sidebar.toggle")
          }
        }
        await scheduler.refreshAll(true)
      }

      const onSessionEnd = () => {
        const provider = providerForModelProviderID(context.ui.model.current()?.providerID)
        void scheduler.notifySessionEnded(provider)
      }

      const unsubscribers = [
        context.data.on("session.execution.succeeded", onSessionEnd),
        context.data.on("session.execution.failed", onSessionEnd),
        context.data.on("session.execution.interrupted", onSessionEnd),
      ]

      const stopSlot = context.ui.slot({
        append: "sidebar.content",
        render: input => {
          let panel!: Renderable
          createEffect(() => {
            const sessionID = input.sessionID
            const panels = visiblePanels.get(sessionID) ?? new Set<Renderable>()
            panels.add(panel)
            visiblePanels.set(sessionID, panels)
            if (pendingScroll.delete(sessionID)) scrollToPanel(panel)
            onCleanup(() => {
              panels.delete(panel)
              if (panels.size === 0) visiblePanels.delete(sessionID)
            })
          })
          return (
            <TokenLimitsPanel
              ref={element => {
                panel = element
              }}
              context={context}
              state={state}
              refreshing={refreshing}
              onToggle={toggle}
              onRefresh={refresh}
              now={options.now}
            />
          )
        },
      })

      const stopFooter = context.ui.slot({
        append: "prompt.footer.status",
        render: () => (
          <TokenLimitsFooterWarning context={context} state={state} now={options.now} onOpen={() => void openLimits()} />
        ),
      })

      context.keymap.layer(() => ({
        mode: "global",
        commands: [
          {
            id: "local.token-limits.refresh",
            title: "Show & Refresh Token Limits",
            palette: true,
            slash: { name: "limits" },
            run: openLimits,
          },
          {
            id: "local.token-limits.toggle",
            title: "Toggle Token Limits",
            palette: true,
            run: toggle,
          },
        ],
      }))

      scheduler.start()

      return () => {
        scheduler.dispose()
        stopFooter()
        stopSlot()
        for (const unsubscribe of unsubscribers) unsubscribe()
      }
    },
  })
}

export default createTokenLimitsPlugin()
