// Two short-lived copies of this mod, each read once from its props in init:
//   popup  { menu: { issue, states } }   an issue's right-click menu (Open issue opens dialog.js)
//   { overlay } only                    the command palette's Linear entry (Launch)
// The menu holds no API key: what needs Linear or the space (a status, a branch, an agent) is
// left in shared "linear.request" as { op, issue: id, stateId?, time } for the panel, which
// checks it (validRequest() in model.js) and does it. Opening and copying it does itself.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, layout, notify, openOverlay, run, setShared, shared, theme } from "herdr";
import { DIALOG } from "./dialog.js";
import { MOD, REQUEST, panelPath } from "./model.js";
import { CHROME, ICON } from "./ui.js";

const ROW = 30;
const ask = (op, issue, more = {}) => setShared(REQUEST, { op, issue: issue.id, ...more, time: Date.now() });

// The issue dialog (dialog.js), which loads the issue itself: its props carry the id only.
export const openIssue = (issue) =>
  openOverlay({ mod: MOD, kind: "dialog", ...DIALOG, props: { dialog: { issue: issue.id, identifier: issue.identifier } } });

function rows(m) {
  const { issue, states = [] } = m;
  const list = [
    { label: "Open issue", icon: ICON("linear"), act: () => openIssue(issue) },
    { label: "Open in Linear", icon: ICON("open"), act: (cx) => cx.open_url(issue.url) },
    { label: `Copy ${issue.identifier}`, icon: ICON("copy"), act: (cx) => cx.write_to_clipboard(issue.identifier) },
    { label: "Copy branch name", icon: ICON("copy"), act: (cx) => cx.write_to_clipboard(issue.branchName) },
    { label: "Check out branch", icon: CHROME("git-branch"), rule: true, act: () => ask("checkout", issue) },
    { label: "Start agent on issue", icon: CHROME("terminal"), act: () => ask("agent", issue) },
  ];
  states.forEach((s, i) =>
    list.push({
      label: s.name,
      dot: s.color,
      on: s.id === issue.state?.id,
      heading: i === 0 ? "Status" : null,
      act: () => s.id !== issue.state?.id && ask("status", issue, { stateId: s.id }),
    }),
  );
  return list;
}

// 34 for the title line and padding, each row, a rule's 9 and a heading's 22.
export const menuHeight = (m) =>
  rows(m).reduce((h, r) => h + ROW + (r.rule ? 9 : 0) + (r.heading ? 9 + 22 : 0), 34);

export class Menu {
  constructor(p, cx) {
    this.p = p;
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  render() {
    const t = theme();
    const { menu, overlay } = this.p;
    if (shared("names.hidden"))
      return div().id("hidden").track_focus(this.handle).p(10).text_color(t.muted)
        .on_key_down((e) => e.key === "escape" && closeOverlay(overlay))
        .child("Names hidden · Esc to close");
    const list = rows(menu);
    const choose = (r, cx) => {
      closeOverlay(overlay);
      r.act(cx);
    };
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .size_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .overflow_y_scrollbar()
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") choose(list[this.at], cx);
        else if (e.key === "escape") closeOverlay(overlay);
        else return;
        cx.notify();
      })
      .child(
        div().px(8).pt(3).pb(4).text_size(11).text_color(t.dim).truncate()
          .child(`${menu.issue.identifier} · ${menu.issue.title}`),
      )
      .children(
        list.map((r, i) =>
          v_flex()
            .flex_none()
            .when(Boolean(r.rule || r.heading), (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .when(Boolean(r.heading), (el) =>
              el.child(h_flex().h(22).px(8).items_center().text_size(11).text_color(t.dim).child(r.heading.toUpperCase())),
            )
            .child(
              h_flex()
                .id("mi-" + i)
                .h(ROW)
                .px(8)
                .gap(9)
                .rounded(7)
                .items_center()
                .text_color(t.foreground)
                .when(this.at === i, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover))
                .cursor_pointer()
                .on_click((_, cx) => choose(r, cx))
                .child(
                  r.icon
                    ? svg(r.icon).size(14).flex_none().text_color(t.muted)
                    : h_flex().size(14).flex_none().items_center().justify_center()
                        .child(div().size(9).rounded(5).bg(r.dot || t.dim)),
                )
                .child(div().flex_1().min_w(0).truncate().child(r.label))
                .when(Boolean(r.on), (el) => el.child(svg(CHROME("check")).size(13).flex_none().text_color(t.muted))),
            ),
        ),
      );
  }
}

// The command palette's Linear entry. A palette entry runs one app command, and the panel is a
// hidden child of the side panel's stack until it is opened. So the entry opens this mod
// (`mod.open`), and this copy shows the panel, as the tab bar's button does, and goes. It
// always shows, never hides: the key toggles (the tab bar's `toggle-linear`).
export class Launch {
  constructor(p) {
    closeOverlay(p.overlay);
    if (shared("powertools.features")?.linear === false)
      return void notify({ title: "Linear is off", body: "Turn it on in Power Tools Settings → Features." });
    const path = panelPath(layout(), MOD);
    if (!path) return void notify({ title: "This layout has no Linear panel" });
    path.forEach((node, i) => {
      if (node.type === "stack") run("layout.select", { stack: node.id, child: path[i + 1].id });
      if (node.hidden) run("layout.show", { id: node.id });
    });
  }

  render() {
    return div();
  }
}
