# Agent Graph

Every running agent as a card, grouped by space, with an edge from an agent to each terminal it started (a sub-agent or a helper). It says what each agent is working on, flags agents sharing a checkout, and goes to an agent on a click. It is not a clone of anything of Herdr's. The user-facing page is `docs/agent-graph.md`.

## Files

- `mod.json`: `place: "none"`, a dialog overlay (0.9 × 0.85 of the window), and the palette's **Agent graph** entry (`mod.open` on this mod, group Agents). The key is `ctrl-cmd-a` → `mod.open:agent-graph` in `packages/agent-graph/keys.json` and the root `keys.json`.
- `graph.js`: pure logic, tested in node (`graph.test.mjs`):
  - `buildGraph({ agents, terminals, spaces })` builds the nodes, edges and space boxes.
  - `layoutGraph(graph, width)` works out the px positions.
  - `workOf()` turns a terminal title into the work it names.
  - `tabLabel()`, `sharedCheckouts()`, `counts()`, `ago()` and `folderName()` are helpers.
- The tab bar's **Graph** button (`tabs-names`, Fusion Power Tools only, between Chat and Editor, once `mods/agent-graph/mod.json` is in the home) runs the same `mod.open`. See `hide-names.md`.
- `main.js`: the view. It draws boxes, edges and cards as absolutely positioned children of one canvas `div` inside a two-axis scroll area. The same view works as a dialog (`props().overlay`, with a ✕) and as a pane (`tab.new {mod: "agent-graph"}`).

## How it behaves

- **Data.** Everything comes from `agents()`, `terminals()` and `spaces()`, read in `render`. Herdr redraws the view when they change, so it never polls them. A 30 s timer only re-renders while `window()?.visible`, to age the "3m" labels. There is no timer under `checking()`.
- **Nodes.** Every agent is a node. Then, repeating until nothing changes, so a helper's own helpers come too, so is every terminal that:
  - is `live`
  - has a `parent` that is already a node

  A started terminal that reports a status is an `agent`, otherwise a `helper`. It takes its starter's space and tab, because Herdr puts a sub-agent in its parent's tab without a pane. A `parent` that isn't a node, such as a plain shell, is cleared, so the node becomes a root.
- **Work text.** `workOf()` strips leading non-letter marks (Claude Code's spinner and ✳). It answers null when the title is only the program's name, a common agent or shell name, or the terminal's address. A null title shows as "No summary yet". A helper with no useful title shows its `argv`.
- **Tabs.** Herdr names an unnamed tab by its place ("1"). `tabLabel()` shows that as "Tab 1".
- **Shared checkouts.** `sharedCheckouts()` groups a space's top-level agents (agents, not helpers, with no parent) by `cwd`. A folder with more than one agent adds a warning line under the box's header, and `layoutGraph` makes the header `SIZE.warning` taller.
- **Layout.** Each box lays its trees out left to right: a starter at depth 0, what it started at depth 1, and so on. A leaf takes the next free row. A parent is centred on its first and last child. Boxes are at least `SIZE.minBox` wide, and are laid in rows that wrap at the scroll area's width (from `on_size_change` on the root). Each edge is one cubic bezier, `PathBuilder.stroke(1.5)`, drawn with `window.paint_path` in an absolute full-size element. Its coordinates are canvas px. Edges take the started node's status color, or `dim` for a helper.
- **Click.** A card with a pane runs `pane.focus {terminal}`. A card without one runs `terminal.peek {terminal}`. Either way, the dialog then closes itself.
- **Hide names.** While shared `names.hidden` is set, spaces show as "Space N" and cards as "Agent N". Tab names, branches and work text aren't drawn, and the shared-checkout line says "one folder".

## Behavior to preserve

- Read the live data in `render`, never in a timer. Keep the timer for the age labels only, and only while the window is visible.
- Keep `graph.js` free of host calls, so the tests can load it.
- Draw nothing the person hid: keep the `hidden` checks on every name and title.

## Tried and not tried

- `node --test` covers `graph.js` (8 tests).
- **Tried in the running app (macOS):**
  - It opened from `mod.open` with three Claude Code agents in one space. They showed their titles and statuses, and the shared-checkout warning appeared.
  - A helper started from one agent with `hc run -- sleep 300` showed as a dashed card, with an edge from that agent.
- **Not tried:**
  - clicking a card (`pane.focus`, `terminal.peek`)
  - a sub-agent that reports a status
  - spaces on another machine
  - Hide names
  - a graph wider than the window, which needs the two-axis scroll
- `herdr-app check` passes. It hangs for every mod while the app has a `pane-menu` popup open, so close any open menu before running it.
