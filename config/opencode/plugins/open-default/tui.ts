import { Plugin } from "@opencode/plugin/tui"
import type { KeymapCommand } from "@opencode/plugin/tui/context"
import { execFile, type ExecFileException } from "node:child_process"
import { dirname } from "node:path"
import { trackSelectedPath } from "../_shared/selected-path"

const title = "Open with Default App"

export default Plugin.define({
  id: "local.open-default.tui",
  setup(context) {
    const selectedPath = trackSelectedPath(context, { allowDirectories: true })
    const reportOpenError = (error: ExecFileException | null, _stdout: string, stderr: string) => {
      if (error) {
        context.ui.toast.show({ title, message: stderr.trim() || error.message, variant: "error" })
      }
    }
    const open: KeymapCommand["run"] = async (_input, event) => {
      const target = await selectedPath.read(Boolean(event))
      if (target.status === "no-directory") {
        context.ui.toast.show({ title, message: "No directory to open", variant: "error" })
        return
      }
      if (target.status === "invalid-selection") {
        context.ui.toast.show({ title, message: "Select an existing file or folder path", variant: "error" })
        return
      }

      const path = target.selection?.path ?? target.directory
      execFile("/usr/bin/open", [path], (error, stdout, stderr) => {
        if (error && target.selection && /\b(?:NSOSStatusErrorDomain Code=-10814|kLSApplicationNotFoundErr)\b/.test(stderr)) {
          execFile("/usr/bin/open", [dirname(path)], reportOpenError)
          return
        }
        reportOpenError(error, stdout, stderr)
      })
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "local.open-default.open",
          title,
          bind: "<leader>o,alt+o",
          palette: true,
          run: open,
        },
      ],
      bindings: ["local.open-default.open"],
    }))
    return selectedPath.dispose
  },
})
