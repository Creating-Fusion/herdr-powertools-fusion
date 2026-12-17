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

// The space's terminals gathered into `tab` as a grid: { document, snapshot }, or null when
// there is nothing to change. `panesByTab`: Herdr's ordered pane IDs for each tab of the space,
// keyed by tab id (both qualified on another machine): every tab that moves must match its
// tree, as for Equalize. `previous`: the snapshot of an earlier Split all on this tab, which this
// one extends, so that Restore tabs goes back to before the first. `newId`: a container ID
// (tests pass their own).
//
// The snapshot is what Restore tabs needs, in the core's local ids: the clicked tab's root as it
// was, the gathered tabs whole (id, name, root) on either side of it, in order, and the panes the
// grid holds.
export function gridDocument(document, space, tab, panesByTab, newId = containerId, previous = null) {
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
  const before = [], after = [];
  let passed = false;
  for (const t of owner.tabs) {
    const own = leavesOf(t.root);
    if (t === target) {
      if (!matches(t, own)) throw new Error("Panes changed");
      leaves.push(...own);
      passed = true;
    } else if (onlyTerminals(own)) {
      if (!matches(t, own)) throw new Error("Panes changed");
      gathered.push(t.id);
      leaves.push(...own);
      (passed ? after : before).push(JSON.parse(JSON.stringify(t)));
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
  const snapshot = previous
    ? { root: previous.root, before: [...before, ...previous.before], after: [...previous.after, ...after] }
    : { root: JSON.parse(JSON.stringify(target.root)), before, after };
  snapshot.panes = leaves.map((leaf) => leaf.id);
  target.root = grid;
  owner.tabs = owner.tabs.filter((t) => !gathered.includes(t.id));
  return { document: next, snapshot };
}

// A tree with only the panes in `keep`: a container left with one child becomes that child,
// in the container's place and size; one left with none goes. Null when nothing is left.
export function prune(node, keep) {
  if (node.type === "block") return keep.has(node.id) ? node : null;
  const children = node.children.map((c) => prune(c, keep)).filter(Boolean);
  if (!children.length) return null;
  if (children.length === 1) {
    const only = { ...children[0] };
    if (node.size) only.size = node.size;
    else delete only.size;
    return only;
  }
  return { ...node, children };
}

// A tab's root with only the panes in `keep`. The root itself stays the tab's container, even
// with one child left, so a tab nothing was taken from comes back exactly as it was.
function pruneRoot(root, keep) {
  const children = root.children.map((c) => prune(c, keep)).filter(Boolean);
  return children.length ? { ...root, children } : null;
}

// Restore tabs: the tabs a Split all gathered, back as they were, from its snapshot. The
// clicked tab gets its own root back; each gathered tab comes back, with its id and name, on the
// side of the clicked tab it was on. Panes closed since are left out (a tab left with none does
// not come back), and panes added to the grid since stay in the clicked tab, beside its own.
// The clicked tab must still hold every pane of the snapshot that is still in the space: a
// pane found anywhere else means the tabs were changed by other means, and nothing is done.
// `panes`: Herdr's ordered pane IDs for the clicked tab (qualified on another machine).
export function restoreDocument(document, space, tab, panes, snapshot) {
  const prefix = space.machine ? space.machine + "/" : "";
  const local = (id) => id.slice(prefix.length);
  const next = JSON.parse(JSON.stringify(document));
  const owner = next?.spaces?.find((s) => s.id === local(space.id));
  const target = owner?.tabs?.find((t) => t.id === local(tab));
  if (!target || !snapshot?.root || !Array.isArray(snapshot.panes)) throw new Error("Nothing to restore");

  const here = leavesOf(target.root);
  if (here.length !== panes.length || here.some((leaf, i) => prefix + leaf.id !== panes[i])) throw new Error("Panes changed");
  const inTab = new Set(here.map((leaf) => leaf.id));
  const elsewhere = new Set(owner.tabs.filter((t) => t !== target).flatMap((t) => leavesOf(t.root).map((leaf) => leaf.id)));
  if (snapshot.panes.some((id) => elsewhere.has(id))) throw new Error("Panes changed");
  const ids = new Set(owner.tabs.map((t) => t.id));
  for (const t of [...snapshot.before, ...snapshot.after]) if (ids.has(t.id)) throw new Error("Panes changed");

  // Panes added to the grid since Split all stay here, beside the tab's own, with even shares.
  const known = new Set(snapshot.panes);
  const added = here.filter((leaf) => !known.has(leaf.id)).map((leaf) => ({ ...leaf, size: { weight: 1 } }));
  const own = pruneRoot(JSON.parse(JSON.stringify(snapshot.root)), inTab);
  let root = own;
  if (added.length) {
    root = own?.type === "row"
      ? { ...own, children: [...own.children, ...added] }
      : { id: target.root.id, type: "row", children: [...(own ? [{ ...own, id: containerId(), size: { weight: 1 } }] : []), ...added] };
  }
  if (root) root.id = target.root.id;

  const back = (list) => list.flatMap((t) => {
    const r = pruneRoot(t.root, inTab);
    return r ? [{ ...t, root: r }] : [];
  });
  const restored = [...back(snapshot.before), ...(root ? [{ ...target, root }] : []), ...back(snapshot.after)];
  if (!restored.length) throw new Error("Nothing to restore");
  const at = owner.tabs.indexOf(target);
  owner.tabs = [...owner.tabs.slice(0, at), ...restored, ...owner.tabs.slice(at + 1)];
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
