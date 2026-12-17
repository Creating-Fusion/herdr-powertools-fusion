# Chat bubbles for Claude Code

A Claude Code mod, not a Herdr mod: it changes how Claude Code draws its own conversation, so it
works in every Herdr terminal pane (and in any other terminal).

With it on, the conversation looks closer to the Claude app:

- **Your messages** are right-aligned bubbles.
- **Claude's replies** are left-aligned bubbles under a "✻ Claude" label, with the markdown
  rendered: headings, lists, tables, links and code.
- **Copy buttons.** Every bubble has a `⧉ Copy` button that copies its raw text, so you don't
  select across wrapped lines and borders. Every code block has a header with its language and a
  `⧉ Copy code` button that copies only the code.

Tool calls, background-task notices and messages between agents keep Claude Code's own look. The
Claude desktop app already draws bubbles, so the mod changes only the terminal.

## Turn it on and off

```
/chat-bubbles on
/chat-bubbles off
/chat-bubbles        # switch
```

The choice is kept across sessions. It starts on.

## Load it

Start Claude Code with the folder as a plugin directory:

```sh
claude --plugin-dir /path/to/herdr-powertools-fusion/claude-code/chat-bubbles
```

To load it in every session, Herdr panes included, set it once in your shell profile:

```sh
export CLAUDE_CODE_PLUGIN_DIRS=/path/to/herdr-powertools-fusion/claude-code/chat-bubbles
```

## Notes

- Clicking a Copy button needs mouse input to reach Claude Code. Herdr passes it through.
- Copying uses the terminal's clipboard (OSC 52, or the system clipboard tool). A `Copy failed`
  toast means the terminal refused it.
- Check it with `claude plugin validate claude-code/chat-bubbles`. Claude Code writes the API
  typings into `.claude-plugin/types/` when it loads the mod; they are not tracked.

## Files

- `.claude-plugin/plugin.json`: the manifest.
- `hooks/hooks.json`: names the hooks module.
- `hooks/register.tsx`: the hooks. `ui.render` on `UserMessage` and `AssistantMessage` (terminal)
  and `CodeBlock`; the `/chat-bubbles` command; the on/off value in `$.state`, mirrored to
  `$.store` so it outlives the session.
- `types/index.d.ts`: the state contract (`chat-bubbles.isOn`).
