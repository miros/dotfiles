import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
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
        render: () => (
          <TokenLimitsPanel
            context={context}
            state={state}
            refreshing={refreshing}
            onToggle={toggle}
            onRefresh={refresh}
            now={options.now}
          />
        ),
      })

      const stopFooter = context.ui.slot({
        append: "prompt.footer.status",
        render: () => <TokenLimitsFooterWarning context={context} state={state} />,
      })

      context.keymap.layer(() => ({
        mode: "global",
        commands: [
          {
            id: "local.token-limits.refresh",
            title: "Refresh Token Limits",
            palette: true,
            slash: { name: "limits" },
            run: () => scheduler.refreshAll(true),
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
