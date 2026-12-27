# Antigravity swarms and subagents

Herdr's Agents panel, where every Antigravity (`agy`) agent also lists the `/swarm` it coordinates and the subagents it started, with what each one is doing. Clicking one opens an inspector with the swarm's message board and that session's log.

![Antigravity swarms and subagents](preview.png)

## What you see

The panel fills the agents block of the sidebar and looks like the shipped `agents` mod: 30px agent rows in "Needs you", "Done", "Working" and "Idle" groups, or by space. Under an Antigravity agent, 26px rows on a tree line:

1. The swarm: a 12px icon of three hexagons, the swarm's title, and "2 working", "1 failed", "No progress", "Waiting" or "Done" at the right.
2. One row per live worker: its `@name`, what it is doing in `dim`, and a status mark.
3. "Ended N", closed at first, with the workers that were removed.
4. Below it, the same three parts for subagents: a branch icon and "Subagents", their plain names, and an "Ended N" with those that have reported.

An agent with only one of the two shows only that list. A folded agent shows a chevron, then each icon with its number of sessions, or `2/5` while two of five work.

The inspector is a 940 by 640 dialog on `popover`. The header has the title, the state, "Go to its terminal" and close. A 270px list on the left holds Board, the coordinator (or "main agent"), then the workers and the subagents under their own headings. The right side shows the board's posts as Markdown, or the chosen session's log: what it was told in `dim`, what it said as Markdown, and one line per tool call with its time. A text field sits at the bottom.

## How it behaves

- **Working:** a spinner in `working`, and the current tool call. **Waiting:** a ring; the session is asleep on the board. **No progress:** a ring; mid-turn, but nothing logged for 10 minutes. **Failed:** a `!` in `blocked` and the error. **Ended:** no mark, `dim`.
- A failed swarm worker moves its agent to "Needs you". A failed subagent doesn't, because its error goes back to the agent that started it.
- An agent opens by itself while its sessions work or a worker has failed. Clicking the chevron or the agent's icon folds or opens it, and that choice is kept per conversation.
- Clicking the swarm's title opens the board. Clicking a session opens its log. Hovering one shows whether it is a swarm worker or a subagent, its task, activity, model and last post.
- The inspector refreshes every 3 seconds and stays at the newest entry unless you have scrolled up. It shows 30 entries, and "Show earlier" adds 30.
- Enter in the text field sends the text to the agent's terminal. Herdr refuses while the agent is asking you something, and the reason shows beside the field.
- With the sidebar folded to a rail, the panel is the shipped one.

## Built from

- `mods/agy-swarm/main.js`: the shipped `agents` mod (Apache-2.0) with calls to the files below.
- `swarm.js`: two `sh` scripts that read Antigravity's files, and the functions that turn them into sessions and states. It has no Herdr imports, so Node can test it.
- `watch.js`: polls every machine that has an Antigravity agent. `rows.js`: the tree. `inspector.js`: the dialog, opened with `openOverlay` on this same mod and an `inspect` prop.
- From `herdr`: `agents`, `terminals`, `exec` with `on`, `hc get`, `hc send`, `openOverlay`, and `run("pane.focus")`. `swarm.svg` and `subagent.svg` are its own icons; the others come from the shipped `workspace-chrome` mod.
- The layout's agents block becomes `{ "mod": "agy-swarm" }`.

Files, under `~/.gemini/antigravity-cli/`:

| File | Use |
|---|---|
| `presence/<conversation>.lock` | held open by the running `agy`; `lsof` or `/proc` on its pid gives the conversation |
| `brain/<conversation>/.system_generated/swarm/members.json` | title and members |
| `.../swarm/plan.json`, `.../swarm/board.jsonl` | each worker's task; the posts |
| `.../subagents/<id>.json` | a record per subagent, and per swarm worker |
| `brain/<id>/.system_generated/logs/transcript.jsonl` | the session's steps, which decide its state |

## Watch out

- `phase` in `members.json` stays `RUNNING` while a worker sleeps, and a finished subagent's record stays `ALIVE`. Only the transcript says who is working: a turn is over after a reply without tool calls, or once `swarm_wait` has returned and every call in its batch has a result.
- A command left running in the background keeps a session at work after its turn ends. Its end can arrive as a message under `messages/undelivered/`.
- Swarm workers have a subagent record too. Leave them out of the subagents.
- Start the first read from a timer. One started inside `init` never settles when a layout loads the mod.
- Limits: the last 80 steps of each session, 200 posts and 30 subagents are read.
- The mod's folder must be called `agy-swarm`, because it opens itself by that name.

## Done when

- `herdr-app check` passes on `mods/agy-swarm`, and `npm test` passes.
- A running `/swarm` opens under its agent within a few seconds, and a sleeping worker shows "Waiting".
- A finished subagent moves to "Ended".
- Folding an agent survives a restart.
- Clicking a session opens its log, and a message sent from the inspector appears in the agent's terminal.
- Two `agy` agents in the same folder each show their own swarm.
