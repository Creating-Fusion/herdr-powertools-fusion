import assert from "node:assert/strict";
import test from "node:test";
import { containerId, gatherable, gridDocument, gridShape } from "./grid.js";

// As in the document, which is JSON: no key is undefined.
const pane = (id, size, content = { terminal: "t-" + id }) => ({ id, type: "block", ...(size ? { size } : {}), content });
const split = (id, type, children, size) => ({ id, type, children, ...(size ? { size } : {}) });
const tabOf = (id, ...panes) => ({ id, name: id, root: split(id, "row", panes) });
const doc = (...tabs) => ({ spaces: [{ id: "space", folder: "/x", name: "s", tabs }, { id: "other", tabs: [tabOf("z", pane("zz"))] }] });
const ids = () => { let n = 0; return () => `s${++n}`; };
// Herdr's ordered pane IDs for every tab of the document's first space.
const byTab = (d, prefix = "") => new Map(d.spaces[0].tabs.map(t => {
  const out = [];
  (function walk(n) { if (n.type === "block") out.push(prefix + n.id); else n.children.forEach(walk); })(t.root);
  return [prefix + t.id, out];
}));
const tabsOf = d => d.spaces[0].tabs.map(t => t.id);
const rootOf = (d, tab) => d.spaces[0].tabs.find(t => t.id === tab).root;
const columns = root => root.children.map(c => c.type === "block" ? [c.id] : c.children.map(p => p.id));

test("gridShape: one row up to 3, then near-square with the extra panes first", () => {
  assert.deepEqual(gridShape(1), []);
  assert.deepEqual(gridShape(2), [1, 1]);
  assert.deepEqual(gridShape(3), [1, 1, 1]);
  assert.deepEqual(gridShape(4), [2, 2]);
  assert.deepEqual(gridShape(5), [2, 2, 1]);
  assert.deepEqual(gridShape(6), [2, 2, 2]);
  assert.deepEqual(gridShape(7), [3, 2, 2]);
  assert.deepEqual(gridShape(9), [3, 3, 3]);
  assert.deepEqual(gridShape(10), [3, 3, 2, 2]);
});

test("five one-terminal tabs become one tab with a 2/2/1 grid, in tab order", () => {
  const before = doc(tabOf("a", pane("pa")), tabOf("b", pane("pb")), tabOf("c", pane("pc")), tabOf("d", pane("pd")), tabOf("e", pane("pe")));
  const next = gridDocument(before, { id: "space" }, "c", byTab(before), ids());
  assert.deepEqual(tabsOf(next), ["c"]);
  const grid = rootOf(next, "c");
  assert.equal(grid.id, "c");
  assert.deepEqual(columns(grid), [["pa", "pb"], ["pc", "pd"], ["pe"]]);
  assert.deepEqual(grid.children[0].children[1].content, { terminal: "t-pb" });
  assert.ok(grid.children.every(c => c.size.weight === 1));
  // Other spaces and the space's own fields stay, and the input is not changed.
  assert.deepEqual(next.spaces[1], before.spaces[1]);
  assert.equal(next.spaces[0].folder, "/x");
  assert.equal(before.spaces[0].tabs.length, 5);
});

test("a tab with an editor stays where it is; the clicked tab's own editor comes along", () => {
  const editor = { mod: "file-editor", props: { file: "/x/y" } };
  const before = doc(
    tabOf("a", pane("pa"), pane("ed", undefined, editor)),
    tabOf("b", pane("pb"), pane("db", undefined, { mod: "database-explorer", props: { space: "space", tab: "b" } })),
    tabOf("c", pane("pc")),
  );
  const next = gridDocument(before, { id: "space" }, "a", byTab(before), ids());
  assert.deepEqual(tabsOf(next), ["a", "b"]);
  assert.deepEqual(columns(rootOf(next, "a")), [["pa"], ["ed"], ["pc"]]);
  assert.deepEqual(rootOf(next, "a").children[1].content, editor);
  assert.deepEqual(rootOf(next, "b"), before.spaces[0].tabs[1].root);
});

test("one tab of uneven or nested panes is regridded on its own", () => {
  const root = split("a", "row", [pane("p1", { weight: 0.5 }), split("s-old", "column", [pane("p2", { weight: 3 }), split("s-in", "row", [pane("p3"), pane("p4")])])]);
  const before = doc({ id: "a", name: "a", root });
  const next = gridDocument(before, { id: "space" }, "a", byTab(before), ids());
  assert.deepEqual(columns(rootOf(next, "a")), [["p1", "p2"], ["p3", "p4"]]);
  assert.deepEqual(rootOf(next, "a").children.map(c => c.id), ["s1", "s2"]);
});

test("nothing to do: a lone pane, or a tab that already is the grid", () => {
  const lone = doc(tabOf("a", pane("pa")));
  assert.equal(gridDocument(lone, { id: "space" }, "a", byTab(lone), ids()), null);
  const even = doc({ id: "a", name: "a", root: split("a", "row", [split("x", "column", [pane("p1"), pane("p2")]), split("y", "column", [pane("p3", { weight: 0.5 }), pane("p4", { weight: 0.5 })])]) });
  assert.equal(gridDocument(even, { id: "space" }, "a", byTab(even), ids()), null);
});

test("remote IDs are matched with their machine; a stale pane order is refused", () => {
  const before = doc(tabOf("a", pane("pa")), tabOf("b", pane("pb"), pane("pc")));
  assert.deepEqual(tabsOf(gridDocument(before, { id: "box/space", machine: "box" }, "box/a", byTab(before, "box/"), ids())), ["a"]);
  const stale = byTab(before);
  stale.set("b", ["pc", "pb"]);
  assert.throws(() => gridDocument(before, { id: "space" }, "a", stale, ids()), /Panes changed/);
  const missing = byTab(before);
  missing.delete("a");
  assert.throws(() => gridDocument(before, { id: "space" }, "a", missing, ids()), /Panes changed/);
  assert.throws(() => gridDocument(before, { id: "space" }, "nope", byTab(before), ids()), /Unexpected/);
  const hidden = structuredClone(before);
  hidden.spaces[0].tabs[1].root.children[0].hidden = true;
  assert.throws(() => gridDocument(hidden, { id: "space" }, "a", byTab(hidden), ids()), /Unexpected/);
});

test("gatherable lists the other tabs whose panes are all terminals", () => {
  const space = { tabs: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }] };
  const list = [
    { pane: "1", tab: "a", terminal: "t1" },
    { pane: "2", tab: "b", terminal: "t2" },
    { pane: "3", tab: "c", terminal: null, mod: "file-editor" },
    { pane: "4", tab: "c", terminal: "t4" },
  ];
  assert.deepEqual(gatherable(space, "a", list), ["b"]);
  assert.deepEqual(gatherable({ tabs: [{ id: "a" }] }, "a", list), []);
});

test("containerId looks like Herdr's", () => {
  assert.match(containerId(), /^s[0-9a-f]{32}$/);
});
