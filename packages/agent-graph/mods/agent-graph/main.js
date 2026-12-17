// Agent Graph: every running agent as a card, grouped by space, with an edge from an agent to
// each terminal it started (a sub-agent, or a helper such as a dev server). A card says what the
// agent is working on (its terminal title), its status and for how long. A click goes to it.
// Opened as a dialog from the palette or Ctrl+Cmd+A (mod.json's overlay), or as a pane with
// `tab.new {mod: "agent-graph"}`: the same view either way. Everything comes from Herdr's live
// data, so it redraws on its own; a timer only ages the "3m" labels while the window shows.
import { View, div, svg, image, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, checking, closeOverlay, props, run, shared, spaces, terminals, theme, window } from "herdr";
import { SIZE, STATUSES, ago, buildGraph, counts, layoutGraph } from "./graph.js";

const LABEL = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };

export default class AgentGraph extends View {
  init(_props, cx) {
    this.overlay = props()?.overlay ?? null;
    this.width = 1100;
    if (checking()) return;
    cx.timer.every(30 * 1000, (cx) => {
      if (window()?.visible) cx.notify();
    });
  }

  // Go to an agent: its pane when it has one, else a peek at the started terminal.
  go(card) {
    if (card.pane) run("pane.focus", { terminal: card.id });
    else run("terminal.peek", { terminal: card.id });
    if (this.overlay) closeOverlay(this.overlay);
  }

  color(t, card) {
    return card.kind === "helper" ? t.dim : t[card.status] ?? t.unknown ?? t.dim;
  }

  icon(card, t) {
    if (!card.icon) return div().size(14).flex_none().rounded(4).bg(t.raised);
    return (card.tint ? svg(card.icon).text_color(t.muted) : image(card.icon)).size(14).flex_none();
  }

  card(t, card, i, hidden, kids) {
    const color = this.color(t, card);
    const helper = card.kind === "helper";
    const work = hidden ? (helper ? "Helper" : `Agent ${i + 1}`) : card.work ?? (helper ? "A program it started" : "No summary yet");
    const status = helper ? "Helper" : LABEL[card.status] ?? card.status ?? "";
    const since = helper ? "" : ago(card.since);
    const meta = [hidden ? "" : card.tab, kids ? `${kids} started` : ""].filter(Boolean).join(" · ");
    return v_flex()
      .id("card-" + card.id)
      .absolute()
      .left(card.x)
      .top(card.y)
      .w(card.w)
      .h(card.h)
      .px(10)
      .py(8)
      .gap(3)
      .rounded(8)
      .bg(t.background)
      .border_1()
      .border_color(card.status === "blocked" ? color : t.border)
      .when(helper, (el) => el.border_dashed().opacity(0.85))
      .border_l(3)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(`${card.program} · ${status}${since ? ` for ${since}` : ""}\n${hidden ? "" : card.work ?? ""}\n${card.pane ? "Click to go to it" : "Click to peek at it"}`)
      .on_click(() => this.go(card))
      .child(
        h_flex().gap(6).items_center().text_size(11).text_color(t.muted)
          .child(this.icon(card, t))
          .child(div().flex_1().min_w(0).truncate().child(card.program))
          .child(div().size(7).flex_none().rounded(4).bg(color))
          .child(div().flex_none().text_color(card.status === "blocked" ? color : t.muted).child(status + (since ? ` ${since}` : ""))),
      )
      .child(div().truncate().text_size(12.5).font_medium().text_color(card.work || hidden ? t.foreground : t.dim).child(work))
      .child(div().truncate().text_size(11).text_color(t.dim).child(meta || " "));
  }

  edge(t, e, color) {
    const bend = Math.max(18, (e.x2 - e.x1) / 2);
    const path = PathBuilder.stroke(1.5)
      .move_to(e.x1, e.y1)
      .cubic_bezier_to(e.x2, e.y2, e.x1 + bend, e.y1, e.x2 - bend, e.y2)
      .build();
    return globalThis.window.paint_path(path, color).absolute().top(0).left(0).size_full();
  }

  box(t, b, hidden, index) {
    const warn = b.shared.length > 0;
    const shared = b.shared.map((s) => `${s.agents.length} agents in ${hidden ? "one folder" : s.name}`).join(" · ");
    return div()
      .id("box-" + b.id)
      .absolute()
      .left(b.x)
      .top(b.y)
      .w(b.w)
      .h(b.h)
      .rounded(10)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex().h(SIZE.header).px(SIZE.pad).gap(8).items_center().text_size(12)
          .child(div().flex_none().font_semibold().child(hidden ? `Space ${index + 1}` : b.name))
          .when(Boolean(b.branch) && !hidden, (el) => el.child(div().flex_1().min_w(0).text_size(11).text_color(t.dim).truncate().child(b.branch))),
      )
      .when(warn, (el) =>
        el.child(
          h_flex().id("shared-" + b.id).h(SIZE.warning).mt(-6).px(SIZE.pad).items_center().text_size(11).text_color(t.blocked)
            .tooltip("These agents work in the same checkout, so they may change the same files. A worktree each keeps them apart.")
            .child(div().truncate().child("⚠ " + shared)),
        ));
  }

  summary(t, c, total) {
    return h_flex().gap(12).items_center().text_size(11.5).text_color(t.muted)
      .child(div().child(`${total} agent${total === 1 ? "" : "s"}`))
      .children(STATUSES.filter((s) => c[s]).map((s) =>
        h_flex().gap(5).items_center().child(div().size(7).rounded(4).bg(t[s])).child(`${c[s]} ${LABEL[s].toLowerCase()}`)));
  }

  render(cx) {
    const t = theme();
    const hidden = Boolean(shared("names.hidden"));
    const graph = buildGraph({ agents: agents() ?? [], terminals: terminals() ?? [], spaces: spaces() ?? [] });
    const plan = layoutGraph(graph, Math.max(SIZE.node.w + SIZE.pad * 2, this.width - 32));
    const c = counts(graph.nodes);
    const total = STATUSES.reduce((n, s) => n + c[s], 0);
    const kids = new Map();
    for (const e of graph.edges) kids.set(e.from, (kids.get(e.from) ?? 0) + 1);

    const head = h_flex().h(44).flex_none().px(16).gap(12).items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(13).child("Agent graph"))
      .child(this.summary(t, c, total))
      .child(div().flex_1())
      .child(h_flex().gap(10).items_center().text_size(11).text_color(t.dim)
        .child(h_flex().gap(5).items_center().child(div().w(16).h(2).bg(t.muted)).child("started"))
        .child(h_flex().gap(5).items_center().child(div().w(14).h(10).rounded(3).border_1().border_dashed().border_color(t.dim)).child("helper")))
      .when(Boolean(this.overlay), (el) =>
        el.child(
          h_flex().id("close").size(24).items_center().justify_center().rounded(6).cursor_pointer()
            .text_color(t.muted).hover((s) => s.bg(t.hover)).tooltip("Close (Esc)")
            .on_click(() => closeOverlay(this.overlay)).child("✕"),
        ));

    const root = v_flex()
      .id("root")
      .size_full()
      .min_h(0)
      .bg(t.canvas ?? t.background)
      .text_color(t.foreground)
      .on_size_change((size, cx) => {
        if (Math.abs((size?.width ?? 0) - this.width) < 2) return;
        this.width = size.width;
        cx.notify();
      })
      .child(head);

    if (!plan.cards.length)
      return root.child(
        v_flex().flex_1().items_center().justify_center().gap(6).text_color(t.dim)
          .child(div().text_size(13).text_color(t.muted).child("No agents running"))
          .child(div().text_size(12).child("Start an agent in a terminal and it shows up here, with what it is working on.")),
      );

    const index = new Map(plan.cards.map((card, i) => [card.id, i]));
    const canvas = div().relative().w(plan.width).h(plan.height).flex_none();
    plan.boxes.forEach((b, i) => canvas.child(this.box(t, b, hidden, i)));
    const cards = new Map(plan.cards.map((card) => [card.id, card]));
    for (const e of plan.edges) canvas.child(this.edge(t, e, this.color(t, cards.get(e.to))));
    for (const card of plan.cards) canvas.child(this.card(t, card, index.get(card.id), hidden, kids.get(card.id) ?? 0));
    return root.child(div().id("scroll").flex_1().min_h(0).overflow_scrollbar().p(16).child(canvas));
  }
}
