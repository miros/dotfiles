import type { Plugin } from "@opencode/plugin/tui"
import type { BoxRenderable } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import {
  ERROR_THRESHOLD,
  formatFooterWarning,
  formatReset,
  formatShortError,
  lowestRemainingPercent,
  splitBar,
  WARN_THRESHOLD,
} from "./format"
import { providerForModelProviderID } from "./providers"
import {
  PROVIDER_INITIALS,
  PROVIDER_LABELS,
  PROVIDER_ORDER,
  type LimitsStoreState,
  type ProviderSnapshot,
} from "./types"

const BAR_WIDTH = 12
const CLOCK_TICK_MS = 30_000
const INACTIVE_BAR_CHARS = {
  topLeft: "",
  topRight: "",
  bottomLeft: "",
  bottomRight: "",
  horizontal: "",
  vertical: " ",
  topT: "",
  bottomT: "",
  leftT: "",
  rightT: "",
  cross: "",
}
const ACTIVE_BAR_CHARS = { ...INACTIVE_BAR_CHARS, vertical: "▍" }

function levelColor(remainingPercent: number, theme: Plugin.Context["theme"]) {
  if (remainingPercent <= ERROR_THRESHOLD) return theme.text.feedback?.error?.base ?? theme.text.base
  if (remainingPercent <= WARN_THRESHOLD) return theme.text.feedback?.warning?.base ?? theme.text.base
  return theme.text.base
}

function barFillColor(remainingPercent: number, theme: Plugin.Context["theme"]) {
  if (remainingPercent <= ERROR_THRESHOLD) return theme.text.feedback?.error?.base ?? theme.text.base
  if (remainingPercent <= WARN_THRESHOLD) return theme.text.feedback?.warning?.base ?? theme.text.base
  return theme.text.feedback?.success?.base ?? theme.hue?.accent?.[500] ?? theme.text.base
}

export function TokenLimitsPanel(props: {
  readonly context: Plugin.Context
  readonly state: LimitsStoreState
  readonly refreshing: () => boolean
  readonly onToggle: () => void
  readonly onRefresh: () => void
  readonly now?: () => number
  readonly ref?: (panel: BoxRenderable) => void
}) {
  const { theme } = props.context
  const getNow = props.now ?? Date.now
  const [tick, setTick] = createSignal(getNow())
  const [hoverToggle, setHoverToggle] = createSignal(false)
  const [hoverRefresh, setHoverRefresh] = createSignal(false)

  createEffect(() => {
    if (props.state.collapsed) return
    setTick(getNow())
    const timer = setInterval(() => setTick(getNow()), CLOCK_TICK_MS)
    onCleanup(() => clearInterval(timer))
  })

  const visibleProviders = createMemo(() =>
    PROVIDER_ORDER.map(id => ({
      id,
      label: PROVIDER_LABELS[id],
      snapshot: props.state.providers[id],
    })).filter(entry => !(entry.snapshot?.unavailable && entry.snapshot.buckets.length === 0)),
  )

  const collapsedSummary = createMemo(() => {
    const parts: string[] = []
    for (const entry of visibleProviders()) {
      const lowest = entry.snapshot ? lowestRemainingPercent(entry.snapshot.buckets) : undefined
      if (lowest === undefined) continue
      parts.push(`${PROVIDER_INITIALS[entry.id]}:${lowest}`)
    }
    return parts.length > 0 ? ` (${parts.join(" ")})` : ""
  })

  const pctWidth = createMemo(() => {
    let width = 3
    for (const entry of visibleProviders()) {
      for (const bucket of entry.snapshot?.buckets ?? []) {
        const len = `${bucket.remainingPercent}%`.length
        if (len > width) width = len
      }
    }
    return width
  })

  const activeProvider = createMemo(() =>
    providerForModelProviderID(props.context.ui.model.current()?.providerID),
  )

  const muted = () => theme.text.muted
  const faint = () => theme.text.faint ?? theme.text.muted
  const warning = () => theme.text.feedback?.warning?.base ?? theme.text.muted
  const accent = () => theme.hue?.accent?.[500] ?? theme.text.base

  return (
    <box ref={panel => props.ref?.(panel)} flexDirection="column" gap={0}>
      <box flexDirection="row" gap={1}>
        <text
          fg={hoverToggle() ? accent() : theme.text.base}
          selectable={false}
          onMouseOver={() => setHoverToggle(true)}
          onMouseOut={() => setHoverToggle(false)}
          onMouseUp={event => {
            if (event.button !== 0 || event.isDragging) return
            event.stopPropagation()
            props.onToggle()
          }}
        >
          {`${props.state.collapsed ? "▶" : "▼"} Token Limits${props.state.collapsed ? collapsedSummary() : ""}`}
        </text>
        <Show when={!props.state.collapsed}>
          <text
            fg={props.refreshing() ? accent() : hoverRefresh() ? theme.text.base : muted()}
            selectable={false}
            onMouseOver={() => setHoverRefresh(true)}
            onMouseOut={() => setHoverRefresh(false)}
            onMouseUp={event => {
              if (event.button !== 0 || event.isDragging) return
              event.stopPropagation()
              props.onRefresh()
            }}
          >
            {props.refreshing() ? "[…]" : "[↻]"}
          </text>
        </Show>
      </box>

      <Show when={!props.state.collapsed}>
        <box flexDirection="column" gap={0}>
          <For each={visibleProviders()} fallback={<text fg={muted()}>No providers available</text>}>
            {entry => (
              <ProviderBlock
                snapshot={entry.snapshot}
                label={entry.label}
                active={activeProvider() === entry.id}
                pctWidth={pctWidth()}
                theme={theme}
                now={tick()}
                accent={accent()}
                warning={warning()}
                muted={muted()}
                faint={faint()}
              />
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}

function ProviderBlock(props: {
  readonly label: string
  readonly active: boolean
  readonly snapshot?: ProviderSnapshot
  readonly pctWidth: number
  readonly theme: Plugin.Context["theme"]
  readonly now: number
  readonly accent: Plugin.Context["theme"]["text"]["base"]
  readonly warning: Plugin.Context["theme"]["text"]["base"]
  readonly muted: Plugin.Context["theme"]["text"]["base"]
  readonly faint: Plugin.Context["theme"]["text"]["base"]
}) {
  return (
    <box
      flexDirection="column"
      border={["left"]}
      customBorderChars={props.active ? ACTIVE_BAR_CHARS : INACTIVE_BAR_CHARS}
      borderColor={props.accent}
      marginLeft={1}
    >
      <box flexDirection="row" justifyContent="space-between">
        <text fg={props.snapshot?.error ? props.muted : props.theme.text.base}>
          {props.label}
        </text>
        <Show when={props.snapshot?.error}>
          {error => <text fg={props.warning}>{`! ${formatShortError(error())}`}</text>}
        </Show>
      </box>

      <Show
        when={props.snapshot && props.snapshot.buckets.length > 0}
        fallback={<text fg={props.muted}>{props.snapshot?.error ? "  unavailable" : "  loading…"}</text>}
      >
        <For each={props.snapshot!.buckets}>
          {bucket => {
            const bar = splitBar(bucket.remainingPercent, BAR_WIDTH)
            const pct = `${bucket.remainingPercent}%`.padStart(props.pctWidth)
            const reset = formatReset(bucket.resetAt, props.now)
            return (
              <box flexDirection="row" paddingLeft={1} gap={1}>
                <text width={2} flexShrink={0} fg={props.muted}>{bucket.label}</text>
                <box flexDirection="row" width={BAR_WIDTH} flexShrink={0}>
                  <Show when={bar.filled.length > 0}>
                    <text fg={barFillColor(bucket.remainingPercent, props.theme)}>{bar.filled}</text>
                  </Show>
                  <Show when={bar.empty.length > 0}>
                    <text fg={props.faint}>{bar.empty}</text>
                  </Show>
                </box>
                <text width={props.pctWidth} flexShrink={0} fg={levelColor(bucket.remainingPercent, props.theme)}>{pct}</text>
                <text fg={props.muted}>{reset}</text>
              </box>
            )
          }}
        </For>
      </Show>
    </box>
  )
}

export function TokenLimitsFooterWarning(props: {
  readonly now?: () => number
  readonly context: Plugin.Context
  readonly state: LimitsStoreState
  readonly onOpen: () => void
}) {
  const [hovered, setHovered] = createSignal(false)
  let pressed = false

  const [minute, setMinute] = createSignal(0)
  const warningText = createMemo(() => {
    const provider = providerForModelProviderID(props.context.ui.model.current()?.providerID)
    if (!provider) return undefined
    const snapshot = props.state.providers[provider]
    if (!snapshot || snapshot.unavailable) return undefined
    minute()
    return formatFooterWarning(snapshot.buckets, props.now?.())
  })

  createEffect(() => {
    if (!warningText()) return
    const timer = setInterval(() => setMinute(value => value + 1), 60_000)
    onCleanup(() => clearInterval(timer))
  })

  const errorColor = () => props.context.theme.text.feedback?.error?.base ?? props.context.theme.text.base

  return (
    <Show when={warningText()}>
      {text => (
        <text
          fg={hovered() ? props.context.theme.text.base : errorColor()}
          selectable={false}
          onMouseDown={event => {
            if (event.button !== 0) return
            event.stopPropagation()
            event.preventDefault()
            pressed = true
          }}
          onMouseUp={event => {
            if (event.button !== 0) return
            event.stopPropagation()
            event.preventDefault()
            const clicked = pressed && !event.isDragging
            pressed = false
            if (clicked) props.onOpen()
          }}
          onMouseOver={() => setHovered(true)}
          onMouseOut={() => {
            setHovered(false)
            pressed = false
          }}
          onMouseDrag={() => {
            pressed = false
          }}
        >
          {text()}
        </text>
      )}
    </Show>
  )
}
