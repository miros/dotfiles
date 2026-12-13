import { Plugin } from "@opencode/plugin/tui"

// OpenCode keeps up to ten recent models.
const recentLimit = 10

export default Plugin.define({
  id: "local.shared-model.tui",
  setup({ keymap, ui }) {
    function cycle() {
      const source = ui.model.current()
      keymap.dispatch("agent.cycle")
      if (!source) return

      const seen = new Set<string>()
      while (true) {
        const current = ui.model.current()
        if (!current) break
        if (current.providerID === source.providerID && current.modelID === source.modelID) {
          if (current.variant === source.variant || ui.model.variant.set(source.variant)) return
          break
        }
        const key = `${current.providerID}/${current.modelID}`
        if (seen.has(key) || seen.size === recentLimit) break
        seen.add(key)
        keymap.dispatch("model.cycle_recent")
      }

      keymap.dispatch("agent.cycle.reverse")
      ui.toast.show({
        message: `Could not keep ${source.modelID} and its reasoning effort. Select it in /models and try again.`,
        variant: "warning",
      })
    }

    keymap.layer(() => ({
      mode: "base",
      commands: [{
        id: "local.shared-model.cycle",
        title: "Switch agent and keep model",
        bind: "shift+tab",
        run: cycle,
      }],
    }))
  },
})
