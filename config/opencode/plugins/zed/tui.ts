import { Plugin } from "@opencode/plugin/tui"
import type { KeymapCommand } from "@opencode/plugin/tui/context"
import { spawn } from "node:child_process"
import { trackSelectedPath } from "../_shared/selected-path"

export default Plugin.define({
  id: "local.zed.tui",
  setup(context) {
    const selectedPath = trackSelectedPath(context)

    const open: KeymapCommand["run"] = async (_input, event) => {
      const target = await selectedPath.read(Boolean(event))
      if (target.status === "no-directory") {
        context.ui.toast.show({ message: "No directory to open", variant: "error" })
        return
      }
      if (target.status === "invalid-selection") {
        context.ui.toast.show({ title: "Zed", message: "Select an existing file path", variant: "error" })
        return
      }
      const args = ["--classic", target.directory]
      if (target.selection) {
        const { path, line } = target.selection
        args.push(line ? `${path}:${line}` : path)
      }
      const child = spawn("zed", args, { detached: true, stdio: "ignore" })
      child.on("error", (error) => {
        context.ui.toast.show({ title: "Zed", message: error.message, variant: "error" })
      })
      child.on("exit", (code) => {
        if (code !== 0) {
          context.ui.toast.show({ title: "Zed", message: `zed exited with code ${code}`, variant: "error" })
        }
      })
      child.unref()
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "local.zed.open",
          title: "Open in Zed",
          group: "Zed",
          bind: "<leader>z,alt+z",
          palette: true,
          slash: { name: "zed" },
          run: open,
        },
      ],
      bindings: ["local.zed.open"],
    }))
    return selectedPath.dispose
  },
})
