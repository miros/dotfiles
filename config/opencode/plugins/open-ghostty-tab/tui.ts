import { Plugin } from "@opencode/plugin/tui"
import { execFile } from "node:child_process"

const tabScript = `on run argv
  tell application "Ghostty"
    set cfg to new surface configuration
    set initial working directory of cfg to item 1 of argv
    new tab in front window with configuration cfg
  end tell
end run`

const splitHeightPercent = 30

// Ghostty creates 50/50 splits and its resize_split action moves the divider in points.
// The pane height comes from the TTY window size, which Ghostty reports in device pixels.
const splitDownScript = `use framework "AppKit"
use scripting additions

on run argv
  set heightPercent to (item 2 of argv) as integer
  set scale to (current application's NSScreen's mainScreen()'s backingScaleFactor()) as real
  tell application "Ghostty"
    set cfg to new surface configuration
    set initial working directory of cfg to item 1 of argv
    set current to focused terminal of selected tab of front window
    set currentTty to tty of current
  end tell
  set pixelHeight to (do shell script "python3 -I -c 'import fcntl,os,sys,termios; fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NOCTTY); print(int.from_bytes(fcntl.ioctl(fd,termios.TIOCGWINSZ,bytes(8))[6:8],sys.byteorder))' " & quoted form of currentTty) as integer
  set amount to round ((50 - heightPercent) * pixelHeight / (100 * scale))
  tell application "Ghostty"
    set created to split current direction down with configuration cfg
    if amount > 0 then perform action ("resize_split:down," & amount) on created
  end tell
end run`

export default Plugin.define({
  id: "local.open-ghostty-tab.tui",
  setup(context) {
    const directory = () => {
      const route = context.ui.router.current()
      if (route?.type === "session") {
        const dir = context.data.session.get(route.sessionID)?.location?.directory
        if (dir) return dir
      }
      return (context.location ?? context.data.location.default())?.directory
    }

    const open = (script: string, ...args: string[]) => {
      if (process.env.TERM_PROGRAM !== "ghostty") {
        context.ui.toast.show({ message: "Not running in Ghostty", variant: "error" })
        return
      }
      const dir = directory()
      if (!dir) {
        context.ui.toast.show({ message: "No directory to open", variant: "error" })
        return
      }
      execFile("osascript", ["-e", script, dir, ...args], (error, _stdout, stderr) => {
        if (error) {
          context.ui.toast.show({ title: "Ghostty", message: stderr.trim() || error.message, variant: "error" })
        }
      })
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "local.open-ghostty-tab.open",
          title: "Open Ghostty tab here",
          group: "Ghostty",
          bind: "<leader>?,<leader>shift+?,alt+shift+/,alt+shift+?,alt+?",
          palette: true,
          slash: { name: "open-ghostty-tab" },
          run: () => open(tabScript),
        },
        {
          id: "local.open-ghostty-tab.split-down",
          title: "Open Ghostty split down here",
          group: "Ghostty",
          bind: "<leader>/,alt+/",
          palette: true,
          slash: { name: "open-ghostty-split" },
          run: () => open(splitDownScript, String(splitHeightPercent)),
        },
      ],
    }))
  },
})
