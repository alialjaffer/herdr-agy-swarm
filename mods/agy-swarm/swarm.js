// Turns the files Antigravity (agy) keeps for a conversation into what the panel and the inspector show.
// Nothing here imports "herdr", so `node --test` can run it.

const MINUTE = 60 * 1000;
// A failed tool call is normally followed by another step. One that stays last has stopped the session.
const FAILED_AFTER = MINUTE;
const STALLED_AFTER = 10 * MINUTE;
// Records of finished subagents stay "alive", so a long conversation collects them.
const MAX_SUBAGENTS = 30;

// Args: pids of agy processes, or conversation ids. A running agy holds presence/<conversation>.lock open.
export const READ_CONVERSATIONS = `
cd "$HOME/.gemini/antigravity-cli/brain" 2>/dev/null || exit 0
for arg; do
  case $arg in
    *-*) c=$arg ;;
    *)
      logs=$({ lsof -a -p "$arg" -Fn || ls -l "/proc/$arg/fd"; } 2>/dev/null | sed -n 's|^.*/presence/\\([0-9A-Za-z-]*\\)\\.lock$|\\1/.system_generated/logs/transcript.jsonl|p')
      [ -n "$logs" ] || continue
      c=$(ls -t $logs 2>/dev/null | head -n 1); c=\${c%%/*} ;;
  esac
  g="$c/.system_generated"
  [ -n "$c" ] && [ -d "$g" ] || continue
  printf '\\036conversation %s %s\\n' "$arg" "$c"
  if [ -f "$g/swarm/members.json" ]; then
    printf '\\036members\\n'; cat "$g/swarm/members.json"
    printf '\\036plan\\n'; cat "$g/swarm/plan.json" 2>/dev/null
    printf '\\036board\\n'; tail -n 200 "$g/swarm/board.jsonl" 2>/dev/null
  fi
  for f in "$g/subagents/"*.json; do
    [ -f "$f" ] && { printf '\\036subagent\\n'; cat "$f"; }
  done
done
exit 0`;

// Args: conversation ids. Undelivered messages say when a background command has ended.
export const READ_LOGS = `
cd "$HOME/.gemini/antigravity-cli/brain" 2>/dev/null || exit 0
for c; do
  g="$c/.system_generated"
  printf '\\036log %s\\n' "$c"; tail -n 80 "$g/logs/transcript.jsonl" 2>/dev/null
  for f in "$g/messages/undelivered/"*; do
    [ -e "$f" ] && { printf '\\036notice\\n'; cat "$g/messages/\${f##*/}.json" 2>/dev/null; }
  done
done
exit 0`;

const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const isId = id => typeof id === "string" && /^[0-9A-Za-z-]+$/.test(id);

export const oneLine = (text, max = 120) => {
  const line = String(text ?? "").replace(/[`*]/g, "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

// Each part of a script's output starts with a record separator, its kind and its arguments.
function* parts(output) {
  for (const part of output.split("\x1e").slice(1)) {
    const end = part.indexOf("\n");
    const [kind, ...args] = part.slice(0, end).split(" ");
    yield { kind, args, body: part.slice(end + 1) };
  }
}

export function parseConversations(output) {
  const found = [];
  for (const { kind, args, body } of parts(output)) {
    if (kind === "conversation") {
      found.push({ arg: args[0], id: args[1], title: "", roster: null, plan: null, posts: [], subagents: [], torn: false });
      continue;
    }
    const conversation = found.at(-1);
    if (kind === "members") {
      const doc = parse(body);
      conversation.title = doc?.title ?? "";
      conversation.roster = doc?.members ?? null;
      conversation.torn = !doc;
    } else if (kind === "plan") conversation.plan = parse(body);
    else if (kind === "board") conversation.posts = body.split("\n").map(parse).filter(Boolean);
    else if (kind === "subagent") {
      const record = parse(body);
      if (isId(record?.conversationId)) conversation.subagents.push(record);
    }
  }
  for (const conversation of found) {
    // Swarm workers have a subagent record too.
    const workers = new Set(Object.values(conversation.roster ?? {}).map(member => member.conversation_id));
    conversation.subagents = conversation.subagents.filter(record => !workers.has(record.conversationId))
      .sort((a, b) => (a.spawnStepIndex ?? 0) - (b.spawnStepIndex ?? 0)).slice(-MAX_SUBAGENTS);
  }
  return found;
}

export function parseLogs(output) {
  const logs = new Map();
  let log = null;
  for (const { kind, args, body } of parts(output)) {
    if (kind === "log") logs.set(args[0], log = { text: body, notices: [] });
    else if (kind === "notice") log?.notices.push(body);
  }
  return logs;
}

const isAlive = record => !/KILL|STOP|DONE|COMPLET/i.test(record.state ?? "");

// The conversations whose logs decide what a session is doing.
export const logsToRead = conversation => [
  ...Object.values(conversation.roster ?? {}).filter(m => !m.killed && m.role !== "coordinator").map(m => m.conversation_id),
  ...conversation.subagents.filter(isAlive).map(record => record.conversationId),
].filter(isId);

// String arguments are stored JSON-encoded: "\"npm test\"".
const argument = value => typeof value !== "string" ? "" : String(value.startsWith('"') ? parse(value) ?? value : value).trim();

const FILE_VERBS = { read_file: "Read", write_file: "Write", edit_file: "Edit" };

export function toolLabel(call) {
  const args = call?.args ?? {};
  if (call?.name === "read_board") return "Reading the board";
  if (call?.name === "post_message") return "Posting to the board";
  if (call?.name === "swarm_wait") return "Waiting for posts";
  if (call?.name === "swarm") return oneLine(`swarm ${argument(args.action)} ${argument(args.name)}`);
  const file = argument(args.TargetFile) || argument(args.AbsolutePath) || argument(args.Path);
  return oneLine(argument(args.toolSummary) || argument(args.toolAction)
    || (file && FILE_VERBS[call?.name] ? `${FILE_VERBS[call.name]} ${file.split(/[\\/]/).pop()}` : call?.name));
}

// Plays a log forward, step by step, to find out where the session is now.
export function readLog({ text, notices }) {
  const lines = text.split("\n").filter(Boolean);
  if (!lines.length) return null;

  const background = new Map(); // task id -> what it runs
  const endTasks = message => {
    if (/background tasks have been stopped/.test(message)) background.clear();
    for (const id of background.keys()) if (message.includes(`Task id "${id}"`)) background.delete(id);
  };
  let resting = false; // the turn is over: a final reply, or asleep on the board
  let activity = "", asking = false, last = null;
  let calls = [], firstResult = 0, answered = 0, asleep = false;

  for (const line of lines) {
    const step = parse(line);
    if (!step) { resting = false; continue; } // still being written
    last = step;
    const content = typeof step.content === "string" ? step.content : "";
    if (step.type === "PLANNER_RESPONSE") {
      calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      firstResult = step.step_index + 1;
      answered = 0;
      asleep = false;
      resting = !calls.length;
      asking = resting && /\?\s*$/m.test(content);
      if (calls.some(call => call.name === "swarm_wait")) activity = "";
      else if (calls.length) activity = toolLabel(calls.at(-1));
    } else if (step.type === "GENERIC") {
      const call = calls[step.step_index - firstResult] ?? calls[answered];
      answered++;
      if (call?.name === "swarm_wait" && step.status === "DONE") asleep = true;
      if (call?.name === "run_command" && step.status === "RUNNING" && argument(call.args?.IsDaemon) !== "true") {
        const id = content.match(/task with task id: (\S+)/)?.[1];
        if (id) background.set(id, toolLabel(call));
      }
      if (call?.name === "manage_task" && step.status === "DONE" && argument(call.args?.Action) === "kill") {
        const task = argument(call.args?.TaskId);
        for (const id of background.keys()) if (id.split("/").pop() === task.split("/").pop()) background.delete(id);
      }
      resting = asleep && answered >= calls.length;
    } else {
      resting = false;
      if (step.type === "USER_INPUT") activity = "";
      if (step.type === "SYSTEM_MESSAGE") endTasks(content);
    }
  }
  for (const notice of notices) endTasks(String(parse(notice)?.content ?? ""));

  // Its own command still running keeps a session at work, unless it has asked something meanwhile.
  const command = resting && !asking ? [...background.values()].at(-1) : undefined;
  return {
    resting: resting && command === undefined,
    command: command !== undefined,
    activity: command ?? (resting ? "" : activity),
    at: Date.parse(last?.created_at ?? "") || 0,
    broken: last?.type === "ERROR_MESSAGE" ? "model" : last?.status === "ERROR" ? "tool" : null,
    error: oneLine(last?.error || (last?.type === "ERROR_MESSAGE" ? last.content : "")),
  };
}

function progress(log, now) {
  if (!log) return "working";
  const quiet = log.at ? now - log.at : 0;
  if (log.broken === "model" || (log.broken === "tool" && quiet > FAILED_AFTER)) return "failed";
  if (log.resting) return "waiting";
  return !log.command && quiet > STALLED_AFTER ? "stalled" : "working";
}

const ORDER = ["failed", "working", "stalled", "waiting", "ended"];

// Everything the panel shows for one conversation, or null when it runs neither a swarm nor subagents.
// The coordinator is the agent's own row, so it isn't among the sessions.
export function describe({ id, title, roster, plan, posts, subagents }, logs, now) {
  if (!roster && !subagents.length) return null;
  const latest = new Map(posts.map(post => [post.agent, post]));
  const workers = Object.entries(roster ?? {}).filter(([, m]) => m.role !== "coordinator").map(([name, m]) => {
    const log = logs.get(m.conversation_id);
    const post = latest.get(name);
    return {
      // "@name" is what the swarm calls it on its board.
      id: m.conversation_id, name: `@${name}`, model: m.model ?? "",
      // The monitor and the narrator watch the swarm; they don't do its work.
      kind: (m.role && m.role !== "worker") || /^(monitor|narrator)(-\d+)?$/.test(name) ? "watcher" : "worker",
      state: m.killed ? "ended" : progress(log, now),
      activity: log?.activity ?? "", error: log?.error ?? "",
      task: oneLine(plan?.tasks?.[name]),
      post: post ? `#${post.seq} ${oneLine(post.text)}` : "",
    };
  });
  const helpers = subagents.map(record => {
    const log = logs.get(record.conversationId);
    const state = isAlive(record) ? progress(log, now) : "ended";
    return {
      id: record.conversationId, name: record.subagentDescriptor?.role || record.subagentDescriptor?.typeName || "subagent",
      model: "", kind: "subagent",
      // A subagent reports once and rests. Its record never says so.
      state: state === "waiting" ? "ended" : state,
      activity: log?.activity ?? "", error: log?.error ?? "", task: record.subagentDescriptor?.typeName ?? "", post: "",
    };
  });
  const finalPost = posts.at(-1);
  const signedOff = finalPost?.agent === "coordinator" && /^\s*(@\S+\s+)*\[done\]/i.test(finalPost.text ?? "");
  const groups = [
    ...(roster ? [group("swarm", title || "Swarm", workers, signedOff ? "done" : "waiting")] : []),
    ...(helpers.length ? [group("subagents", "Subagents", helpers, "done")] : []),
  ];
  // A subagent's error goes back to the agent that started it. A worker's stays until somebody acts.
  const states = groups.map(g => g.kind === "subagents" && g.state === "failed" ? "done" : g.state);
  return {
    id, swarm: Boolean(roster), posts: finalPost?.seq ?? 0, groups,
    working: groups.reduce((sum, g) => sum + g.working, 0),
    state: ["failed", "working", "stalled", "waiting", "done"].find(state => states.includes(state)),
  };
}

// Sessions of one kind, the most urgent first. idle: what the group is when nothing in it needs attention.
function group(kind, title, sessions, idle) {
  sessions.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)
    || (a.kind === "watcher") - (b.kind === "watcher") || a.name.localeCompare(b.name));
  const own = sessions.filter(s => s.kind !== "watcher");
  const working = own.filter(s => s.state === "working").length;
  const failed = sessions.filter(s => s.state === "failed").length;
  const state = failed ? "failed" : working ? "working" : own.some(s => s.state === "stalled") ? "stalled" : idle;
  return { kind, title, sessions, working, failed, total: own.length, state };
}

// A log as the inspector lists it: what the session was told, said and ran.
export function transcript(text) {
  const entries = [];
  for (const step of text.split("\n").map(parse).filter(Boolean)) {
    const add = (kind, body) => { if (body) entries.push({ key: `${step.step_index}-${entries.length}`, kind, text: body, at: step.created_at ?? "" }); };
    const content = typeof step.content === "string" ? step.content.trim() : "";
    if (step.type === "PLANNER_RESPONSE") {
      add("said", content);
      for (const call of step.tool_calls ?? []) add("ran", toolLabel(call));
    } else if (step.type === "USER_INPUT" || step.type === "SYSTEM_MESSAGE") {
      add("told", oneLine((content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)?.[1] ?? content.match(/content=([\s\S]*)/)?.[1] ?? content).replace(/<\/?[A-Z_]+>/g, " "), 400));
    } else if (step.type === "ERROR_MESSAGE" || step.status === "ERROR") add("failed", oneLine(step.error || content, 400));
  }
  return entries;
}
