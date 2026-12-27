import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { READ_CONVERSATIONS, READ_LOGS, describe, logsToRead, parseConversations, parseLogs, readLog, transcript } from "../mods/agy-swarm/swarm.js";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const ago = seconds => new Date(NOW - seconds * 1000).toISOString();
const log = (steps, notices = []) => ({
  text: steps.map((step, i) => JSON.stringify({ step_index: i, status: "DONE", created_at: ago(5), ...step })).join("\n"),
  notices: notices.map(content => JSON.stringify({ content })),
});
const plan = (...calls) => ({ type: "PLANNER_RESPONSE", tool_calls: calls.map(([name, args = {}]) => ({ name, args })) });
const reply = content => ({ type: "PLANNER_RESPONSE", content });
const result = (extra = {}) => ({ type: "GENERIC", content: "ok", ...extra });
const background = [plan(["run_command", { toolSummary: '"Run tests"' }]),
  result({ status: "RUNNING", content: "Tool is running as a background task with task id: abc/task-3" }), reply("Started.")];

test("a session rests after a final reply or on the board, and works in between", () => {
  assert.equal(readLog(log([reply("Done.")])).resting, true);
  assert.equal(readLog(log([plan(["swarm_wait"]), result()])).resting, true);
  assert.equal(readLog(log([plan(["post_message"], ["swarm_wait"]), result()])).resting, false);
  assert.equal(readLog(log([plan(["swarm_wait"]), result(), { type: "SYSTEM_MESSAGE", content: "new post" }])).resting, false);
  const working = readLog(log([plan(["edit_file", { TargetFile: '"/a/b.js"' }])]));
  assert.deepEqual([working.resting, working.activity], [false, "Edit b.js"]);
});

test("a line still being written means work", () => {
  const torn = log([reply("Done.")]);
  torn.text += '\n{"step_ind';
  assert.equal(readLog(torn).resting, false);
});

test("a background command counts as work until it ends", () => {
  assert.deepEqual([readLog(log(background)).resting, readLog(log(background)).activity], [false, "Run tests"]);
  assert.equal(readLog(log(background, ['Task id "abc/task-3" finished'])).resting, true);
  const killed = [...background, plan(["manage_task", { Action: '"kill"', TaskId: '"task-3"' }]), result(), reply("Stopped.")];
  assert.equal(readLog(log(killed)).resting, true);
});

test("a swarm lists its members by urgency and leaves the coordinator out", () => {
  const member = (id, extra = {}) => ({ conversation_id: id, role: "worker", killed: false, ...extra });
  const conversation = {
    id: "c", title: "Coupons", plan: { tasks: { api: "Totals" } }, subagents: [],
    roster: { coordinator: member("c", { role: "coordinator" }), api: member("a"), ui: member("u"), old: member("o", { killed: true }), monitor: member("m"), quota: member("q"), stuck: member("s") },
    posts: [{ seq: 1, agent: "api", text: "hi" }],
  };
  const logs = new Map(Object.entries({
    a: log([plan(["run_command"])]), u: log([reply("Done.")]), m: log([plan(["run_command"])]),
    q: log([{ type: "ERROR_MESSAGE", status: "ERROR", error: "quota" }]), s: log([{ ...plan(["run_command"]), created_at: ago(900) }]),
  }).map(([id, raw]) => [id, readLog(raw)]));
  const tree = describe(conversation, logs, NOW);
  const [swarm] = tree.groups;
  assert.deepEqual(swarm.sessions.map(s => [s.name, s.state]),
    [["@quota", "failed"], ["@api", "working"], ["@monitor", "working"], ["@stuck", "stalled"], ["@ui", "waiting"], ["@old", "ended"]]);
  assert.deepEqual([tree.state, swarm.title, swarm.working, swarm.failed, swarm.total], ["failed", "Coupons", 1, 1, 5]);
});

test("a subagent has ended once it has replied, though its record stays alive", () => {
  const record = id => ({ conversationId: id, state: "SUBAGENT_STATE_ALIVE", subagentDescriptor: { role: id } });
  const conversation = { id: "c", title: "", roster: null, plan: null, posts: [], subagents: [record("one"), record("two")] };
  const logs = new Map([["one", readLog(log([reply("3 words.")]))], ["two", readLog(log([plan(["read_file"])]))]]);
  const tree = describe(conversation, logs, NOW);
  assert.deepEqual(tree.groups.map(g => g.kind), ["subagents"]);
  assert.deepEqual(tree.groups[0].sessions.map(s => [s.name, s.state]), [["two", "working"], ["one", "ended"]]);
  assert.equal(tree.swarm, false);
  assert.equal(describe({ ...conversation, subagents: [] }, logs, NOW), null);
});

test("a swarm and subagents stay apart, and only a worker's failure needs you", () => {
  const broken = readLog(log([{ type: "ERROR_MESSAGE", status: "ERROR", error: "quota" }]));
  const conversation = {
    id: "c", title: "T", plan: null, posts: [], roster: { api: { conversation_id: "a", role: "worker" } },
    subagents: [{ conversationId: "s", state: "SUBAGENT_STATE_ALIVE", subagentDescriptor: { role: "Research" } }],
  };
  const resting = readLog(log([reply("Done.")]));
  const tree = describe(conversation, new Map([["a", resting], ["s", broken]]), NOW);
  assert.deepEqual(tree.groups.map(g => [g.kind, g.state, g.sessions.map(s => s.name)]),
    [["swarm", "waiting", ["@api"]], ["subagents", "failed", ["Research"]]]);
  assert.equal(tree.state, "waiting");
  assert.equal(describe(conversation, new Map([["a", broken], ["s", resting]]), NOW).state, "failed");
});

test("the shell scripts read a conversation from disk", { skip: process.platform === "win32" }, () => {
  const home = mkdtempSync(join(tmpdir(), "agy swarm "));
  const write = (path, text) => {
    const file = join(home, ".gemini/antigravity-cli/brain", path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  };
  const sh = (script, ...args) => execFileSync("sh", ["-c", script, "sh", ...args], { env: { ...process.env, HOME: home } }).toString();
  const subagent = id => JSON.stringify({ conversationId: id, state: "SUBAGENT_STATE_ALIVE", subagentDescriptor: { role: "Helper" } });
  write("root-1/.system_generated/swarm/members.json", JSON.stringify({ title: "T", members: { api: { conversation_id: "api-1", role: "worker" } } }));
  write("root-1/.system_generated/swarm/board.jsonl", '{"seq":1,"agent":"api","text":"hi"}\n');
  write("root-1/.system_generated/subagents/api-1.json", subagent("api-1"));
  write("root-1/.system_generated/subagents/sub-1.json", subagent("sub-1"));
  write("api-1/.system_generated/logs/transcript.jsonl", `${log([reply("Done.")]).text}\n`);
  write("api-1/.system_generated/messages/m1.json", '{"content":"note"}');
  write("api-1/.system_generated/messages/undelivered/m1", "");

  const [conversation] = parseConversations(sh(READ_CONVERSATIONS, "root-1", "gone-1"));
  assert.equal(conversation.title, "T");
  assert.equal(conversation.posts.length, 1);
  assert.deepEqual(conversation.subagents.map(record => record.conversationId), ["sub-1"], "a worker isn't listed twice");
  assert.deepEqual(logsToRead(conversation), ["api-1", "sub-1"]);
  const logs = parseLogs(sh(READ_LOGS, "api-1"));
  assert.deepEqual(logs.get("api-1").notices, ['{"content":"note"}']);
  assert.deepEqual(transcript(logs.get("api-1").text).map(entry => [entry.kind, entry.text]), [["said", "Done."]]);
});
