// Split all (Fusion Power Tools only): every terminal of the space, gathered into the clicked
// tab as an even grid. The clicked tab's own panes come along wherever they are (editors too),
// then each other tab's panes in tab order. Those tabs, now empty, go. A tab that holds anything
// but terminals (an editor, a diff, a database pane) is left where it is: such a pane's saved
// state is tied to its tab. The terminals keep running, since their panes only move. It is
// written back to the core's document with `doc.set` at the version read (document.js), so a
// change made in between refuses it.
//
// Columns: up to 3 panes side by side in one row. From 4: ceil(sqrt(n)) columns (4 → 2×2,
// 5 and 6 → 3 columns of 2, 7 to 9 → 3×3), filled in reading order. When n does not divide
// evenly, the first columns hold one pane more.

// How many panes go in each column.
export function gridShape(n) {
  if (n < 2) return [];
  if (n <= 3) return Array(n).fill(1);
  const cols = Math.ceil(Math.sqrt(n));
  const base = Math.floor(n / cols), extra = n % cols;
  return Array.from({ length: cols }, (_, i) => base + (i < extra ? 1 : 0));
}

// A container id as Herdr writes them: "s" and 32 hex digits.
export function containerId(random = Math.random) {
  let hex = "";
  for (let i = 0; i < 32; i++) hex += Math.floor(random() * 16).toString(16);
  return "s" + hex;
}

// A tab's panes in reading order, checked as Equalize checks them.
function leavesOf(root) {
  if (!root?.id || !["row", "column"].includes(root.type)) throw new Error("Unexpected split tree");
  const leaves = [];
  const seen = new Set();
  (function collect(node) {
    if (!node?.id || seen.has(node.id) || node.hidden) throw new Error("Unexpected split tree");
    seen.add(node.id);
    if (node.type === "block") {
      if (!node.content) throw new Error("Unexpected split tree");
      return void leaves.push(node);
    }
    if (!["row", "column"].includes(node.type) || !node.children?.length) throw new Error("Unexpected split tree");
    node.children.forEach(collect);
  })(root);
  return leaves;
}

const onlyTerminals = (leaves) => leaves.every((leaf) => typeof leaf.content.terminal === "string" && !leaf.content.mod);

// The tabs Split all would gather into `tab` (their local ids), from Herdr's live data: other
// tabs of the space whose every pane shows a terminal. `paneList`: panes(). For the menu,
// which shows the item when there is something to gather or more than one pane.
export function gatherable(space, tab, paneList) {
  return (space?.tabs ?? [])
    .filter((t) => t.id !== tab)
    .filter((t) => {
      const own = paneList.filter((p) => p.tab === t.id);
      return own.length > 0 && own.every((p) => p.terminal && !p.mod);
    })
    .map((t) => t.id);
}

// The document with the space's terminals gathered into `tab` as a grid, or null when there is
// nothing to change. `panesByTab`: Herdr's ordered pane IDs for each tab of the space, keyed by
// tab id (both qualified on another machine): every tab that moves must match its tree, as for
// Equalize. `newId`: a container ID (tests pass their own).
export function gridDocument(document, space, tab, panesByTab, newId = containerId) {
  const prefix = space.machine ? space.machine + "/" : "";
  const local = (id) => id.slice(prefix.length);
  // A JSON copy: Herdr's script engine has no structuredClone, and the document is JSON.
  const next = JSON.parse(JSON.stringify(document));
  const owner = next?.spaces?.find((s) => s.id === local(space.id));
  const target = owner?.tabs?.find((t) => t.id === local(tab));
  if (!target) throw new Error("Unexpected split tree");

  const matches = (t, leaves) => {
    const want = panesByTab.get(prefix + t.id);
    return Boolean(want) && want.length === leaves.length && leaves.every((leaf, i) => prefix + leaf.id === want[i]);
  };
  const gathered = [];
  const leaves = [];
  for (const t of owner.tabs) {
    const own = leavesOf(t.root);
    if (t === target) {
      if (!matches(t, own)) throw new Error("Panes changed");
      leaves.push(...own);
    } else if (onlyTerminals(own)) {
      if (!matches(t, own)) throw new Error("Panes changed");
      gathered.push(t.id);
      leaves.push(...own);
    }
  }

  const shape = gridShape(leaves.length);
  if (!shape.length) return null;
  // A pane keeps its id, type and content, and nothing of where it was.
  const block = (leaf) => ({ id: leaf.id, type: "block", content: leaf.content, size: { weight: 1 } });
  let at = 0;
  const columns = shape.map((count) => {
    const part = leaves.slice(at, (at += count));
    if (part.length === 1) return block(part[0]);
    return { id: newId(), type: "column", size: { weight: 1 }, children: part.map(block) };
  });
  const grid = { id: target.root.id, type: "row", children: columns };
  if (target.root.size) grid.size = target.root.size;
  if (!gathered.length && same(target.root, grid)) return null;
  target.root = grid;
  owner.tabs = owner.tabs.filter((t) => !gathered.includes(t.id));
  return next;
}

// Whether the tree already is this grid: same shape, panes in the same places, even weights.
// Container ids differ between the two, so they are not compared.
function same(a, b) {
  if (a.type !== b.type) return false;
  if (a.type === "block") return a.id === b.id;
  if (a.children?.length !== b.children.length) return false;
  const total = a.children.reduce((sum, c) => sum + (c.size?.px != null ? NaN : c.size?.weight ?? 1), 0);
  return a.children.every((c, i) =>
    Math.abs((c.size?.weight ?? 1) / total - 1 / a.children.length) < 1e-6 && same(c, b.children[i]));
}
