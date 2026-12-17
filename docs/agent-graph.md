# Agent Graph

See every running agent at once: where it is, what it's working on, how long it's been at it, and what it started.

Open it with the **Graph** button on the tab bar (Fusion Power Tools, just before Editor), **Ctrl+Cmd+A**, or **Agent graph** in the command palette. Press Esc or ✕ to close it.

## What it shows

- **A box for each space** that has agents, named after the space and its branch.
- **A card for each agent.** A card shows:
  - the program (Claude Code, Codex and so on)
  - its status and how long it has been in it: **Working**, **Needs you**, **Done** or **Idle**
  - what it's working on, taken from its terminal title (Claude Code puts its session title there)
  - its tab, and how many terminals it started

  A card for an agent that needs you has a border in the blocked color.
- **Lines between cards** run from an agent to each terminal it started with `hc run`:
  - a sub-agent, shown as an ordinary card
  - a helper such as a dev server or a test run, shown with a dashed border

  The graph follows the whole chain, so you can see a sub-agent's own helpers too.
- **A warning on a space** when more than one of its agents works in the same folder, such as "⚠ 3 agents in platform". Those agents may change the same files. Giving each one a worktree (the space menu's **New worktree**) keeps them apart.

The header counts agents by status. Click a card to go to that agent's pane. A sub-agent or helper with no pane opens in a peek instead.

The graph updates by itself as agents start, finish and change status.

## Hide names

While names are hidden, spaces show as "Space 1", agents as "Agent 1", and tab names, branches and what agents are working on are left out.

## Limits

- **What an agent is working on** comes from its terminal title. An agent that hasn't set one says "No summary yet".
- **Lines show only terminals started with `hc run`.** Claude Code's in-process sub-agents (its Task tool) aren't terminals, so they don't appear. Messages agents send each other with `hc send` aren't drawn either.
- **The shared-folder warning** compares the folders agents run in. It can't tell two agents that only read the code from two that both edit it.

*A picture of the graph in the demo workspace is still to come.*

[Back to the README](../README.md)
