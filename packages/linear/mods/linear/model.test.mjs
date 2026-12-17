import test from "node:test";
import assert from "node:assert/strict";
import {
  PRIORITIES,
  ago,
  edits,
  forView,
  groupIssues,
  matches,
  matchesProject,
  panelPath,
  panelShown,
  percent,
  priorityMark,
  safeBranch,
  sortIssues,
  taskFor,
  triageOrder,
  validRequest,
} from "./model.js";
import { LinearError, gql, parseDetail, parseStates, parseSync, readResponse } from "./api.js";

const issue = (id, o = {}) => ({
  id,
  identifier: o.identifier ?? `ENG-${id}`,
  title: o.title ?? `Issue ${id}`,
  url: `https://linear.app/x/issue/ENG-${id}`,
  branchName: o.branchName ?? `me/eng-${id}`,
  priority: o.priority ?? 0,
  updatedAt: o.updatedAt ?? "2026-01-01T00:00:00Z",
  state: o.state ?? { id: "s1", name: "Todo", type: "unstarted", position: 1 },
  team: { id: "t1", key: "ENG" },
  project: o.project ?? null,
});

const layout = {
  id: "root", type: "row", children: [
    { id: "sheet", type: "row", children: [
      { id: "panel", type: "column", hidden: false, children: [
        { id: "panel-body", type: "stack", active: "linear", children: [
          { id: "files", type: "block", content: { mod: "file-explorer" } },
          { id: "linear", type: "block", content: { mod: "linear" } },
        ] },
      ] },
    ] },
  ],
};

test("panelPath finds the panel block, not the menu or launcher copies", () => {
  assert.deepEqual(panelPath(layout).map((n) => n.id), ["root", "sheet", "panel", "panel-body", "linear"]);
  const other = { id: "r", children: [{ id: "x", content: { mod: "linear", props: { menu: {} } } }] };
  assert.equal(panelPath(other), null);
  const bare = { id: "r", children: [{ id: "x", content: { mod: "linear", props: { bare: true } } }] };
  assert.deepEqual(panelPath(bare).map((n) => n.id), ["r", "x"]);
});

test("panelShown needs every node shown and every stack on it", () => {
  assert.equal(panelShown(panelPath(layout)), true);
  const other = structuredClone(layout);
  other.children[0].children[0].children[0].active = "files";
  assert.equal(panelShown(panelPath(other)), false);
  const hidden = structuredClone(layout);
  hidden.children[0].children[0].hidden = true;
  assert.equal(panelShown(panelPath(hidden)), false);
  assert.equal(panelShown(null), false);
});

test("groupIssues orders started, unstarted, triage, backlog, and merges same-named states", () => {
  const groups = groupIssues([
    issue(1, { state: { name: "Backlog", type: "backlog" } }),
    issue(2, { state: { name: "In Progress", type: "started", color: "#f2c94c" } }),
    issue(3, { state: { name: "Todo", type: "unstarted" } }),
    issue(4, { state: { name: "In Progress", type: "started" } }),
  ]);
  assert.deepEqual(groups.map((g) => g.name), ["In Progress", "Todo", "Backlog"]);
  assert.equal(groups[0].issues.length, 2);
  assert.equal(groups[0].color, "#f2c94c");
});

test("sortIssues puts urgent first and no priority last, then newest", () => {
  const sorted = sortIssues([
    issue(1, { priority: 0 }),
    issue(2, { priority: 3, updatedAt: "2026-01-01" }),
    issue(3, { priority: 1 }),
    issue(4, { priority: 3, updatedAt: "2026-02-01" }),
  ]);
  assert.deepEqual(sorted.map((i) => i.id), [3, 4, 2, 1]);
});

test("matches every word against ID, title and project", () => {
  const i = issue(7, { title: "Fix login redirect", project: { name: "Auth" } });
  assert.ok(matches(i, ""));
  assert.ok(matches(i, "eng-7"));
  assert.ok(matches(i, "login auth"));
  assert.ok(!matches(i, "login billing"));
  assert.ok(matchesProject({ name: "Billing v2" }, "bill"));
  assert.ok(!matchesProject({ name: "Billing v2" }, "auth"));
});

test("priorityMark, percent and ago", () => {
  assert.equal(priorityMark(1).color, "blocked");
  assert.equal(priorityMark(0).label, "No priority");
  assert.equal(priorityMark(undefined).label, "No priority");
  assert.equal(percent(0.456), "46%");
  assert.equal(percent(2), "100%");
  assert.equal(percent(null), "0%");
  assert.equal(ago(null), "never");
  assert.equal(ago(1000, 31_000), "just now");
  assert.equal(ago(0 + 1, 3 * 60_000 + 1), "3m ago");
});

test("safeBranch refuses what git would read as an option or reject", () => {
  assert.equal(safeBranch("me/eng-12-fix-login"), "me/eng-12-fix-login");
  for (const bad of ["", "-rf", "a b", "a..b", "a~1", "a:b", "x.lock", "x/", "a@{b", "a\\b", null])
    assert.equal(safeBranch(bad), null, String(bad));
});

test("taskFor names the issue, its link and its branch", () => {
  const t = taskFor(issue(9, { title: "Do it" }));
  assert.match(t, /ENG-9: Do it/);
  assert.match(t, /linear\.app/);
  assert.match(t, /me\/eng-9/);
});

test("validRequest takes only fresh, known requests about a known issue", () => {
  const issues = [issue("a"), issue("b")];
  const now = 100_000;
  assert.equal(validRequest(null, issues, now), null);
  assert.equal(validRequest({ op: "delete", issue: "a", time: now }, issues, now), null);
  assert.equal(validRequest({ op: "checkout", issue: "zz", time: now }, issues, now), null);
  assert.equal(validRequest({ op: "checkout", issue: "a", time: now - 11_000 }, issues, now), null);
  assert.equal(validRequest({ op: "status", issue: "a", time: now }, issues, now), null);
  assert.equal(validRequest({ op: "status", issue: "a", stateId: "s2", time: now }, issues, now).issue.id, "a");
  assert.equal(validRequest({ op: "agent", issue: "b", time: now - 500 }, issues, now).op, "agent");
});

test("readResponse sorts out auth failures, API errors and data", () => {
  assert.throws(() => readResponse(401, "{}"), (e) => e instanceof LinearError && e.kind === "auth");
  assert.throws(
    () => readResponse(200, JSON.stringify({ errors: [{ message: "x", extensions: { code: "AUTHENTICATION_ERROR" } }] })),
    (e) => e.kind === "auth",
  );
  assert.throws(() => readResponse(200, JSON.stringify({ errors: [{ message: "Bad filter" }] })), /Bad filter/);
  assert.throws(() => readResponse(500, "oops"), (e) => e.kind === "api");
  assert.deepEqual(readResponse(200, JSON.stringify({ data: { ok: 1 } })), { ok: 1 });
});

test("gql sends the key as Authorization and reports no answer as network", async () => {
  let seen;
  const fake = async (url, o) => {
    seen = { url, o };
    return { status: 200, text: async () => JSON.stringify({ data: { viewer: { id: "u" } } }) };
  };
  await gql("lin_api_abc", "query { viewer { id } }", {}, fake);
  assert.equal(seen.url, "https://api.linear.app/graphql");
  assert.equal(seen.o.headers.Authorization, "lin_api_abc");
  assert.equal(JSON.parse(seen.o.body).query, "query { viewer { id } }");
  await assert.rejects(gql("k", "q", {}, async () => { throw new Error("offline"); }), (e) => e.kind === "network");
});

test("parseSync and parseStates read Linear's shapes", () => {
  const s = parseSync({
    viewer: { id: "u1", name: "Me", assignedIssues: { nodes: [issue(1), { id: null }] } },
    projects: { nodes: [{ id: "p1", name: "Proj", progress: 0.5 }, null] },
    triage: { nodes: [issue(2), { id: "x" }, null] },
  });
  assert.equal(s.me.name, "Me");
  assert.equal(s.issues.length, 1);
  assert.equal(s.projects.length, 1);
  assert.deepEqual(s.triage.map((i) => i.identifier), [issue(2).identifier]);
  assert.deepEqual(parseSync({ viewer: { id: "u1" } }).triage, []);
  assert.throws(() => parseSync({}), /no viewer/);
  const states = parseStates({ team: { states: { nodes: [{ id: "b", position: 2 }, { id: "a", position: 1 }] } } });
  assert.deepEqual(states.map((x) => x.id), ["a", "b"]);
});

test("triageOrder puts the oldest first, then by ID", () => {
  const list = [
    { identifier: "CRE-10", createdAt: "2026-12-02" },
    { identifier: "CRE-9", createdAt: "2026-12-02" },
    { identifier: "CRE-3", createdAt: "2026-12-05" },
    { identifier: "CRE-1", createdAt: "2026-12-01" },
  ];
  assert.deepEqual(triageOrder(list).map((i) => i.identifier), ["CRE-1", "CRE-9", "CRE-10", "CRE-3"]);
});

test("edits sends only the fields that changed, and never an empty title", () => {
  const i = { title: "Fix login", description: "Steps\n" };
  assert.deepEqual(edits(i, "Fix login", "Steps\n"), {});
  assert.deepEqual(edits(i, "  Fix login  ", "Steps"), {});
  assert.deepEqual(edits(i, "Fix sign-in", "Steps\n"), { title: "Fix sign-in" });
  assert.deepEqual(edits(i, "   ", "More steps"), { description: "More steps" });
  assert.deepEqual(edits({ title: "A", description: null }, "A", ""), {});
});

test("priorities run from urgent to none", () => {
  assert.deepEqual(PRIORITIES.map((p) => p.value), [1, 2, 3, 4, 0]);
  assert.equal(PRIORITIES[0].label, "Urgent");
});

test("a refresh request needs an issue the panel has", () => {
  const now = 1_000_000;
  const list = [issue("1")];
  assert.equal(validRequest({ op: "refresh", issue: "1", time: now }, list, now).op, "refresh");
  assert.equal(validRequest({ op: "refresh", issue: "9", time: now }, list, now), null);
});

test("parseDetail flattens an issue and orders comments, states and members", () => {
  const d = parseDetail({
    issue: {
      id: "i1", identifier: "ENG-1", title: "T", description: null,
      team: {
        id: "t1", name: "Eng",
        states: { nodes: [{ id: "b", name: "Done", position: 3 }, { id: "a", name: "Todo", position: 1 }] },
        members: { nodes: [{ id: "u2", name: "Zed" }, { id: "u1", name: "Ann" }, { id: "u3", name: "Old", active: false }] },
      },
      labels: { nodes: [{ id: "l1", name: "Bug" }] },
      comments: { nodes: [{ id: "c2", createdAt: "2026-02-02" }, { id: "c1", createdAt: "2026-01-01" }] },
    },
  });
  assert.equal(d.description, "");
  assert.deepEqual(d.states.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(d.members.map((m) => m.id), ["u1", "u2"]);
  assert.deepEqual(d.comments.map((c) => c.id), ["c1", "c2"]);
  assert.deepEqual(d.labels.map((l) => l.name), ["Bug"]);
  assert.throws(() => parseDetail({ issue: null }), LinearError);
});

test("forView turns Linear's collapsible sections into a bold title", () => {
  assert.equal(forView("Text\n\n+++ Agent notes\n\nMore\n\n+++"), "Text\n\n**Agent notes**\n\nMore\n");
  assert.equal(forView(">>> ## Plan\nA\n>>>"), "**Plan**\nA");
  assert.equal(forView("> a quote\n>> nested"), "> a quote\n>> nested");
  assert.equal(forView(null), "");
});
