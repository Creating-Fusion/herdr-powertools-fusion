// Split all (Fusion Power Tools only): the clicked tab's panes rearranged into an even grid.
// The panes, their terminals and editors stay. Only the split tree around them changes, and
// every section gets the same share. It is written back to the core's document with
// `doc.set` at the version read (document.js), so a change made in between refuses it.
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

// The document with the tab's root replaced by the grid, or null when the tab is already that
// grid. `panes`: Herdr's ordered pane IDs for the tab (qualified on another machine), which
// must match the tree's leaves, as for Equalize. `newId`: a container ID (tests pass their own).
export function gridDocument(document, space, tab, panes, newId = containerId) {
  const prefix = space.machine ? space.machine + "/" : "";
  const local = id => id.slice(prefix.length);
  // A JSON copy: Herdr's script engine has no structuredClone, and the document is JSON.
  const next = JSON.parse(JSON.stringify(document));
  const owner = next?.spaces?.find(s => s.id === local(space.id))?.tabs?.find(t => t.id === local(tab));
  const root = owner?.root;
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
  if (leaves.length !== panes.length || leaves.some((leaf, i) => prefix + leaf.id !== panes[i])) throw new Error("Panes changed");

  const shape = gridShape(leaves.length);
  if (!shape.length) return null;
  // A leaf keeps its id, type and content, and nothing of where it was.
  const block = leaf => ({ id: leaf.id, type: "block", content: leaf.content, size: { weight: 1 } });
  let at = 0;
  const columns = shape.map(count => {
    const part = leaves.slice(at, (at += count));
    if (part.length === 1) return block(part[0]);
    return { id: newId(), type: "column", size: { weight: 1 }, children: part.map(block) };
  });
  const grid = { id: root.id, type: "row", children: columns };
  if (root.size) grid.size = root.size;
  if (same(root, grid)) return null;
  owner.root = grid;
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
