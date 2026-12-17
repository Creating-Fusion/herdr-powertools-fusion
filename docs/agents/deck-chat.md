# Deck Chat

Claude Code (or Codex, or Antigravity) as a chat instead of its terminal UI: your messages as bubbles on the right, the answers as Markdown streaming in, an input box at the bottom, with a copy button on each message. The agent still runs in a host terminal of the tab, so it shows in the agents list as any agent does.

It is **copied unchanged** from [AlphaNoxLuna/herdr-deck](https://github.com/AlphaNoxLuna/herdr-deck) (`packages/deck-chat`, commit `7f23935`, MIT; see `NOTICE` and `packages/deck-chat/LICENSE`). Its own recipe, `packages/deck-chat/RECIPE.md`, says what it does, how it is built, what it runs and what to watch out for: read it in full before changing it. Keep it unchanged where you can, so a newer upstream copy can replace it whole; put a change it needs for this repository in the mods that start it.

## How it is used here

- Only the chat mod is copied, not the Deck layout or its other mods (`deck`, `deck-git`, `deck-browser`).
- On Fusion Power Tools, the tab bar (`tabs-names`) shows a **Chat** button, before Editor, once `mods/deck-chat/mod.json` is in the Herdr home. A click runs `tab.new { space, mod: "deck-chat", props: { start: true, kind: "claude", cwd } }` in the focused space, with the focused terminal's folder (else the space's): what Deck's New menu does for Claude in Chat Mode. The button is lit while the selected tab holds a chat pane.
- It needs Node 22 or newer in the machine's login shell; without it Deck Chat starts Claude in its terminal UI instead and says why.

## What does not work without Deck

- A Read card's file opens a `deck` file tab (`filetab.js`), and the model panel's agent settings open Deck's settings dialog (`models.js`): both name the `deck` mod, which is not here.
- Deck's shared settings it reads (`deck.lang`, `deck.accent`, `deck.agentEntries`, `deck.chat.modes`) are unset, so it uses its defaults: English, the theme's accent, Herdr's own agent commands.

## Tried and not tried

- `herdr-app check` passes for `tabs-names` with the button, and its tests pass. Deck Chat itself (its check, its tests, a chat started from the button) was not run when it was copied.
