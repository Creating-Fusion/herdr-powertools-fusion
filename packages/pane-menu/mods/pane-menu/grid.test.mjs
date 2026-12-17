import assert from "node:assert/strict";
import test from "node:test";
import { containerId, gridDocument, gridShape } from "./grid.js";

const pane = (id, size, content = { terminal: id }) => ({ id, type: "block", size, content });
const split = (id, type, children, size) => ({ id, type, children, size });
const document = root => ({ spaces: [{ id: "space", folder: "/x", tabs: [{ id: "tab", name: "a", root }] }, { id: "other", tabs: [] }] });
const ids = () => { let n = 0; return () => `s${++n}`; };
const rootOf = doc => doc.spaces[0].tabs[0].root;
// The grid as columns of pane ids, and each node's weight.
const columns = root => root.children.map(c => c.type === "block" ? [c.id] : c.children.map(p => p.id));
const weights = root => [root.children.map(c => c.size.weight), ...root.children.filter(c => c.children).map(c => c.children.map(p => p.size.weight))];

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

test("four uneven panes in a row become an even 2×2, keeping ids and content", () => {
  const root = split("tab", "row", [pane("a", { weight: 0.5 }), pane("b", { weight: 0.25 }), pane("c", { px: 300 }), pane("d", undefined, { mod: "file-editor", props: { file: "/x/y" } })]);
  const before = document(root);
  const next = gridDocument(before, { id: "space" }, "tab", ["a", "b", "c", "d"], ids());
  const grid = rootOf(next);
  assert.equal(grid.id, "tab");
  assert.equal(grid.type, "row");
  assert.deepEqual(columns(grid), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(weights(grid), [[1, 1], [1, 1], [1, 1]]);
  assert.deepEqual(grid.children.map(c => c.id), ["s1", "s2"]);
  assert.deepEqual(grid.children[1].children[1].content, { mod: "file-editor", props: { file: "/x/y" } });
  // Everything else of the document is as it was, and the input is not changed.
  assert.deepEqual(next.spaces[1], before.spaces[1]);
  assert.equal(next.spaces[0].folder, "/x");
  assert.equal(rootOf(before).children.length, 4);
});

test("nested splits are flattened in reading order", () => {
  const root = split("tab", "row", [
    pane("a"),
    split("s-old", "column", [pane("b", { weight: 3 }), split("s-in", "row", [pane("c"), pane("d")])]),
    pane("e"),
  ]);
  const grid = rootOf(gridDocument(document(root), { id: "space" }, "tab", ["a", "b", "c", "d", "e"], ids()));
  assert.deepEqual(columns(grid), [["a", "b"], ["c", "d"], ["e"]]);
});

test("two or three panes become one even row", () => {
  const root = split("tab", "column", [pane("a", { weight: 2 }), pane("b")]);
  const grid = rootOf(gridDocument(document(root), { id: "space" }, "tab", ["a", "b"], ids()));
  assert.equal(grid.type, "row");
  assert.deepEqual(columns(grid), [["a"], ["b"]]);
});

test("a tab that is already the grid is left alone", () => {
  const root = split("tab", "row", [split("x", "column", [pane("a"), pane("b")]), split("y", "column", [pane("c", { weight: 0.5 }), pane("d", { weight: 0.5 })])]);
  assert.equal(gridDocument(document(root), { id: "space" }, "tab", ["a", "b", "c", "d"], ids()), null);
  const uneven = structuredClone(root);
  uneven.children[0].size = { weight: 2 };
  assert.notEqual(gridDocument(document(uneven), { id: "space" }, "tab", ["a", "b", "c", "d"], ids()), null);
});

test("remote IDs are matched with their machine, and a stale pane order is refused", () => {
  const root = split("tab", "row", [pane("a"), pane("b"), pane("c"), pane("d")]);
  const doc = document(root);
  assert.ok(gridDocument(doc, { id: "box/space", machine: "box" }, "box/tab", ["box/a", "box/b", "box/c", "box/d"], ids()));
  assert.throws(() => gridDocument(doc, { id: "space" }, "tab", ["b", "a", "c", "d"], ids()), /Panes changed/);
  assert.throws(() => gridDocument(doc, { id: "space" }, "tab", ["a", "b", "c"], ids()), /Panes changed/);
  assert.throws(() => gridDocument(doc, { id: "space" }, "nope", ["a"], ids()), /Unexpected/);
  const hidden = structuredClone(root);
  hidden.children[0].hidden = true;
  assert.throws(() => gridDocument(document(hidden), { id: "space" }, "tab", ["a", "b", "c", "d"], ids()), /Unexpected/);
});

test("containerId looks like Herdr's", () => {
  assert.match(containerId(), /^s[0-9a-f]{32}$/);
});
