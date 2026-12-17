// Adapted from the pane branch of Herdr's menu mod (0.1.21, Apache-2.0).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme, keys, window, terminals, spaces, panes, notify, shared, setShared } from "herdr";
import { formatShortcut } from "./shortcut.js";
import { equalizePlan } from "./equalize.js";
import { readLayoutDocument, readVersionedDocument, writeLayoutDocument } from "./document.js";
import { gatherable, gridDocument, restoreDocument } from "./grid.js";

// Split all is this fork's own: shown only on its Fusion Power Tools layout.
const FUSION = "fusion-powertools";
// What each Split all gathered, for Restore tabs and for the tab bar's stand-in tabs
// (tabs-names reads it): { [tab]: { space, prefix, snapshot } }, keyed by Herdr's tab id. The
// snapshot's ids are the core's local ones; `prefix` makes them Herdr's ("machine/" or "").
// Kept in shared state, so it survives a restart. An entry goes with Restore tabs, and an
// entry whose tab is gone is dropped at the next write.
export const SPLITS = "split-all.tabs";
const splits = () => shared(SPLITS) ?? {};
function saveSplits(change) {
  const live = new Set(spaces().flatMap(s => s.tabs.map(t => t.id)));
  const kept = Object.fromEntries(Object.entries(splits()).filter(([tab]) => live.has(tab)));
  setShared(SPLITS, change(kept));
}

function activeTab(pane, all) {
  const clicked = all.find(p => p.pane === pane);
  const space = spaces().find(s => s.active && s.tabs.some(t => t.active && t.id === clicked?.tab));
  if (!space) return null;
  return { space, tab: clicked.tab, ids: all.filter(p => p.tab === clicked.tab).map(p => p.pane) };
}

function items(target) {
  const all = panes();
  const { pane, terminal } = target;
  const inTab = all.some(p => p.pane === pane);
  const tab = activeTab(pane, all);
  const live = terminals();
  const term = live.find(t => t.address === terminal);
  const parent = term?.parent && live.find(t => t.address === term.parent);
  const toProgram = term?.labels?.["herdr.right-click"] === "program";
  return [
    ...(inTab ? [
      ["Rename", "square-pen", "pane.rename", { pane }],
      ["Split right", "panel-right", "pane.split", { direction: "right", pane }],
      ["Split down", "panel-bottom", "pane.split", { direction: "down", pane }],
      ["Zoom", "square", "pane.zoom", { pane }],
      ...(tab?.ids.length > 1 ? [["Equalize panes", null, "equalize", { pane }]] : []),
      ...(tab && shared("layout") === FUSION && (tab.ids.length > 1 || gatherable(tab.space, tab.tab, all).length)
        ? [["Split all", "mods/pane-menu/split-all.svg", "split-all", { pane }]] : []),
      ...(tab && shared("layout") === FUSION && splits()[tab.tab]
        ? [["Restore tabs", "mods/pane-menu/restore.svg", "restore-tabs", { pane }]] : []),
    ] : []),
    ...(term ? [toProgram
      ? ["Use Herdr right-click menu", "terminal", "terminal.right_click", { terminal, to: "menu" }]
      : ["Send right-clicks to pane", "terminal", "terminal.right_click", { terminal, to: "program" }]
    ] : []),
    ...(parent ? [[`Send back to ${parent.name || parent.address}`, "terminal", "terminal.park", { terminal }]] : []),
    ...(inTab ? [["Close pane", "x", "pane.close", { pane }]] : []),
  ];
}

function shortcut(name, args) {
  const value = Object.values(args)[0];
  const binding = keys().find(b => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return formatShortcut(binding?.keys, window()?.platform === "macos");
}

export default class PaneMenu extends View {
  init(_props, cx) {
    this.menu = props();
    this.at = 0;
    this.busy = false;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(item, cx) {
    if (!item || this.busy) return;
    const [, , name, args] = item;
    if (name === "split-all") return this.splitAll(args, cx);
    if (name === "restore-tabs") return this.restoreTabs(args, cx);
    if (name !== "equalize") {
      closeOverlay(this.menu.overlay);
      run(name, args);
      return;
    }

    const picked = activeTab(args.pane, panes());
    if (!picked || picked.ids.length < 2) return;
    this.busy = "equalize";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const document = await readLayoutDocument(picked.space.machine);
        await cx.sleep(0);
        const all = panes();
        const current = activeTab(args.pane, all);
        if (current?.tab !== picked.tab || current.ids.length !== picked.ids.length ||
            current.ids.some((id, i) => id !== picked.ids[i])) throw new Error("Tab changed");
        const plan = equalizePlan(document, current.space, current.tab, current.ids);
        for (const resize of plan) run("layout.resize", resize);
        if (all.some(p => p.pane === args.pane && p.zoomed)) run("pane.zoom", args);
      } catch {
        notify({ title: "Couldn't equalize panes", body: "The tab's layout was unavailable or changed. Try again.", level: "error" });
      }
      closeOverlay(this.menu.overlay);
    });
  }

  // The space's terminals gathered into the clicked tab as an even grid (grid.js): the space's
  // tabs are rewritten in the core's document at the version read, and Herdr's window follows.
  // The terminals keep running and focus stays. A tab changed while this ran is reported.
  splitAll(args, cx) {
    const picked = activeTab(args.pane, panes());
    if (!picked) return;
    this.busy = "split-all";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const { value, version } = await readVersionedDocument(picked.space.machine);
        await cx.sleep(0);
        const all = panes();
        const current = activeTab(args.pane, all);
        if (current?.tab !== picked.tab || current.ids.length !== picked.ids.length ||
            current.ids.some((id, i) => id !== picked.ids[i])) throw new Error("Tab changed");
        const byTab = new Map();
        for (const p of all) if (!byTab.has(p.tab)) byTab.set(p.tab, all.filter(q => q.tab === p.tab).map(q => q.pane));
        const previous = splits()[current.tab]?.snapshot ?? null;
        const next = gridDocument(value, current.space, current.tab, byTab, undefined, previous);
        if (next) {
          await writeLayoutDocument(current.space.machine, next.document, version);
          const prefix = current.space.machine ? current.space.machine + "/" : "";
          saveSplits(kept => ({ ...kept, [current.tab]: { space: current.space.id, prefix, snapshot: next.snapshot } }));
        }
        if (all.some(p => p.pane === args.pane && p.zoomed)) run("pane.zoom", args);
      } catch {
        notify({ title: "Couldn't split all", body: "The space's tabs were unavailable or changed. Try again.", level: "error" });
      }
      closeOverlay(this.menu.overlay);
    });
  }

  // The tabs a Split all gathered into the clicked tab, back as they were (restoreDocument() in
  // grid.js), with the same check of the version read as Split all.
  restoreTabs(args, cx) {
    const picked = activeTab(args.pane, panes());
    if (!picked || !splits()[picked.tab]) return;
    this.busy = "restore-tabs";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const { value, version } = await readVersionedDocument(picked.space.machine);
        await cx.sleep(0);
        const current = activeTab(args.pane, panes());
        if (current?.tab !== picked.tab || current.ids.length !== picked.ids.length ||
            current.ids.some((id, i) => id !== picked.ids[i])) throw new Error("Tab changed");
        const entry = splits()[current.tab];
        const next = restoreDocument(value, current.space, current.tab, current.ids, entry.snapshot);
        await writeLayoutDocument(current.space.machine, next, version);
        saveSplits(kept => {
          delete kept[current.tab];
          return kept;
        });
      } catch {
        notify({ title: "Couldn't restore the tabs", body: "The space's tabs were unavailable or changed. Try again.", level: "error" });
      }
      closeOverlay(this.menu.overlay);
    });
  }

  render() {
    const t = theme();
    const list = items(this.menu?.target ?? {});
    return v_flex()
      .id("pane-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(this.menu?.overlay);
        else if (!list.length || this.busy) return;
        else if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(list[this.at], cx);
        else return;
        cx.notify();
      })
      .children(list.map((item, i) => {
        const [label, icon, name, args] = item;
        const path = icon?.includes("/") ? icon : icon ? `mods/workspace-chrome/${icon}.svg` : "mods/pane-menu/equalize.svg";
        return v_flex()
          .when(i > 0 && name === "pane.close", el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
          .child(h_flex()
            .id(`pane-menu-${i}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .text_color(t.foreground)
            .when(i === this.at, el => el.bg(t.selected))
            .hover(s => s.bg(t.hover))
            .on_click((_e, cx) => this.choose(item, cx))
            .child(svg(path).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().child(this.busy === "equalize" && name === "equalize" ? "Equalizing panes…" : this.busy === "split-all" && name === "split-all" ? "Splitting all…" : this.busy === "restore-tabs" && name === "restore-tabs" ? "Restoring tabs…" : label))
            .child(div().text_color(t.dim).child(shortcut(name, args))));
      }));
  }
}
