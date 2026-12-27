// The dialog behind a swarm or subagent row: every session, the message board, and one session's log.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle, TextView } from "gpui-base";
import { agents, checking, closeOverlay, hc, props, run } from "herdr";
import { describe, logsToRead, readLog, transcript } from "./swarm.js";
import { readConversations, readLogs } from "./watch.js";
import { KIND, STATUS, groupIcon, groupText, sessionText, stateColor } from "./rows.js";

const REFRESH = 3000;
const PAGE = 30;
const BOARD = "board";
const MAX_TEXT = 6000;

const clock = at => {
  const date = new Date(String(at).replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? "" : `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};
const clip = text => text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;

export class Inspector {
  // view: the mod's view, for its status marks.
  constructor(view, cx) {
    this.view = view;
    this.selected = props().session ?? null;
    this.shown = PAGE;
    this.scroll = ScrollHandle.new();
    this.follow = true;
    this.input = InputState.new({ placeholder: `Message the ${props().swarm ? "coordinator" : "main agent"}` });
    this.input.on("submit", (_e, cx) => this.send(cx));
    this.reading = false;
    if (checking()) return;
    cx.timer.after(50, cx => this.read(cx));
    cx.timer.every(REFRESH, cx => this.read(cx));
  }

  read(cx) {
    if (this.reading) return;
    this.reading = true;
    const { inspect, machine } = props();
    cx.spawn(async cx => {
      try {
        const [conversation] = await readConversations([inspect], machine);
        if (!conversation) this.error = "This conversation is gone.";
        else if (!conversation.torn) {
          const wanted = new Set([...logsToRead(conversation), inspect]);
          if (this.selected && this.selected !== BOARD) wanted.add(this.selected);
          const raw = await readLogs([...wanted], machine);
          const logs = new Map([...raw].map(([id, log]) => [id, readLog(log)]));
          this.tree = describe(conversation, logs, Date.now());
          this.posts = conversation.posts;
          this.raw = raw;
          this.error = this.tree ? null : "No swarm or subagents in this conversation.";
          this.selected ??= this.tree?.swarm ? BOARD : this.tree?.groups[0]?.sessions[0]?.id ?? null;
        }
      } catch (error) { this.error = `Couldn't read it: ${error?.message ?? error}`; }
      this.reading = false;
      this.stick(cx);
      cx.notify();
    });
  }

  // Keeps the newest entry in view, unless the person scrolled up to read.
  stick(cx) {
    const { y } = this.scroll.offset(), view = this.scroll.viewport_size().height, all = this.scroll.content_size().height;
    if (!this.follow && y + view < all - 40) return;
    this.follow = false;
    cx.timer.after(60, () => this.scroll.scroll_to_item(this.count ?? 0));
  }

  select(id, cx) {
    this.selected = id;
    this.shown = PAGE;
    this.follow = true;
    this.read(cx);
    this.stick(cx);
    cx.notify();
  }

  send(cx) {
    const text = this.input.value().trim();
    const { terminal } = props();
    if (!text) return;
    this.notice = "Sending";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await hc(["send", terminal, "--", text]);
        if (result.code !== 0) throw new Error(result.stderr.trim() || "hc send failed");
        this.input.set_value("");
        this.notice = "Sent";
      } catch (error) { this.notice = `Not sent: ${error?.message ?? error}`; }
      cx.notify();
    });
  }

  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(28).flex_none().items_center().justify_center().rounded(7).text_color(t.dim).cursor_pointer().tooltip(label)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(svg(`mods/workspace-chrome/${glyph}.svg`).size(15));
  }

  side(t) {
    const row = (id, name, detail, status, dim) => h_flex().id(`agy-side-${id}`).h(30).px(10).gap(8).flex_none().rounded(7).items_center().text_size(12.5)
      .cursor_pointer().when(this.selected === id, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => this.select(id, cx))
      .child(div().flex_none().max_w(130).truncate().text_color(dim ? t.dim : t.foreground).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(detail))
      .when(Boolean(status), el => el.child(this.view.status(t, { status }, true)));
    const { swarm, groups, posts, id } = this.tree;
    const agent = agents().find(a => a.address === props().terminal);
    return v_flex().id("agy-side").w(270).h_full().flex_none().p(8).gap(1).border_r(1).border_color(t.border).overflow_y_scrollbar().mode("hover")
      .when(swarm, el => el.child(row(BOARD, "Board", `${posts} posts`)))
      .child(row(id, swarm ? "coordinator" : "main agent", "", agent?.status))
      .children(groups.flatMap(({ kind, sessions }) => [
        h_flex().id(`agy-side-${kind}`).h(28).mt(8).px(10).gap(6).flex_none().items_center().text_size(11.5).text_color(t.dim)
          .child(svg(groupIcon(kind)).size(12).flex_none()).child(kind === "swarm" ? "Swarm" : "Subagents"),
        ...sessions.map(s => row(s.id, s.name, s.state === "ended" ? "Ended" : sessionText(s), STATUS[s.state], s.state === "ended")),
      ]));
  }

  text(t, id, body) {
    return div().min_w(0).text_size(12.5).line_height("19px").text_color(t.foreground)
      .child(TextView.markdown(id, clip(body)).raw_html(false).selectable(true));
  }

  board(t) {
    return this.posts.map(post => v_flex().id(`agy-post-${post.seq}`).flex_none().min_w(0).py(10).gap(4).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.dim)
        .child(div().font_medium().text_color(t.foreground).child(post.agent ?? "")).child(`#${post.seq}`).child(clock(post.time)))
      .child(this.text(t, `agy-post-text-${post.seq}`, String(post.text ?? ""))));
  }

  log(t) {
    return transcript(this.raw?.get(this.selected)?.text ?? "").map(({ key, kind, text, at }) => {
      const id = `agy-step-${this.selected}-${key}`;
      if (kind === "said") return div().id(id).flex_none().min_w(0).py(6).child(this.text(t, `${id}-text`, text));
      return h_flex().id(id).flex_none().min_w(0).py(3).gap(8).items_start().text_size(12).text_color(kind === "failed" ? t.blocked : kind === "told" ? t.dim : t.muted)
        .child(div().w(36).flex_none().text_color(t.dim).child(clock(at)))
        .child(div().flex_1().min_w(0).child(text));
    });
  }

  main(t) {
    const session = this.tree.groups.flatMap(g => g.sessions).find(s => s.id === this.selected);
    const all = this.selected === BOARD ? this.board(t) : this.log(t);
    const entries = all.slice(-this.shown);
    const earlier = all.length > entries.length;
    this.count = entries.length + (earlier ? 1 : 0);
    const facts = session ? [KIND[session.kind], session.task, session.model, session.state === "ended" ? "Ended" : sessionText(session)].filter(Boolean).join(" · ") : "";
    return v_flex().flex_1().min_w(0).h_full()
      .when(Boolean(facts), el => el.child(div().flex_none().px(16).py(9).border_b(1).border_color(t.border).text_size(11.5).text_color(t.dim).child(facts)))
      .child(v_flex().id("agy-main").flex_1().min_h(0).px(16).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .when(earlier, el => el.child(h_flex().id("agy-earlier").h(32).flex_none().items_center().text_size(12).text_color(t.muted).cursor_pointer()
          .hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.shown += PAGE; cx.notify(); }).child("Show earlier")))
        .children(entries)
        .child(div().id("agy-end").h(8).flex_none().when(!entries.length, el => el.h(40).pt(14).text_size(12).text_color(t.dim).child("Nothing here yet."))));
  }

  render(t) {
    const { overlay, pane } = props();
    const tree = this.tree;
    const lead = tree?.groups[0];
    return v_flex().size_full().min_h(0).text_color(t.foreground)
      .child(h_flex().h(46).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().min_w(0).truncate().text_size(14).font_semibold().child(lead?.title ?? ""))
        .child(div().flex_1().text_size(12).text_color(stateColor(t, lead?.state)).child(lead ? groupText(lead) : ""))
        .child(this.button(t, "agy-terminal", "terminal", "Go to its terminal", () => { closeOverlay(overlay); run("pane.focus", { pane }); }))
        .child(this.button(t, "agy-close", "x", "Close", () => closeOverlay(overlay))))
      .child(tree ? h_flex().flex_1().min_h(0).items_start().child(this.side(t)).child(this.main(t))
        : div().flex_1().p(16).text_size(12.5).text_color(t.dim).child(this.error ?? "Loading"))
      .child(h_flex().flex_none().px(16).py(10).gap(10).items_center().border_t(1).border_color(t.border)
        .child(Input.new(this.input).flex_1().h(32).px(10).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
        .when(Boolean(this.notice ?? (tree && this.error)), el => el.child(div().max_w(320).text_size(11.5).text_color(t.dim).child(this.notice ?? this.error))));
  }
}
