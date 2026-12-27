// The rows an Antigravity agent gets in the Agents list: its swarm's sessions and its subagents.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { machineOf } from "./watch.js";

// A session's state as the agent status whose color, mark and urgency it takes.
export const STATUS = { failed: "blocked", working: "working", stalled: "idle", waiting: "idle", done: "idle", ended: null };

export const treeText = tree => ({
  failed: `${tree.failed} failed`, working: `${tree.working} working`, stalled: "No progress", waiting: "Waiting", done: "Done",
})[tree.state];

export const sessionText = s => ({
  failed: s.error || "Failed", working: s.activity || "Working", stalled: "No progress", waiting: "Waiting", ended: "",
})[s.state];

export const treeColor = (t, state) => ({ failed: t.blocked, working: t.working })[state] ?? t.dim;

export function openInspector(agent, tree, session = null) {
  openOverlay({
    mod: "agy-swarm", kind: "dialog", width: 940, height: 640,
    props: { inspect: tree.id, swarm: tree.swarm, session, machine: machineOf(agent.address), terminal: agent.address, pane: agent.pane },
  });
}

// Conversation id -> folded, as the person last chose. Until then a tree is open while it has work going on.
function choices() {
  try {
    const value = JSON.parse(localStorage.getItem("agy.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export const isFolded = tree => choices()[tree.id] ?? !["working", "failed"].includes(tree.state);

export function toggleFolded(tree) {
  const folded = !isFolded(tree);
  const others = Object.entries(choices()).filter(([id]) => id !== tree.id);
  localStorage.setItem("agy.folded", JSON.stringify(Object.fromEntries([...others, [tree.id, folded]].slice(-50))));
}

// view: the Agents view, for its status marks and which "Ended" rows are open.
export function treeRows(view, t, agent, tree, more) {
  const base = id => h_flex().id(`agy-${agent.address}-${id}`).pl(39).pr(8).h(26).flex_none().rounded(8).items_center().text_size(12.5)
    .cursor_pointer().hover(s => s.bg(t.hover));
  const branch = last => {
    const line = div().self_start().mt(-4).w(9).mr(4).flex_none().border_l(1.5).border_color(t.input);
    return last ? line.h(17).border_b(1.5).rounded_bl(6) : line.h(26).child(div().w(9).h(17).border_b(1.5).border_color(t.input));
  };
  const session = (s, last) => base(s.id).on_click(() => openInspector(agent, tree, s.id))
    .tooltip([s.task, s.state === "failed" ? s.error : s.activity, s.model, s.post].filter(Boolean).join(" · ") || s.name)
    .child(branch(last))
    .child(div().flex_none().max_w(120).truncate().text_color(s.state === "working" ? t.foreground : s.state === "ended" ? t.dim : t.muted).child(s.name))
    .child(div().flex_1().min_w(0).mx(6).truncate().text_size(11.5).text_color(s.state === "failed" ? t.blocked : t.dim).child(sessionText(s)))
    .when(Boolean(STATUS[s.state]), el => el.child(view.status(t, { status: STATUS[s.state] }, true)));

  const live = tree.sessions.filter(s => s.state !== "ended");
  const ended = tree.sessions.filter(s => s.state === "ended");
  const open = view.endedOpen.has(tree.id);
  const rows = [];
  if (tree.swarm) rows.push(base("title").on_click(() => openInspector(agent, tree))
    .tooltip(`${tree.title} · ${tree.posts} posts`)
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(tree.title))
    .child(div().flex_none().ml(6).text_size(11).text_color(treeColor(t, tree.state)).child(treeText(tree))));
  rows.push(...live.map((s, i) => session(s, !more && !ended.length && i === live.length - 1)));
  if (ended.length) rows.push(base("ended")
    .on_click((_e, cx) => { open ? view.endedOpen.delete(tree.id) : view.endedOpen.add(tree.id); cx.notify(); })
    .child(branch(!open && !more))
    .child(div().flex_1().text_color(t.dim).child(`Ended ${ended.length}`))
    .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).mx(1).flex_none().text_color(t.dim)));
  if (open) rows.push(...ended.map((s, i) => session(s, !more && i === ended.length - 1)));
  return rows;
}
