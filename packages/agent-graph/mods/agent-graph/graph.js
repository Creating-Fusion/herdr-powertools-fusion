// What the Agent Graph works out without Herdr: which agents and helpers there are, who started
// whom, which agents share a checkout, and where each card and edge goes. No host calls here,
// so node's tests can load it (graph.test.mjs).

export const MOD = "agent-graph";

// Card and spacing sizes, in px.
export const SIZE = { node: { w: 248, h: 76 }, gapX: 44, gapY: 12, pad: 14, header: 34, warning: 22, gap: 16, minBox: 300 };

// The order agents are counted in the summary, most urgent first, as Herdr ranks them.
export const STATUSES = ["blocked", "done", "working", "idle"];

// A terminal title as the work it names: spinners and marks at the start dropped ("✳ Fix
// login" → "Fix login"). A title that only names the program ("Claude Code", "zsh") says
// nothing about the work, so it answers null.
export function workOf(title, programName, address) {
  const text = String(title ?? "")
    .replace(/^[^\p{L}\p{N}([{"'`]+/u, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  const generic = [programName, address, "claude", "claude code", "codex", "pi", "opencode", "zsh", "bash", "fish", "sh"]
    .filter(Boolean)
    .map((s) => String(s).toLowerCase());
  return generic.includes(text.toLowerCase()) ? null : text;
}

// A tab as a card names it: its own name, else "Tab 2" (Herdr calls an unnamed tab by its place).
export function tabLabel(a) {
  const name = String(a?.tab_name ?? "").trim();
  if (name && !/^\d+$/.test(name)) return name;
  if (name) return `Tab ${name}`;
  return a?.tab_index != null ? `Tab ${a.tab_index + 1}` : "";
}

// The last part of a folder, for a checkout's label.
export const folderName = (path) => String(path ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || String(path ?? "");

// "3m" for how long an agent has been in its state.
export function ago(then, now = Date.now()) {
  if (!then) return "";
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

// The graph from Herdr's live data:
//   agents     agents(): terminals that report a status, with their space and tab
//   terminals  terminals(): every core terminal, with `parent` for one an agent started
//   spaces     spaces(): for the order and names of the spaces
// Nodes are the agents, plus every live terminal one of them started (a sub-agent when it
// reports a status, else a helper such as a dev server). A started terminal belongs to its
// starter's space. Edges run from starter to started.
export function buildGraph({ agents = [], terminals = [], spaces = [] } = {}) {
  const byAddress = new Map(terminals.filter((t) => t?.address).map((t) => [t.address, t]));
  const nodes = new Map();
  for (const a of agents) {
    if (!a?.address) continue;
    const term = byAddress.get(a.address) ?? {};
    nodes.set(a.address, {
      id: a.address,
      kind: "agent",
      status: a.status ?? "idle",
      since: a.since ?? null,
      program: a.program?.name ?? a.app ?? "Agent",
      icon: a.program?.icon ?? null,
      tint: Boolean(a.program?.tint),
      work: workOf(a.title, a.program?.name, a.address),
      tab: tabLabel(a),
      pane: a.pane ?? null,
      space: a.space,
      cwd: term.cwd ?? null,
      parent: term.parent ?? null,
    });
  }
  // Started terminals, found by walking out from the agents so a helper's own helpers come too.
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of terminals) {
      if (!t?.address || nodes.has(t.address) || !t.parent || !nodes.has(t.parent)) continue;
      if (t.state && t.state !== "live") continue;
      const parent = nodes.get(t.parent);
      const agent = Boolean(t.status && t.status !== "none" && t.status !== "unknown");
      nodes.set(t.address, {
        id: t.address,
        kind: agent ? "agent" : "helper",
        status: agent ? t.status : null,
        since: null,
        program: t.program?.name ?? t.agent ?? t.name ?? "Program",
        icon: t.program?.icon ?? null,
        tint: Boolean(t.program?.tint),
        work: workOf(t.title ?? t.name, t.program?.name, t.address) ?? (Array.isArray(t.argv) ? t.argv.join(" ") : null),
        tab: parent.tab,
        pane: null,
        space: parent.space,
        cwd: t.cwd ?? null,
        parent: t.parent,
      });
      grew = true;
    }
  }
  // A parent that is not in the graph (a shell, a terminal gone) is no parent here.
  for (const n of nodes.values()) if (n.parent && !nodes.has(n.parent)) n.parent = null;

  const edges = [...nodes.values()].filter((n) => n.parent).map((n) => ({ from: n.parent, to: n.id }));
  const spaceOrder = spaces.map((s) => s.id);
  const clusters = [];
  for (const id of [...new Set([...spaceOrder, ...[...nodes.values()].map((n) => n.space)])]) {
    const members = [...nodes.values()].filter((n) => n.space === id);
    if (!members.length) continue;
    const space = spaces.find((s) => s.id === id) ?? {};
    clusters.push({ id, name: space.name ?? "Space", branch: space.branch ?? null, machine: space.machine ?? null,
      shared: sharedCheckouts(members), nodes: members.map((n) => n.id) });
  }
  return { nodes, edges, clusters };
}

// Checkouts that more than one top-level agent of a space works in: they may edit the same
// files. [{ cwd, name, agents: [ids] }]. Started terminals are left out: working beside the
// agent that started them is what they are for.
export function sharedCheckouts(members) {
  const by = new Map();
  for (const n of members) {
    if (n.kind !== "agent" || n.parent || !n.cwd) continue;
    if (!by.has(n.cwd)) by.set(n.cwd, []);
    by.get(n.cwd).push(n.id);
  }
  return [...by.entries()].filter(([, ids]) => ids.length > 1).map(([cwd, agents]) => ({ cwd, name: folderName(cwd), agents }));
}

// How many agents are in each status, for the summary: { blocked, done, working, idle }.
export function counts(nodes) {
  const out = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const n of nodes.values()) if (n.kind === "agent" && n.status in out) out[n.status] += 1;
  return out;
}

// Where everything goes. Each space is a box; inside it every tree runs left to right (a starter,
// then what it started), and a parent sits level with the middle of its children. Boxes are laid
// in rows that wrap at `width`. Answers { width, height, boxes, cards, edges } in px, with each
// edge from the middle of the starter's right side to the middle of the started one's left.
export function layoutGraph(graph, width = 1200, size = SIZE) {
  const { node, gapX, gapY, pad, gap } = size;
  const children = new Map();
  for (const e of graph.edges) {
    if (!children.has(e.from)) children.set(e.from, []);
    children.get(e.from).push(e.to);
  }
  const boxes = [];
  const cards = new Map();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const c of graph.clusters) {
    const inBox = new Set(c.nodes);
    const roots = c.nodes.filter((id) => !graph.nodes.get(id).parent || !inBox.has(graph.nodes.get(id).parent));
    const local = new Map();
    let cursor = 0;
    let depthMax = 0;
    const place = (id, depth, seen) => {
      if (seen.has(id)) return null;
      seen.add(id);
      depthMax = Math.max(depthMax, depth);
      const kids = (children.get(id) ?? []).filter((k) => inBox.has(k)).map((k) => place(k, depth + 1, seen)).filter(Boolean);
      let top;
      if (!kids.length) {
        top = cursor;
        cursor += node.h + gapY;
      } else top = (kids[0].top + kids[kids.length - 1].top) / 2;
      const spot = { top, depth };
      local.set(id, spot);
      return spot;
    };
    const seen = new Set();
    for (const r of roots) place(r, 0, seen);
    const header = size.header + (c.shared.length ? size.warning : 0);
    const w = Math.max(size.minBox ?? 0, pad * 2 + (depthMax + 1) * node.w + depthMax * gapX);
    const h = header + pad + Math.max(0, cursor - gapY) + pad;
    if (x > 0 && x + w > width) {
      x = 0;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    boxes.push({ ...c, x, y, w, h, header });
    for (const [id, spot] of local)
      cards.set(id, { ...graph.nodes.get(id), x: x + pad + spot.depth * (node.w + gapX), y: y + header + spot.top, w: node.w, h: node.h });
    x += w + gap;
    rowHeight = Math.max(rowHeight, h);
  }
  const edges = graph.edges
    .filter((e) => cards.has(e.from) && cards.has(e.to))
    .map((e) => {
      const a = cards.get(e.from);
      const b = cards.get(e.to);
      return { ...e, x1: a.x + a.w, y1: a.y + a.h / 2, x2: b.x, y2: b.y + b.h / 2 };
    });
  const right = Math.max(0, ...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(0, ...boxes.map((b) => b.y + b.h));
  return { width: right, height: bottom, boxes, cards: [...cards.values()], edges };
}
