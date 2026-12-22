import { describe, expect, test } from "bun:test"
import { formatReset, splitBar } from "./format"
import { parseAntigravityUsage } from "./providers/antigravity"
import { parseClaudeUsage } from "./providers/claude"
import { providerForModelProviderID } from "./providers"
import { parseOpenAIRateLimits } from "./providers/openai"

describe("parseAntigravityUsage", () => {
  test("extracts only Gemini Models with remainingPercent", () => {
    const raw = JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                {
                  id: "gemini-weekly",
                  window: "weekly",
                  remaining_fraction: 0.9632,
                  reset_time: "2026-12-25T21:42:25Z",
                },
                {
                  id: "gemini-5h",
                  window: "5h",
                  remaining_fraction: 0.9821,
                  reset_time: "2026-12-22T21:36:48Z",
                },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                { id: "3p-weekly", window: "weekly", remaining_fraction: 0.2 },
                { id: "3p-5h", window: "5h", remaining_fraction: 0.1 },
              ],
            },
          ],
        },
      },
    })

    const result = parseAntigravityUsage(raw)
    expect(result.unavailable).toBeUndefined()
    expect(result.buckets).toEqual([
      { id: "gemini-5h", label: "5h", remainingPercent: 98, resetAt: "2026-12-22T21:36:48Z" },
      { id: "gemini-weekly", label: "7d", remainingPercent: 96, resetAt: "2026-12-25T21:42:25Z" },
    ])
  })

  test("marks unavailable when Gemini group is absent", () => {
    const raw = JSON.stringify({ command: { data: { groups: [] } } })
    expect(parseAntigravityUsage(raw)).toEqual({ buckets: [], unavailable: true })
  })
})

describe("parseOpenAIRateLimits", () => {
  test("parses primary 5h and secondary 7d buckets", () => {
    const result = parseOpenAIRateLimits({
      id: 2,
      result: {
        rateLimits: {
          primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 1797972906 },
          secondary: { usedPercent: 9, windowDurationMins: 10080, resetsAt: 1798391762 },
        },
      },
    })

    expect(result.buckets).toEqual([
      {
        id: "primary",
        label: "5h",
        remainingPercent: 95,
        resetAt: new Date(1797972906 * 1000).toISOString(),
      },
      {
        id: "secondary",
        label: "7d",
        remainingPercent: 91,
        resetAt: new Date(1798391762 * 1000).toISOString(),
      },
    ])
  })

  test("marks unavailable on -32600 auth error", () => {
    expect(parseOpenAIRateLimits({ id: 2, error: { code: -32600, message: "not signed in" } })).toEqual({
      buckets: [],
      unavailable: true,
    })
  })
})

describe("parseClaudeUsage", () => {
  test("parses five_hour and seven_day buckets from control_response", () => {
    const result = parseClaudeUsage({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "2",
        response: {
          rate_limits_available: true,
          rate_limits: {
            five_hour: { utilization: 32.4, resets_at: "2026-12-22T22:00:00Z" },
            seven_day: { utilization: 14.6, resets_at: "2026-12-29T10:00:00+00:00" },
          },
        },
      },
    })

    expect(result.buckets).toEqual([
      { id: "five_hour", label: "5h", remainingPercent: 68, resetAt: "2026-12-22T22:00:00Z" },
      { id: "seven_day", label: "7d", remainingPercent: 85, resetAt: "2026-12-29T10:00:00+00:00" },
    ])
  })

  test("marks unavailable when rate_limits_available is false", () => {
    const result = parseClaudeUsage({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "2",
        response: { rate_limits_available: false },
      },
    })
    expect(result).toEqual({ buckets: [], unavailable: true })
  })
})

describe("formatting and provider mapping", () => {
  test("formats relative reset times", () => {
    const now = Date.parse("2026-12-22T17:00:00Z")
    expect(formatReset("2026-12-22T21:56:00Z", now)).toBe("4h 56m")
    expect(formatReset("2026-12-25T22:00:00Z", now)).toBe("3d 5h")
    expect(formatReset("2026-12-22T17:00:20Z", now)).toBe("<1m")
    expect(formatReset(undefined, now)).toBe("—")
  })

  test("splits usage bar cleanly", () => {
    expect(splitBar(50, 10)).toEqual({ filled: "■■■■■", empty: "■■■■■" })
    expect(splitBar(0, 4)).toEqual({ filled: "", empty: "■■■■" })
    expect(splitBar(100, 4)).toEqual({ filled: "■■■■", empty: "" })
  })

  test("maps model provider IDs to token-limit providers", () => {
    expect(providerForModelProviderID("anthropic")).toBe("claude")
    expect(providerForModelProviderID("cliproxyapi")).toBe("claude")
    expect(providerForModelProviderID("antigravity")).toBe("antigravity")
    expect(providerForModelProviderID("google")).toBe("antigravity")
    expect(providerForModelProviderID("openai")).toBe("openai")
    expect(providerForModelProviderID("unknown")).toBeUndefined()
  })
})
