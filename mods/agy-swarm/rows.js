// The rows an Antigravity agent gets in the Agents list: its swarm's sessions and its subagents.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { machineOf } from "./watch.js";

// A session's state as the agent status whose color, mark and urgency it takes.
export const STATUS = { failed: "blocked", working: "working", stalled: "idle", waiting: "idle", done: "idle", ended: null };

export const groupText = group => ({
  failed: `${group.failed} failed`, working: `${group.working} working`, stalled: "No progress", waiting: "Waiting", done: "Done",
})[group.state];

export const groupIcon = kind => `mods/agy-swarm/${kind === "swarm" ? "swarm" : "subagent"}.svg`;
export const KIND = { worker: "Swarm worker", watcher: "Swarm helper", subagent: "Subagent" };

export const sessionText = s => ({
  failed: s.error || "Failed", working: s.activity || "Working", stalled: "No progress", waiting: "Waiting", ended: "",
})[s.state];

export const stateColor = (t, state) => ({ failed: t.blocked, working: t.working })[state] ?? t.dim;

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

// What a folded agent says: how many of each kind it has, or how many of them work.
export const foldedCounts = (t, tree) => tree.groups.map(group => h_flex().gap(3).ml(3).items_center().text_color(stateColor(t, group.state))
  .child(svg(groupIcon(group.kind)).size(11).flex_none())
  .child(group.working ? `${group.working}/${group.total}` : String(group.total)));

// view: the Agents view, for its status marks and which "Ended" rows are open.
export const treeRows = (view, t, agent, tree) => tree.groups.flatMap(group => groupRows(view, t, agent, tree, group));

function groupRows(view, t, agent, tree, group) {
  const base = id => h_flex().id(`agy-${agent.address}-${id}`).pl(33).pr(8).h(26).flex_none().rounded(8).items_center().text_size(12.5)
    .cursor_pointer().hover(s => s.bg(t.hover));
  const branch = last => {
    const line = div().self_start().mt(-4).ml(5).w(9).mr(4).flex_none().border_l(1.5).border_color(t.input);
    return last ? line.h(17).border_b(1.5).rounded_bl(6) : line.h(26).child(div().w(9).h(17).border_b(1.5).border_color(t.input));
  };
  const session = (s, last) => base(s.id).on_click(() => openInspector(agent, tree, s.id))
    .tooltip([KIND[s.kind], s.task, s.state === "failed" ? s.error : s.activity, s.model, s.post].filter(Boolean).join(" · "))
    .child(branch(last))
    .child(div().flex_none().max_w(130).truncate().text_color(s.state === "working" ? t.foreground : s.state === "ended" ? t.dim : t.muted).child(s.name))
    .child(div().flex_1().min_w(0).mx(6).truncate().text_size(11.5).text_color(s.state === "failed" ? t.blocked : t.dim).child(sessionText(s)))
    .when(Boolean(STATUS[s.state]), el => el.child(view.status(t, { status: STATUS[s.state] }, true)));

  const live = group.sessions.filter(s => s.state !== "ended");
  const ended = group.sessions.filter(s => s.state === "ended");
  const key = `${tree.id}-${group.kind}`;
  const open = view.endedOpen.has(key);
  return [
    base(group.kind).on_click(() => openInspector(agent, tree, group.kind === "swarm" ? null : group.sessions[0].id))
      .tooltip(group.kind === "swarm" ? `Swarm · ${group.title} · ${tree.posts} posts` : "Subagents this agent started")
      .child(svg(groupIcon(group.kind)).size(12).flex_none().mr(6).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(group.title))
      .child(div().flex_none().ml(6).text_size(11).text_color(stateColor(t, group.state)).child(groupText(group))),
    ...live.map((s, i) => session(s, !ended.length && i === live.length - 1)),
    ...(ended.length ? [base(`${group.kind}-ended`)
      .on_click((_e, cx) => { open ? view.endedOpen.delete(key) : view.endedOpen.add(key); cx.notify(); })
      .child(branch(!open))
      .child(div().flex_1().text_color(t.dim).child(`Ended ${ended.length}`))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).mx(1).flex_none().text_color(t.dim))] : []),
    ...(open ? ended.map((s, i) => session(s, i === ended.length - 1)) : []),
  ];
}
