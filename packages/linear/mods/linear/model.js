// What the Linear panel works out without Herdr: the layout path to its block, how issues
// group and sort, the filter, the priority mark, and the checks on what an overlay asks for.
// No host calls here, so node's tests can load it (model.test.mjs).

export const MOD = "linear";

// The panel's block from the layout's root down: the block showing this mod with no props,
// empty props or only the optional bare flag. The menu and the launcher have other props.
export function panelPath(node, mod = MOD) {
  if (node?.content?.mod === mod && Object.keys(node.content.props ?? {}).every((key) => key === "bare"))
    return [node];
  for (const child of node?.children ?? []) {
    const path = panelPath(child, mod);
    if (path) return [node, ...path];
  }
  return null;
}

// Whether the panel is on screen: nothing on the way is hidden and every stack shows the
// child that leads to it. A copy stays alive while hidden, and polls only while this holds.
export function panelShown(path) {
  if (!path) return false;
  return path.every((node, i) => {
    if (node.hidden) return false;
    const next = path[i + 1];
    return !(next && node.type === "stack" && node.active != null && node.active !== next.id);
  });
}

// Linear's state types, in the order the groups are drawn: what is being worked on first.
export const STATE_ORDER = ["started", "unstarted", "triage", "backlog"];
// Priority: 0 none, 1 urgent, 2 high, 3 medium, 4 low. None sorts last.
const rank = (p) => (p >= 1 && p <= 4 ? p : 5);

export function sortIssues(issues) {
  return [...issues].sort(
    (a, b) =>
      rank(a.priority) - rank(b.priority) ||
      String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) ||
      String(a.identifier).localeCompare(String(b.identifier), undefined, { numeric: true }),
  );
}

// Issues under their state: [{ key, name, type, color, issues }], ordered by STATE_ORDER, then
// by the state's position in its team, then by name. Two teams' "In Progress" are one group.
export function groupIssues(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const s = issue.state ?? {};
    const key = `${s.type ?? "other"}:${s.name ?? "?"}`;
    if (!groups.has(key))
      groups.set(key, { key, name: s.name ?? "No state", type: s.type ?? "other", color: s.color, position: s.position ?? 0, issues: [] });
    groups.get(key).issues.push(issue);
  }
  const order = (type) => {
    const i = STATE_ORDER.indexOf(type);
    return i < 0 ? STATE_ORDER.length : i;
  };
  return [...groups.values()]
    .sort((a, b) => order(a.type) - order(b.type) || a.position - b.position || a.name.localeCompare(b.name))
    .map((g) => ({ ...g, issues: sortIssues(g.issues) }));
}

// The triage queue: oldest first, as Linear's triage view orders it, then by ID.
export function triageOrder(issues) {
  return [...issues].sort(
    (a, b) =>
      String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")) ||
      String(a.identifier).localeCompare(String(b.identifier), undefined, { numeric: true }),
  );
}

// The filter field: every word must be in the ID, the title or the project's name.
export function matches(issue, query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [issue.identifier, issue.title, issue.project?.name].filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}

export function matchesProject(project, query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((w) => String(project.name ?? "").toLowerCase().includes(w));
}

// A priority as a short mark and the theme color it takes ("blocked" for urgent).
export function priorityMark(p) {
  switch (p) {
    case 1: return { text: "!!", color: "blocked", label: "Urgent" };
    case 2: return { text: "▮▮▮", color: "foreground", label: "High" };
    case 3: return { text: "▮▮▯", color: "muted", label: "Medium" };
    case 4: return { text: "▮▯▯", color: "dim", label: "Low" };
    default: return { text: "···", color: "dim", label: "No priority" };
  }
}

// "3m ago" for the last sync.
export function ago(then, now = Date.now()) {
  if (!then) return "never";
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// A project's progress (0 to 1) as a whole percent.
export const percent = (progress) => `${Math.round(Math.max(0, Math.min(1, Number(progress) || 0)) * 100)}%`;

// The first message an agent gets for an issue.
export function taskFor(issue) {
  return `Work on Linear issue ${issue.identifier}: ${issue.title}\n\n${issue.url}\n\nSuggested branch: ${issue.branchName}`;
}

// A branch name Linear gave, checked before it reaches git: no option, no space, no `..`.
export function safeBranch(name) {
  const b = String(name ?? "").trim();
  if (!b || b.startsWith("-") || /\s|\.\.|[~^:?*[\\]|@\{/.test(b) || b.endsWith(".lock") || b.endsWith("/")) return null;
  return b;
}

// The priorities the issue dialog offers, in Linear's order of urgency, none last.
export const PRIORITIES = [1, 2, 3, 4, 0].map((value) => ({ value, ...priorityMark(value) }));

// What the dialog's title and description fields change, as an IssueUpdateInput: only the
// fields that differ from the issue as loaded. An empty title is never sent (Linear needs one).
export function edits(issue, title, description) {
  const input = {};
  const t = String(title ?? "").trim();
  if (t && t !== issue.title) input.title = t;
  const d = String(description ?? "");
  if (d.trim() !== String(issue.description ?? "").trim()) input.description = d;
  return input;
}

// Markdown as the dialog previews it: Linear's collapsible sections (`+++ Title` or
// `>>> Title`, closed by the marker alone on a line) become a bold title, with the closing
// marker dropped. Only the preview changes; the text that is edited and saved stays as is.
export function forView(markdown) {
  return String(markdown ?? "")
    .split("\n")
    .flatMap((line) => {
      const m = /^(\+\+\+|>>>)\s*(.*)$/.exec(line.trim());
      if (!m) return [line];
      return m[2] ? [`**${m[2].replace(/^#+\s*/, "")}**`] : [];
    })
    .join("\n");
}

// What the issue menu (another copy, with its own props) can ask the panel to do. It leaves
// { op, issue, stateId?, time } in shared "linear.request"; the panel takes it only when it is
// fresh, of a known op and about an issue the panel has.
// `refresh`: the issue dialog changed the issue in Linear, so the panel syncs.
export const OPS = ["status", "checkout", "agent", "refresh"];
export const REQUEST = "linear.request";
export function validRequest(req, issues, now = Date.now()) {
  if (!req || typeof req !== "object" || !OPS.includes(req.op)) return null;
  if (typeof req.time !== "number" || now - req.time > 10000 || now < req.time - 1000) return null;
  const issue = issues.find((i) => i.id === req.issue);
  if (!issue) return null;
  if (req.op === "status" && (typeof req.stateId !== "string" || !req.stateId)) return null;
  return { ...req, issue };
}
