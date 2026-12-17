// Linear: your open issues, your teams' triage and your projects in the side panel, beside Files, Search, Git and
// Databases. One mod in three roles, chosen in init from props() and kept:
//   no props (or only `bare`)   the panel, a hidden child of the layout's panel stack
//   { menu }                    an issue's right-click menu, a popup (overlays.js)
//   { dialog }                  an issue in full, to read and edit, a dialog (dialog.js)
//   { overlay } only            the command palette's Linear entry (Launch, overlays.js)
// The API key lives in the macOS Keychain (secret.js) and in this copy's memory. Issues and
// projects are in memory only. localStorage keeps the shown tab and the folded state groups.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import {
  checking,
  exec,
  focused,
  knownAgents,
  layout,
  notify,
  openOverlay,
  props,
  run,
  setShared,
  shared,
  spaces,
  theme,
  window,
} from "herdr";
import { LinearError, projectIssues, setState, sync, teamStates } from "./api.js";
import {
  MOD,
  REQUEST,
  ago,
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
import { IssueDialog } from "./dialog.js";
import { Launch, Menu, menuHeight, openIssue } from "./overlays.js";
import { forgetKey, readKey, saveKey, validKey } from "./secret.js";
import { CHROME, ICON, button, empty, field, finder, icon, segmented } from "./ui.js";

const ROW = 26;
// How often to sync while the panel is on screen, and how old a sync may be when it shows.
const POLL = 60 * 1000;
const TABS = [["issues", "Issues"], ["triage", "Triage"], ["projects", "Projects"]];
const off = () => shared("powertools.features")?.linear === false;

export default class LinearPanel extends View {
  init(_props, cx) {
    const p = props();
    const Other = p?.dialog ? IssueDialog : p?.menu ? Menu : p?.overlay ? Launch : null;
    if (Other) return void (this.other = new Other(p, cx));
    this.bare = p?.bare === true;
    const tab = localStorage.getItem("tab");
    this.tab = TABS.some(([value]) => value === tab) ? tab : "issues";
    this.folded = new Set(JSON.parse(localStorage.getItem("folded") || "[]"));
    this.opened = new Set(); // projects whose issues are listed under them
    this.projectIssues = new Map(); // project id → issues, or "loading"
    this.states = new Map(); // team id → workflow states
    this.filter = InputState.new({ placeholder: "Filter by title or ID" });
    this.filter.on("change", (_, cx) => cx.notify());
    this.keyField = InputState.new({ placeholder: "lin_api_…" });
    this.keyField.set_masked(true);
    this.keyField.on("submit", (_, cx) => this.connect(cx));
    this.key = null;
    // "reading" the Keychain, "none" saved, "rejected" by Linear, "ok".
    this.auth = checking() ? "none" : "reading";
    this.data = null;
    this.error = null;
    this.busy = false;
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        this.key = await readKey();
        this.auth = this.key ? "ok" : "none";
      } catch (e) {
        this.auth = "none";
        this.error = e.message;
      }
      cx.notify();
      if (this.key) this.refresh(cx);
    });
    cx.timer.every(POLL, (cx) => {
      if (this.key && !off() && window()?.visible && panelShown(panelPath(layout()))) this.refresh(cx);
    });
  }

  async close(cx) {
    await this.other?.close?.(cx);
  }

  allIssues() {
    const more = [...this.projectIssues.values()].filter(Array.isArray).flat();
    return [...(this.data?.issues ?? []), ...(this.data?.triage ?? []), ...more];
  }

  refresh(cx) {
    if (this.busy || !this.key) return;
    this.busy = true;
    // Staleness counts from the last try, so a failing sync waits for the next tick or a click
    // rather than starting again on every draw.
    this.triedAt = Date.now();
    const key = this.key;
    cx.spawn(async (cx) => {
      try {
        this.data = await sync(key);
        this.syncedAt = Date.now();
        this.error = null;
        // Opened projects show their issues as they are now.
        for (const id of this.opened) this.loadProject(id, cx);
      } catch (e) {
        this.fail(e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  fail(e) {
    if (e instanceof LinearError && e.kind === "auth") {
      this.auth = "rejected";
      this.key = null;
      this.data = null;
    }
    this.error = e.message;
  }

  loadProject(id, cx) {
    const key = this.key;
    if (!key) return;
    if (!this.projectIssues.has(id)) this.projectIssues.set(id, "loading");
    cx.spawn(async (cx) => {
      try {
        this.projectIssues.set(id, sortIssues(await projectIssues(key, id)));
      } catch (e) {
        this.projectIssues.delete(id);
        this.opened.delete(id);
        this.fail(e);
      }
      cx.notify();
    });
  }

  // The key typed in the field: tried against Linear first, saved to the Keychain only when
  // Linear takes it, then read back to be sure it is there.
  connect(cx) {
    const key = this.keyField.value().trim();
    if (this.busy) return;
    if (!validKey(key)) {
      this.error = "That doesn't look like a Linear personal API key (lin_api_…)";
      return cx.notify();
    }
    this.busy = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const data = await sync(key);
        await saveKey(key);
        if ((await readKey()) !== key) throw new Error("The Keychain did not keep the key");
        this.key = key;
        this.auth = "ok";
        this.data = data;
        this.syncedAt = this.triedAt = Date.now();
        this.keyField.set_value("");
      } catch (e) {
        this.error = e instanceof LinearError && e.kind === "auth" ? "Linear refused that key" : e.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  disconnect(cx) {
    cx.spawn(async (cx) => {
      try {
        await forgetKey();
        this.key = null;
        this.data = null;
        this.auth = "none";
        this.account = false;
        this.projectIssues.clear();
        this.opened.clear();
      } catch (e) {
        this.error = e.message;
      }
      cx.notify();
    });
  }

  // An issue's menu, with its team's states for the Status list (asked once a team).
  menu(issue, cx) {
    if (shared("names.hidden") || !this.key) return;
    const key = this.key;
    cx.spawn(async (cx) => {
      let states = this.states.get(issue.team?.id);
      if (!states && issue.team?.id) {
        try {
          states = await teamStates(key, issue.team.id);
          this.states.set(issue.team.id, states);
        } catch (e) {
          this.fail(e);
          cx.notify();
        }
      }
      const slim = {
        id: issue.id,
        identifier: issue.identifier,
        title: issue.title,
        url: issue.url,
        branchName: issue.branchName,
        state: { id: issue.state?.id },
      };
      const menu = { issue: slim, states: (states ?? []).map(({ id, name, color }) => ({ id, name, color })) };
      openOverlay({ mod: MOD, kind: "popup", width: 260, height: Math.min(menuHeight(menu), 520), props: { menu } });
    });
  }

  // What the menu asked for (shared "linear.request"), once it is checked.
  act(req, cx) {
    const { op, issue } = req;
    if (op === "status") return this.setStatus(issue, req.stateId, cx);
    if (op === "refresh") return this.refresh(cx);
    const space = spaces().find((s) => s.id === focused()?.space);
    if (!space) return notify({ title: "Select a space first", level: "warning" });
    const folder = focused()?.cwd || space.folder;
    if (op === "checkout") return this.checkout(issue, space, folder, cx);
    if (op === "agent") return this.startAgent(issue, space, folder, cx);
  }

  setStatus(issue, stateId, cx) {
    const key = this.key;
    if (!key) return;
    cx.spawn(async (cx) => {
      try {
        const updated = await setState(key, issue.id, stateId);
        for (const i of this.allIssues()) if (i.id === issue.id && updated?.state) i.state = updated.state;
        notify({ title: `${issue.identifier} → ${updated?.state?.name ?? "updated"}`, level: "success", timeout: 3000 });
      } catch (e) {
        this.fail(e);
        notify({ title: `Could not change ${issue.identifier}`, body: e.message, level: "error" });
      }
      cx.notify();
      this.refresh(cx);
    });
  }

  checkout(issue, space, folder, cx) {
    const branch = safeBranch(issue.branchName);
    if (!branch) return notify({ title: "Linear gave no usable branch name", level: "warning" });
    const opts = { cwd: folder, on: space.machine ?? undefined, timeout: 30000 };
    cx.spawn(async () => {
      try {
        const repo = await exec("git", ["rev-parse", "--is-inside-work-tree"], opts);
        if (repo.code !== 0) return notify({ title: "Not a git repository", body: folder, level: "warning" });
        let r = await exec("git", ["switch", branch], opts);
        const made = r.code !== 0;
        if (made) r = await exec("git", ["switch", "-c", branch], opts);
        if (r.code !== 0)
          return notify({ title: `Could not check out ${branch}`, body: (r.stderr || r.stdout).trim().split("\n")[0], level: "error" });
        notify({ title: `${made ? "Created" : "Switched to"} ${branch}`, level: "success", timeout: 3000 });
      } catch (e) {
        notify({ title: `Could not check out ${branch}`, body: e.message, level: "error" });
      }
    });
  }

  startAgent(issue, space, folder, cx) {
    cx.spawn(async () => {
      try {
        const agent = (await knownAgents({ on: space.machine ?? null })).find((a) => a.installed && a.run?.length);
        if (!agent) return notify({ title: "No agent is installed", level: "warning" });
        run("tab.new", { space: space.id, folder, name: issue.identifier, argv: agent.run, task: taskFor(issue) });
      } catch (e) {
        notify({ title: "Could not start an agent", body: e.message, level: "error" });
      }
    });
  }

  // The panel's top row, as the Files, Search, Git and Databases panels': 32 px in the sheet,
  // 42 px with a line under it in a frame of its own.
  head(t, bare, tools = []) {
    return h_flex()
      .id("linear-head")
      .h(bare ? 32 : 42)
      .flex_none()
      .pl(14)
      .pr(8)
      .gap(2)
      .items_center()
      .when(!bare, (el) => el.border_b(1).border_color(t.border))
      .child((bare ? div().font_medium() : div().font_semibold()).child("Linear"))
      .child(div().flex_1())
      .children(tools);
  }

  connectForm(t) {
    const rejected = this.auth === "rejected";
    return v_flex()
      .px(14)
      .py(10)
      .gap(8)
      .child(
        empty(rejected ? "Linear refused the saved key" : "Connect your Linear account", [
          "Make a personal API key in Linear: Settings → Security & access → Personal API keys.",
          "It is kept in the macOS Keychain, never in a file.",
        ], { start: true, icon: ICON("key") }),
      )
      .child(h_flex().gap(6).px(14).child(div().flex_1().min_w(0).child(field(this.keyField))).child(
        button("connect", this.busy ? "Checking…" : "Connect", (cx) => this.connect(cx), { kind: "primary", still: this.busy }),
      ));
  }

  issueRow(t, issue, o = {}) {
    const p = priorityMark(issue.priority);
    return h_flex()
      .id("issue-" + (o.prefix ?? "") + issue.id)
      .h(ROW)
      .flex_none()
      .pl(o.indent ?? 12)
      .pr(6)
      .gap(8)
      .items_center()
      .rounded(6)
      .mx(4)
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .tooltip(`${issue.identifier} · ${issue.title}\n${p.label} · ${issue.state?.name ?? ""}`)
      .on_click(() => openIssue(issue))
      .on_mouse_down("right", (_, cx) => this.menu(issue, cx))
      .child(div().w(22).flex_none().text_size(9.5).text_color(t[p.color] ?? t.dim).child(p.text))
      .child(div().w(64).flex_none().text_size(11.5).text_color(t.dim).truncate().child(issue.identifier))
      .child(div().flex_1().min_w(0).truncate().child(issue.title))
      .when(Boolean(o.note), (el) => el.child(div().max_w(90).flex_none().text_size(11).text_color(t.dim).truncate().child(o.note)))
      .child(icon("more-" + (o.prefix ?? "") + issue.id, ICON("more"), "Actions", (cx) => this.menu(issue, cx), { size: 20, glyph: 13 }));
  }

  issues(t, list) {
    const q = this.filter.value();
    const shown = this.data.issues.filter((i) => matches(i, q));
    if (!this.data.issues.length)
      return list.child(empty("Nothing assigned to you", "Your open Linear issues show up here.", { start: true }));
    if (!shown.length) return list.child(div().px(14).py(8).text_size(12).text_color(t.dim).child("No issues match"));
    for (const g of groupIssues(shown)) {
      const folded = this.folded.has(g.key) && !q;
      list.child(
        h_flex()
          .id("group-" + g.key)
          .h(26)
          .flex_none()
          .px(8)
          .gap(6)
          .items_center()
          .cursor_pointer()
          .text_size(11)
          .text_color(t.dim)
          .on_click((_, cx) => {
            if (this.folded.has(g.key)) this.folded.delete(g.key);
            else this.folded.add(g.key);
            localStorage.setItem("folded", JSON.stringify([...this.folded]));
            cx.notify();
          })
          .child(svg(CHROME(folded ? "chevron-right" : "chevron-down")).size(12).flex_none())
          .child(div().size(8).flex_none().rounded(4).bg(g.color || t.dim))
          .child(div().child(g.name.toUpperCase()))
          .child(div().child(String(g.issues.length))),
      );
      if (!folded) list.children(g.issues.map((i) => this.issueRow(t, i, { note: i.project?.name })));
    }
    return list;
  }

  // The issues waiting in triage in your teams, whoever they are assigned to: oldest first, as
  // a queue, with who reported each one.
  triage(t, list) {
    const q = this.filter.value();
    const all = this.data.triage ?? [];
    const shown = triageOrder(all.filter((i) => matches(i, q)));
    if (!all.length)
      return list.child(empty("Triage is clear", "Issues waiting in triage in your teams show up here.", { start: true }));
    if (!shown.length) return list.child(div().px(14).py(8).text_size(12).text_color(t.dim).child("No issues match"));
    return list.children(shown.map((i) => this.issueRow(t, i, { prefix: "triage-", note: i.creator?.name ?? i.team?.key })));
  }

  projects(t, list) {
    const q = this.filter.value();
    const shown = this.data.projects.filter((p) => matchesProject(p, q));
    if (!this.data.projects.length)
      return list.child(empty("No open projects", "Projects you are a member of show up here.", { start: true }));
    if (!shown.length) return list.child(div().px(14).py(8).text_size(12).text_color(t.dim).child("No projects match"));
    for (const p of shown) {
      const open = this.opened.has(p.id);
      list.child(
        v_flex()
          .flex_none()
          .mx(4)
          .child(
            h_flex()
              .id("project-" + p.id)
              .h(30)
              .px(6)
              .gap(6)
              .items_center()
              .rounded(6)
              .hover((s) => s.bg(t.hover))
              .child(
                icon("fold-" + p.id, CHROME(open ? "chevron-down" : "chevron-right"), open ? "Hide issues" : "Show open issues", (cx) => {
                  if (open) this.opened.delete(p.id);
                  else {
                    this.opened.add(p.id);
                    this.loadProject(p.id, cx);
                  }
                }, { size: 20, glyph: 12 }),
              )
              .child(div().size(8).flex_none().rounded(4).bg(p.status?.color || t.dim))
              .child(
                div().id("name-" + p.id).flex_1().min_w(0).truncate().cursor_pointer()
                  .tooltip(`${p.name}\n${p.status?.name ?? ""}${p.targetDate ? " · due " + p.targetDate : ""}`)
                  .on_click((_, cx) => cx.open_url(p.url))
                  .child(p.name),
              )
              .when(Boolean(p.targetDate), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(p.targetDate)))
              .child(div().w(34).flex_none().text_size(11).text_color(t.muted).child(percent(p.progress))),
          )
          .child(
            div().mx(32).mb(4).h(3).rounded(2).bg(t.raised)
              .child(div().h(3).rounded(2).bg(p.status?.color || t.accent).w(Math.round(Math.max(0, Math.min(1, p.progress || 0)) * 100) + "%")),
          ),
      );
      if (!open) continue;
      const issues = this.projectIssues.get(p.id);
      if (issues === "loading" || !issues) list.child(div().pl(40).h(ROW).text_size(11.5).text_color(t.dim).child("Loading…"));
      else if (!issues.length) list.child(div().pl(40).h(ROW).text_size(11.5).text_color(t.dim).child("No open issues"));
      else list.children(issues.map((i) => this.issueRow(t, i, { indent: 30, prefix: p.id + "-", note: i.assignee?.name ?? "Unassigned" })));
    }
    return list;
  }

  render(cx) {
    if (this.other) return this.other.render(cx);
    const t = theme();
    const bare = this.bare || Boolean(panelPath(layout())?.some((node) => node.id === "sheet"));
    const root = v_flex().id("linear").size_full().min_h(0).overflow_hidden();
    root.text_size(12.5).text_color(t.foreground);
    if (!bare) root.rounded(10).bg(t.background).border_1().border_color(t.border);
    if (off())
      return root.child(this.head(t, bare)).child(
        empty("Linear is off", "Turn it on in Power Tools Settings → Features.", { start: true }),
      );

    // What the menu asked for: taken after sleep(0), never inside the draw.
    const req = shared(REQUEST);
    if (req && req.time !== this.asked && !checking()) {
      this.asked = req.time;
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        if (shared(REQUEST)?.time !== req.time) return;
        setShared(REQUEST, null);
        const ok = validRequest(req, this.allIssues());
        if (ok) this.act(ok, cx);
        cx.notify();
      });
    }
    // Shown again after a while: sync now rather than at the next tick.
    if (this.key && !this.busy && !checking() && Date.now() - (this.triedAt ?? 0) > POLL && panelShown(panelPath(layout()))) {
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        this.refresh(cx);
      });
    }

    const tools = this.key
      ? [
          this.busy
            ? h_flex().size(24).flex_none().items_center().justify_center().text_color(t.muted)
                .child(svg(CHROME("spinner")).size(14).spin(900))
            : icon("refresh", ICON("refresh"), "Sync with Linear", (cx) => this.refresh(cx)),
          icon("account", ICON("key"), "Account", () => (this.account = !this.account), { on: this.account }),
        ]
      : [];
    root.child(this.head(t, bare, tools));

    if (this.auth === "reading") return root.child(div().px(14).py(8).text_size(12).text_color(t.dim).child("Reading the Keychain…"));
    const error = this.error && div().px(14).py(5).text_size(11.5).text_color(t.blocked).child(this.error);
    if (!this.key) return root.child(this.connectForm(t)).when(Boolean(error), (el) => el.child(error));

    if (this.account)
      root.child(
        h_flex().px(14).py(6).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
            .child(shared("names.hidden") ? "Signed in" : `Signed in as ${this.data?.me?.name ?? "…"}`))
          .child(button("disconnect", "Disconnect", (cx) => this.disconnect(cx), { kind: "danger", tip: "Remove the key from the Keychain" })),
      );

    if (!this.data)
      return root
        .when(Boolean(error), (el) => el.child(error))
        .child(div().px(14).py(8).text_size(12).text_color(t.dim).child(this.busy ? "Syncing with Linear…" : "Not synced yet"));

    if (shared("names.hidden"))
      return root.child(
        empty("Names hidden", `${this.data.issues.length} open issues · ${this.data.triage?.length ?? 0} in triage · ${this.data.projects.length} projects`, { start: true }),
      );

    root.child(
      h_flex().px(10).pt(4).pb(6).gap(6).items_center().flex_none()
        .child(segmented("tab", TABS, this.tab, (value) => {
          this.tab = value;
          localStorage.setItem("tab", value);
        }))
        .child(finder("filter", this.filter)),
    );
    const list = v_flex().id("list").flex_1().min_h(0).pb(6).overflow_y_scrollbar();
    const draw = { projects: this.projects, triage: this.triage }[this.tab] ?? this.issues;
    root.child(draw.call(this, t, list));
    return root.child(
      h_flex().h(24).flex_none().px(14).gap(6).items_center().border_t(1).border_color(t.border).text_size(11)
        .child(div().flex_1().min_w(0).truncate().text_color(this.error ? t.blocked : t.dim)
          .child(this.error ? `${this.error} · last synced ${ago(this.syncedAt)}` : `Synced ${ago(this.syncedAt)}`)),
    );
  }
}
