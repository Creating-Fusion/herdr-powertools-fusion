import test from "node:test";
import assert from "node:assert/strict";
import { SIZE, ago, buildGraph, counts, folderName, layoutGraph, sharedCheckouts, tabLabel, workOf } from "./graph.js";

const claude = { name: "Claude Code", icon: "icons/claude.svg", tint: false };
const agent = (address, o = {}) => ({
  address,
  pane: `p-${address}`,
  space: o.space ?? "s1",
  tab: o.tab ?? "tab1",
  tab_index: o.tab_index ?? 0,
  tab_name: o.tab_name ?? "",
  status: o.status ?? "working",
  since: o.since ?? 1000,
  app: "claude-code",
  program: claude,
  title: o.title ?? "✳ Fix the login redirect",
});
const term = (address, o = {}) => ({ address, state: "live", cwd: "/code/app", parent: null, ...o });
const spaces = [{ id: "s1", name: "app", branch: "main" }, { id: "s2", name: "site", branch: "dev" }];

test("workOf drops leading marks and refuses a title that only names the program", () => {
  assert.equal(workOf("✳ Fix the login redirect", "Claude Code"), "Fix the login redirect");
  assert.equal(workOf("⠐  Review   PR #12", "Claude Code"), "Review PR #12");
  assert.equal(workOf("✳ Claude Code", "Claude Code"), null);
  assert.equal(workOf("zsh", "zsh"), null);
  assert.equal(workOf("", "x"), null);
  assert.equal(workOf("(draft) notes", "x"), "(draft) notes");
  assert.equal(workOf("t4k", "Claude Code", "t4k"), null, "a title that is only the terminal's address");
});

test("tabLabel names an unnamed tab by its place", () => {
  assert.equal(tabLabel({ tab_name: "fix login" }), "fix login");
  assert.equal(tabLabel({ tab_name: "3" }), "Tab 3");
  assert.equal(tabLabel({ tab_name: "", tab_index: 0 }), "Tab 1");
  assert.equal(tabLabel({}), "");
});

test("folderName and ago", () => {
  assert.equal(folderName("/Users/me/code/platform/"), "platform");
  assert.equal(ago(null), "");
  assert.equal(ago(0, 59_000), "");
  assert.equal(ago(1, 45_001), "45s");
  assert.equal(ago(1, 1 + 5 * 60_000), "5m");
  assert.equal(ago(1, 1 + 3 * 3_600_000), "3h");
});

test("buildGraph links agents to what they started, in the starter's space", () => {
  const g = buildGraph({
    agents: [agent("t1", { tab_name: "fix login" }), agent("t2", { space: "s2", status: "blocked" })],
    terminals: [
      term("t1"),
      term("t2", { cwd: "/code/site" }),
      term("t5", { parent: "t1", status: "working", program: claude, title: "✳ Write the tests" }),
      term("t6", { parent: "t5", argv: ["pnpm", "dev"], program: { name: "node" } }),
      term("t7", { parent: "t1", state: "exited" }),
      term("t8", { parent: "t99" }),
    ],
    spaces,
  });
  assert.deepEqual([...g.nodes.keys()].sort(), ["t1", "t2", "t5", "t6"]);
  assert.equal(g.nodes.get("t1").work, "Fix the login redirect");
  assert.equal(g.nodes.get("t1").tab, "fix login");
  assert.equal(g.nodes.get("t5").kind, "agent");
  assert.equal(g.nodes.get("t5").space, "s1");
  assert.equal(g.nodes.get("t6").kind, "helper");
  assert.equal(g.nodes.get("t6").work, "pnpm dev");
  assert.deepEqual(g.edges, [{ from: "t1", to: "t5" }, { from: "t5", to: "t6" }]);
  assert.deepEqual(g.clusters.map((c) => [c.id, c.nodes.length]), [["s1", 3], ["s2", 1]]);
  assert.deepEqual(counts(g.nodes), { blocked: 1, done: 0, working: 2, idle: 0 });
});

test("an agent whose parent is a plain shell is a root", () => {
  const g = buildGraph({ agents: [agent("t1")], terminals: [term("t1", { parent: "t0" }), term("t0")], spaces });
  assert.equal(g.nodes.get("t1").parent, null);
  assert.deepEqual(g.edges, []);
});

test("sharedCheckouts flags top-level agents in one folder, not what they started", () => {
  const members = [
    { id: "a", kind: "agent", cwd: "/code/app", parent: null },
    { id: "b", kind: "agent", cwd: "/code/app", parent: null },
    { id: "c", kind: "agent", cwd: "/code/app", parent: "a" },
    { id: "d", kind: "agent", cwd: "/code/other", parent: null },
    { id: "e", kind: "helper", cwd: "/code/other", parent: null },
  ];
  assert.deepEqual(sharedCheckouts(members), [{ cwd: "/code/app", name: "app", agents: ["a", "b"] }]);
});

test("layoutGraph puts a parent level with its children and wraps boxes into rows", () => {
  const g = buildGraph({
    agents: [agent("t1"), agent("t2", { space: "s2" })],
    terminals: [term("t1"), term("t2"), term("t5", { parent: "t1" }), term("t6", { parent: "t1" })],
    spaces,
  });
  const { node, gapX, gapY, pad, header, gap, warning, minBox } = SIZE;
  const wide = layoutGraph(g, 5000);
  const card = (id) => wide.cards.find((c) => c.id === id);
  assert.equal(card("t5").x, pad + node.w + gapX);
  assert.equal(card("t6").y - card("t5").y, node.h + gapY);
  assert.equal(card("t1").y, (card("t5").y + card("t6").y) / 2);
  assert.equal(wide.boxes.length, 2);
  assert.equal(wide.boxes[1].y, 0, "both boxes fit in one row");
  assert.equal(wide.boxes[1].x, wide.boxes[0].w + gap);
  assert.equal(wide.boxes[0].h, header + pad + 2 * node.h + gapY + pad);
  const edge = wide.edges.find((e) => e.to === "t5");
  assert.deepEqual([edge.x1, edge.y1, edge.x2, edge.y2], [card("t1").x + node.w, card("t1").y + node.h / 2, card("t5").x, card("t5").y + node.h / 2]);

  const one = buildGraph({ agents: [agent("a"), agent("b")], terminals: [term("a"), term("b")], spaces });
  const flagged = layoutGraph(one, 5000);
  assert.equal(flagged.boxes[0].header, header + warning, "a shared checkout adds a line to the header");
  assert.equal(flagged.boxes[0].w, Math.max(minBox, pad * 2 + node.w));
  assert.equal(flagged.cards[0].y, header + warning);

  const narrow = layoutGraph(g, 400);
  assert.equal(narrow.boxes[1].x, 0);
  assert.equal(narrow.boxes[1].y, narrow.boxes[0].h + gap, "the second box wraps under the first");
  assert.equal(narrow.height, narrow.boxes[1].y + narrow.boxes[1].h);
});

test("an empty graph lays out to nothing", () => {
  const l = layoutGraph(buildGraph({}));
  assert.deepEqual([l.width, l.height, l.cards.length, l.edges.length], [0, 0, 0, 0]);
});
