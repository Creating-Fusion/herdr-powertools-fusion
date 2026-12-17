// An issue in a dialog: { dialog: { issue, identifier } }, opened by a click on an issue row
// or the menu's Open issue. It shows the issue in full (description as Markdown, labels,
// comments) and edits it: the title and the description (Save), the status, priority and
// assignee (at once, from their pickers), and a new comment.
//
// It asks Linear itself, with the key read from the Keychain into this copy's memory, so the
// issue's text never goes through shared state (shared.json is written to disk). What it
// leaves in shared "linear.request" is { op: "refresh", issue: id, time }: the panel syncs.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Textarea, TextareaState, TextView } from "gpui-base";
import { checking, closeOverlay, setShared, shared, theme } from "herdr";
import { LinearError, addComment, issueDetail, updateIssue } from "./api.js";
import { PRIORITIES, REQUEST, ago, edits, forView, priorityMark } from "./model.js";
import { readKey } from "./secret.js";
import { CHROME, ICON, button, empty, heading, icon } from "./ui.js";

export const DIALOG = { width: 760, height: 680 };

export class IssueDialog {
  constructor(p, cx) {
    this.p = p;
    this.id = p.dialog?.issue;
    this.identifier = p.dialog?.identifier ?? "Issue";
    this.issue = null;
    this.error = null;
    this.saving = null; // what is being saved, for the footer
    this.picker = null; // "status" | "priority" | "assignee" while its list is open
    this.editing = false; // the description's editor is shown
    this.title = InputState.new({ placeholder: "Issue title" });
    this.title.on("change", (_, cx) => cx.notify());
    this.title.on("submit", (_, cx) => this.save(cx));
    this.description = TextareaState.new({ placeholder: "Add a description… (Markdown)" });
    this.description.set_auto_grow(8, 24);
    this.description.on("change", (_, cx) => cx.notify());
    this.description.on("submit", (e, cx) => e.secondary && this.save(cx));
    this.comment = TextareaState.new({ placeholder: "Leave a comment… (Markdown, Cmd+Enter to send)" });
    this.comment.set_auto_grow(2, 10);
    this.comment.on("change", (_, cx) => cx.notify());
    this.comment.on("submit", (e, cx) => e.secondary && this.send(cx));
    if (checking() || !this.id) return;
    cx.spawn(async (cx) => {
      try {
        this.key = await readKey();
        if (!this.key) throw new Error("Connect Linear in the Linear panel first");
        this.load(await issueDetail(this.key, this.id));
      } catch (e) {
        this.fail(e);
      }
      cx.notify();
    });
  }

  async close() {
    this.key = null;
    for (const s of [this.title, this.description, this.comment]) s.release();
  }

  // The issue as Linear answered it: the fields show it, unless they hold unsaved edits.
  load(issue, { keepEdits = false } = {}) {
    const dirty = keepEdits && this.issue ? edits(this.issue, this.title.value(), this.description.value()) : {};
    this.issue = issue;
    if (!("title" in dirty)) this.title.set_value(issue.title);
    if (!("description" in dirty)) this.description.set_value(issue.description);
  }

  fail(e) {
    this.error = e instanceof LinearError && e.kind === "auth" ? "Linear refused the saved key" : e.message;
  }

  // Tells the panel the issue changed in Linear, so its list follows.
  changed() {
    setShared(REQUEST, { op: "refresh", issue: this.id, time: Date.now() });
  }

  dirty() {
    return this.issue ? edits(this.issue, this.title.value(), this.description.value()) : {};
  }

  // One change to Linear; `what` names it in the footer while it runs.
  apply(what, input, cx, after) {
    if (!this.key || this.saving) return;
    this.saving = what;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        this.load(await updateIssue(this.key, this.id, input), { keepEdits: what !== "changes" });
        this.changed();
        after?.();
      } catch (e) {
        this.fail(e);
      }
      this.saving = null;
      cx.notify();
    });
  }

  save(cx) {
    const input = this.dirty();
    if (!Object.keys(input).length) return;
    this.apply("changes", input, cx, () => (this.editing = false));
  }

  send(cx) {
    const body = this.comment.value().trim();
    if (!body || !this.key || this.saving) return;
    this.saving = "comment";
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const c = await addComment(this.key, this.id, body);
        this.issue.comments = [...this.issue.comments, c];
        this.comment.set_value("");
        this.changed();
      } catch (e) {
        this.fail(e);
      }
      this.saving = null;
      cx.notify();
    });
  }

  head(t) {
    const i = this.issue;
    const tools = [
      icon("dlg-copy", ICON("copy"), `Copy ${this.identifier}`, (cx) => cx.write_to_clipboard(this.identifier)),
    ];
    if (i?.url) tools.push(icon("dlg-open", ICON("open"), "Open in Linear", (cx) => cx.open_url(i.url)));
    tools.push(icon("dlg-close", CHROME("x"), "Close (Esc)", () => closeOverlay(this.p.overlay)));
    return h_flex().h(44).flex_none().px(16).gap(8).items_center().border_b(1).border_color(t.border)
      .child(svg(ICON("linear")).size(15).flex_none().text_color(t.muted))
      .child(div().font_medium().child(this.identifier))
      .when(Boolean(i?.team?.name), (el) => el.child(div().text_color(t.dim).truncate().child(`· ${i.team.name}`)))
      .when(Boolean(i?.project?.name), (el) => el.child(div().min_w(0).text_color(t.dim).truncate().child(`· ${i.project.name}`)))
      .child(div().flex_1())
      .children(tools);
  }

  // A field's chip: its value, and a click opens or closes its list under the row.
  chip(t, id, label, value, o = {}) {
    const open = this.picker === id;
    return v_flex().gap(3).flex_none()
      .child(div().text_size(10.5).text_color(t.dim).child(label.toUpperCase()))
      .child(
        h_flex().id("chip-" + id).h(26).px(8).gap(6).items_center().rounded(6).border_1()
          .border_color(open ? t.input : t.border).when(open, (el) => el.bg(t.selected))
          .when(!o.still, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_, cx) => {
            this.picker = open ? null : id;
            cx.notify();
          }))
          .when(Boolean(o.dot), (el) => el.child(div().size(8).flex_none().rounded(4).bg(o.dot)))
          .when(Boolean(o.mark), (el) => el.child(div().text_size(9.5).text_color(o.markColor).child(o.mark)))
          .child(div().max_w(180).truncate().child(value))
          .when(!o.still, (el) => el.child(svg(CHROME(open ? "chevron-down" : "chevron-right")).size(11).flex_none().text_color(t.dim))),
      );
  }

  // The open picker's choices, applied as soon as one is clicked.
  choices(t) {
    const i = this.issue;
    let list = [];
    if (this.picker === "status")
      list = i.states.map((s) => ({ key: s.id, label: s.name, dot: s.color, on: s.id === i.state?.id, input: { stateId: s.id } }));
    else if (this.picker === "priority")
      list = PRIORITIES.map((p) => ({ key: String(p.value), label: p.label, mark: p.text, markColor: t[p.color] ?? t.dim, on: p.value === (i.priority ?? 0), input: { priority: p.value } }));
    else if (this.picker === "assignee")
      list = [{ key: "none", label: "Unassigned", on: !i.assignee, input: { assigneeId: null } }].concat(
        i.members.map((m) => ({ key: m.id, label: m.name, on: m.id === i.assignee?.id, input: { assigneeId: m.id } })),
      );
    else return null;
    return v_flex().id("choices").max_h(220).overflow_y_scrollbar().p(4).gap(1).rounded(8).border_1().border_color(t.border).bg(t.popover)
      .children(list.map((c) =>
        h_flex().id("pick-" + c.key).h(28).px(8).gap(8).items_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover)).when(c.on, (el) => el.bg(t.selected))
          .on_click((_, cx) => {
            this.picker = null;
            if (!c.on) this.apply(this.pickerLabel(c), c.input, cx);
            cx.notify();
          })
          .child(
            c.mark
              ? div().w(24).flex_none().text_size(9.5).text_color(c.markColor).child(c.mark)
              : h_flex().w(24).flex_none().items_center().child(div().size(8).rounded(4).bg(c.dot || t.dim)),
          )
          .child(div().flex_1().min_w(0).truncate().child(c.label))
          .when(c.on, (el) => el.child(svg(CHROME("check")).size(13).flex_none().text_color(t.muted))),
      ));
  }

  pickerLabel(c) {
    return "stateId" in c.input ? "status" : "priority" in c.input ? "priority" : "assignee";
  }

  description_(t) {
    const i = this.issue;
    const head = h_flex().items_center().gap(6)
      .child(heading("Description"))
      .child(div().flex_1())
      .child(this.editing
        ? button("desc-done", "Preview", (cx) => (this.editing = false))
        : button("desc-edit", "Edit", () => {
            this.editing = true;
            this.description.focus();
          }, { icon: CHROME("square-pen") }));
    const text = this.description.value();
    let body;
    if (this.editing)
      body = Textarea.new(this.description).w_full().px(10).py(8).rounded(6).border_1().border_color(t.input)
        .bg(t.background).text_size(12.5).text_color(t.foreground);
    else if (text.trim())
      body = div().id("desc-view").px(8).py(4).rounded(6).cursor_text()
        .child(TextView.markdown("desc-md", forView(text)).raw_html(false).selectable(true));
    else
      body = div().id("desc-empty").px(8).py(6).rounded(6).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_, cx) => {
          this.editing = true;
          this.description.focus();
          cx.notify();
        })
        .child("No description. Click to add one.");
    return v_flex().gap(4).child(head).child(body).when(text !== i.description && !this.editing, (el) =>
      el.child(div().px(8).text_size(11).text_color(t.dim).child("Edited, not saved yet")),
    );
  }

  comments(t) {
    const list = this.issue.comments;
    return v_flex().gap(8)
      .child(heading(`Comments ${list.length || ""}`.trim()))
      .children(list.map((c) =>
        v_flex().id("c-" + c.id).gap(3).px(10).py(8).rounded(8).bg(t.raised)
          .child(h_flex().gap(8).items_center().text_size(11.5)
            .child(div().font_medium().text_color(t.foreground).child(c.user?.name ?? "Linear"))
            .child(div().text_color(t.dim).child(ago(Date.parse(c.createdAt))))
            .child(div().flex_1())
            .child(icon("cc-" + c.id, ICON("copy"), "Copy comment", (cx) => cx.write_to_clipboard(c.body ?? ""), { size: 20, glyph: 12 })))
          .child(TextView.markdown("cm-" + c.id, forView(c.body)).raw_html(false).selectable(true)),
      ))
      .child(
        v_flex().gap(6)
          .child(Textarea.new(this.comment).w_full().px(10).py(8).rounded(6).border_1().border_color(t.input)
            .bg(t.background).text_size(12.5).text_color(t.foreground))
          .child(h_flex().child(div().flex_1()).child(
            button("send", this.saving === "comment" ? "Sending…" : "Comment", (cx) => this.send(cx), {
              kind: "primary",
              off: !this.comment.value().trim(),
              still: Boolean(this.saving),
            }),
          )),
      );
  }

  body(t) {
    const i = this.issue;
    const p = priorityMark(i.priority);
    const picker = this.choices(t);
    return v_flex().id("dlg-body").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14).gap(14)
      .child(
        Input.new(this.title).w_full().h(36).px(8).rounded(6).border_1().border_color(t.border)
          .bg(t.background).text_size(17).font_semibold().text_color(t.foreground),
      )
      .child(
        h_flex().gap(14).flex_wrap().items_end()
          .child(this.chip(t, "status", "Status", i.state?.name ?? "No state", { dot: i.state?.color || t.dim }))
          .child(this.chip(t, "priority", "Priority", p.label, { mark: p.text, markColor: t[p.color] ?? t.dim }))
          .child(this.chip(t, "assignee", "Assignee", i.assignee?.name ?? "Unassigned"))
          .when(i.labels.length > 0, (el) => el.child(
            v_flex().gap(3).flex_none()
              .child(div().text_size(10.5).text_color(t.dim).child("LABELS"))
              .child(h_flex().gap(4).flex_wrap().children(i.labels.map((l) =>
                h_flex().h(26).px(8).gap(5).items_center().rounded(13).border_1().border_color(t.border)
                  .child(div().size(7).rounded(4).bg(l.color || t.dim))
                  .child(div().text_size(11.5).child(l.name))))),
          )),
      )
      .when(Boolean(picker), (el) => el.child(picker))
      .child(this.description_(t))
      .child(div().h(1).flex_none().bg(t.border))
      .child(this.comments(t))
      .child(div().text_size(11).text_color(t.dim).child(
        `Created ${ago(Date.parse(i.createdAt))}${i.creator?.name ? ` by ${i.creator.name}` : ""} · updated ${ago(Date.parse(i.updatedAt))}`,
      ));
  }

  foot(t) {
    const dirty = Object.keys(this.dirty()).length > 0;
    const note = this.error
      ? div().text_color(t.blocked).truncate().child(this.error)
      : this.saving
        ? h_flex().gap(6).items_center().text_color(t.muted)
            .child(svg(CHROME("spinner")).size(12).spin(900)).child(`Saving ${this.saving}…`)
        : div().text_color(t.dim).child(dirty ? "Unsaved changes · Cmd+Enter or Save" : "Status, priority and assignee save at once");
    return h_flex().h(48).flex_none().px(16).gap(8).items_center().border_t(1).border_color(t.border).text_size(11.5)
      .child(div().flex_1().min_w(0).child(note))
      .when(dirty, (el) => el.child(button("revert", "Discard", (cx) => {
        this.load(this.issue);
        this.editing = false;
      })))
      .child(button("save", this.saving === "changes" ? "Saving…" : "Save", (cx) => this.save(cx), {
        kind: "primary",
        off: !dirty,
        still: Boolean(this.saving),
      }));
  }

  render() {
    const t = theme();
    const root = v_flex().id("issue-dialog").size_full().min_h(0).bg(t.popover).text_size(12.5).text_color(t.foreground);
    if (shared("names.hidden"))
      return root.child(empty("Names hidden", "Esc to close", { icon: ICON("linear") }));
    root.child(this.head(t));
    if (!this.issue)
      return root.child(
        this.error
          ? empty(`Could not open ${this.identifier}`, this.error, { actions: [button("dlg-x", "Close", () => closeOverlay(this.p.overlay))] })
          : v_flex().flex_1().items_center().justify_center().gap(8).text_color(t.dim)
              .child(svg(CHROME("spinner")).size(16).spin(900))
              .child(`Loading ${this.identifier}…`),
      );
    return root.child(this.body(t)).child(this.foot(t));
  }
}
