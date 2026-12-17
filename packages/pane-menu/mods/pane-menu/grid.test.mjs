import assert from "node:assert/strict";
import test from "node:test";
import { containerId, gatherable, gridDocument, gridShape, prune, restoreDocument } from "./grid.js";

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
  const next = gridDocument(before, { id: "space" }, "c", byTab(before), ids()).document;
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
  const next = gridDocument(before, { id: "space" }, "a", byTab(before), ids()).document;
  assert.deepEqual(tabsOf(next), ["a", "b"]);
  assert.deepEqual(columns(rootOf(next, "a")), [["pa"], ["ed"], ["pc"]]);
  assert.deepEqual(rootOf(next, "a").children[1].content, editor);
  assert.deepEqual(rootOf(next, "b"), before.spaces[0].tabs[1].root);
});

test("one tab of uneven or nested panes is regridded on its own", () => {
  const root = split("a", "row", [pane("p1", { weight: 0.5 }), split("s-old", "column", [pane("p2", { weight: 3 }), split("s-in", "row", [pane("p3"), pane("p4")])])]);
  const before = doc({ id: "a", name: "a", root });
  const next = gridDocument(before, { id: "space" }, "a", byTab(before), ids()).document;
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
  assert.deepEqual(tabsOf(gridDocument(before, { id: "box/space", machine: "box" }, "box/a", byTab(before, "box/"), ids()).document), ["a"]);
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

// Herdr's pane order for one tab of a document.
const panesOf = (d, tab, prefix = "") => byTab(d, prefix).get(prefix + tab);

test("the snapshot holds the clicked tab's root and the gathered tabs on each side, in order", () => {
  const before = doc(tabOf("a", pane("pa")), tabOf("b", pane("pb")), tabOf("c", pane("pc"), pane("pc2")), tabOf("d", pane("pd")));
  const { snapshot } = gridDocument(before, { id: "space" }, "c", byTab(before), ids());
  assert.deepEqual(snapshot.before.map(t => t.id), ["a", "b"]);
  assert.deepEqual(snapshot.after.map(t => t.id), ["d"]);
  assert.deepEqual(snapshot.root, before.spaces[0].tabs[2].root);
  assert.deepEqual(snapshot.panes, ["pa", "pb", "pc", "pc2", "pd"]);
  assert.equal(snapshot.before[0].name, "a");
});

test("Restore tabs puts every tab back as it was, in its place", () => {
  const before = doc(tabOf("a", pane("pa")), tabOf("b", pane("pb")), tabOf("c", pane("pc"), pane("pc2")), tabOf("d", pane("pd")));
  const split = gridDocument(before, { id: "space" }, "c", byTab(before), ids());
  const back = restoreDocument(split.document, { id: "space" }, "c", panesOf(split.document, "c"), split.snapshot);
  assert.deepEqual(back.spaces[0].tabs, before.spaces[0].tabs);
  assert.deepEqual(back.spaces[1], before.spaces[1]);
});

test("Restore tabs leaves out closed panes and keeps added ones in the clicked tab", () => {
  const before = doc(tabOf("a", pane("pa")), tabOf("b", pane("pb"), pane("pb2")), tabOf("c", pane("pc")));
  const split = gridDocument(before, { id: "space" }, "b", byTab(before), ids());
  // Close pa (its tab then has nothing to come back with) and pb2, and add pn to the grid.
  const changed = JSON.parse(JSON.stringify(split.document));
  const keep = new Set(["pb", "pc"]);
  const grid = prune(changed.spaces[0].tabs[0].root, keep);
  changed.spaces[0].tabs[0].root = { ...grid, children: [...grid.children, pane("pn", { weight: 1 })] };
  const back = restoreDocument(changed, { id: "space" }, "b", panesOf(changed, "b"), split.snapshot);
  assert.deepEqual(tabsOf(back), ["b", "c"]);
  assert.deepEqual(columns(rootOf(back, "b")), [["pb"], ["pn"]]);
  assert.equal(rootOf(back, "b").id, "b");
  assert.deepEqual(rootOf(back, "c"), before.spaces[0].tabs[2].root);
});

test("a second Split all extends the snapshot, so Restore goes back to before the first", () => {
  const before = doc(tabOf("a", pane("pa")), tabOf("b", pane("pb")));
  const first = gridDocument(before, { id: "space" }, "a", byTab(before), ids());
  // A new tab appears after the first Split all, and is gathered by a second one.
  const more = JSON.parse(JSON.stringify(first.document));
  more.spaces[0].tabs.push(tabOf("n", pane("pn")));
  const second = gridDocument(more, { id: "space" }, "a", byTab(more), ids(), first.snapshot);
  assert.deepEqual(second.snapshot.after.map(t => t.id), ["b", "n"]);
  assert.deepEqual(second.snapshot.root, before.spaces[0].tabs[0].root);
  const back = restoreDocument(second.document, { id: "space" }, "a", panesOf(second.document, "a"), second.snapshot);
  assert.deepEqual(tabsOf(back), ["a", "b", "n"]);
  assert.deepEqual(rootOf(back, "a"), before.spaces[0].tabs[0].root);
});

test("Restore tabs refuses when the tabs were changed by other means", () => {
  const before = doc(tabOf("a", pane("pa")), tabOf("b", pane("pb")));
  const done = gridDocument(before, { id: "space" }, "a", byTab(before), ids());
  // A gathered pane turned up in another tab, or a tab with a gathered tab's id exists again.
  const moved = JSON.parse(JSON.stringify(done.document));
  moved.spaces[0].tabs[0].root = split("a", "row", [pane("pa")]);
  moved.spaces[0].tabs.push(tabOf("x", pane("pb")));
  assert.throws(() => restoreDocument(moved, { id: "space" }, "a", panesOf(moved, "a"), done.snapshot), /Panes changed/);
  const again = JSON.parse(JSON.stringify(done.document));
  again.spaces[0].tabs.push(tabOf("b", pane("other")));
  assert.throws(() => restoreDocument(again, { id: "space" }, "a", panesOf(again, "a"), done.snapshot), /Panes changed/);
  assert.throws(() => restoreDocument(done.document, { id: "space" }, "a", ["pa"], done.snapshot), /Panes changed/);
  assert.throws(() => restoreDocument(done.document, { id: "space" }, "a", panesOf(done.document, "a"), null), /Nothing to restore/);
});

test("prune keeps a lone child in its container's place and size", () => {
  const root = split("r", "row", [pane("a", { weight: 2 }), split("c", "column", [pane("b"), pane("x")], { weight: 3 })]);
  assert.deepEqual(prune(root, new Set(["a", "b"])), split("r", "row", [pane("a", { weight: 2 }), pane("b", { weight: 3 })]));
  assert.equal(prune(root, new Set()), null);
});
