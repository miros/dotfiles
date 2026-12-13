import { expect, mock, test } from "bun:test"
import type { Plugin } from "@opencode/plugin/tui"
import type { KeymapLayer } from "@opencode/plugin/tui/context"
import plugin from "./tui"

function model(modelID: string, variant?: string, providerID = "a") {
  return { providerID, modelID, variant }
}

type Selection = ReturnType<typeof model>

function setup(plan: Selection, build: Selection, recent: Selection[]) {
  let agent = "plan"
  let cycles = 0
  let layer: KeymapLayer
  const warn = mock(() => {})
  const current = () => agent === "plan" ? plan : build
  plugin.setup({
    keymap: {
      layer(factory: () => KeymapLayer) { layer = factory() },
      dispatch(id: string) {
        if (id === "agent.cycle") agent = "build"
        if (id === "agent.cycle.reverse") agent = "plan"
        if (id === "model.cycle_recent") {
          build = recent[cycles++ % recent.length] ?? build
        }
      },
    },
    ui: {
      toast: { show: warn },
      model: {
        current,
        variant: {
          set(variant?: string) {
            build = { ...build, variant }
            return true
          },
        },
      },
    },
  } as unknown as Plugin.Context)
  layer!.commands![0].run()
  return { agent, selected: current(), cycles, warn }
}

test("preserves the model when switching agents", () => {
  const source = model("chosen", "high")
  const result = setup(source, model("old"), [model("other"), model("chosen", "low")])
  expect(result.agent).toBe("build")
  expect(result.selected).toEqual(source)
  expect(result.warn).not.toHaveBeenCalled()
})

test("preserves default reasoning effort when models already match", () => {
  const result = setup(model("chosen"), model("chosen", "high"), [])
  expect(result.selected.variant).toBeUndefined()
  expect(result.cycles).toBe(0)
})

test("distinguishes identical model IDs across providers", () => {
  const source = model("chosen", "low", "b")
  const result = setup(source, model("chosen", "low"), [source])
  expect(result.agent).toBe("build")
  expect(result.selected.providerID).toBe("b")
})

test("returns to the original agent when the model is unavailable", () => {
  const result = setup(model("missing"), model("old"), [])
  expect(result.agent).toBe("plan")
  expect(result.selected.modelID).toBe("missing")
  expect(result.warn).toHaveBeenCalledTimes(1)
})

test("stops cycling when recent models repeat", () => {
  const result = setup(model("missing"), model("old"), [model("one"), model("two")])
  expect(result.cycles).toBe(3)
  expect(result.agent).toBe("plan")
})

test("can reach the last recent model from outside the list", () => {
  const recent = Array.from({ length: 10 }, (_, index) => model(String(index)))
  const result = setup(model("9"), model("old"), recent)
  expect(result.agent).toBe("build")
  expect(result.selected.modelID).toBe("9")
})
