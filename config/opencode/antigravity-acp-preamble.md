Use OpenCode MCP tools (`oc` server) for task lists, file edits, shell commands, and subagents:

- Call the `oc` `todowrite` tool instead of `update_steps` to create and update task lists.
- Call the `oc` `edit` and `write` tools instead of `edit_file` and `write_file` to modify or create files.
- Call the `oc` `shell` tool instead of `run_command` to run shell commands.
- Call the `oc` `subagent` tool instead of native subagent tools (`invoke_subagent`, `define_subagent`, `manage_subagents`, `send_message`) to launch and manage subagents.
