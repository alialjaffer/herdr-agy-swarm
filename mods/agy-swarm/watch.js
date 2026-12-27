import { agents, checking, exec, hc, terminals, window } from "herdr";
import { READ_CONVERSATIONS, READ_LOGS, describe, logsToRead, parseConversations, parseLogs, readLog } from "./swarm.js";

const TICK = 3000;
// With nothing at work, the files are read every fifth tick.
const QUIET_TICKS = 5;
// A read that never settles must not stop the ones after it.
const READ_LIMIT = 60000;

const isAntigravity = a => a.app === "antigravity" || a.program?.key === "antigravity";
export const machineOf = address => address.includes("/") ? address.split("/")[0] : null;

async function script(source, args, on) {
  const result = await exec("sh", ["-c", source, "sh", ...args], { on, timeout: 15000 });
  if (result.code !== 0) throw new Error(result.stderr);
  return result.stdout;
}

export const readConversations = async (args, on) => parseConversations(await script(READ_CONVERSATIONS, args, on));
export const readLogs = async (ids, on) => ids.length ? parseLogs(await script(READ_LOGS, ids, on)) : new Map();

async function pidOf(address) {
  const known = terminals().find(terminal => terminal.address === address)?.foreground?.pid;
  if (known) return known;
  const result = await hc(["get", address, "--json"]);
  return result.code === 0 ? JSON.parse(result.stdout).foreground?.pid ?? null : null;
}

// Agent address -> what its Antigravity conversation runs, as describe() gives it.
export class Watch {
  constructor(cx) {
    this.found = new Map();
    this.logs = new Map();
    this.quiet = QUIET_TICKS;
    this.reading = 0;
    if (checking()) return;
    // Not from init itself: a read started there never settles when a layout loads the mod.
    cx.timer.after(100, cx => this.tick(cx));
    cx.timer.every(TICK, cx => this.tick(cx));
  }

  get(address) { return this.found.get(address); }

  tick(cx) {
    if (Date.now() - this.reading < READ_LIMIT || window()?.visible === false) return;
    const list = agents().filter(isAntigravity);
    const key = list.map(a => `${a.address}:${a.status}`).join();
    const busy = list.some(a => a.status === "working") || [...this.found.values()].some(tree => tree.working);
    if (!busy && key === this.key && ++this.quiet < QUIET_TICKS) return;
    this.key = key;
    this.quiet = 0;
    if (!list.length && !this.found.size) return;
    const started = this.reading = Date.now();
    cx.spawn(async cx => {
      try {
        const next = new Map();
        const keep = address => { if (this.found.has(address)) next.set(address, this.found.get(address)); };
        for (const machine of new Set(list.map(a => machineOf(a.address)))) {
          const addresses = list.map(a => a.address).filter(address => machineOf(address) === machine);
          try { await this.read(machine, addresses, next, keep); }
          catch (error) {
            // A machine that didn't answer keeps what it last showed.
            console.log("agy-swarm: read failed on", machine ?? "this computer", String(error));
            addresses.forEach(keep);
          }
        }
        const changed = JSON.stringify([...next]) !== JSON.stringify([...this.found]);
        this.found = next;
        if (changed) cx.notify();
      } finally { if (this.reading === started) this.reading = 0; }
    });
  }

  async read(machine, addresses, next, keep) {
    const byPid = new Map();
    for (const address of addresses) {
      const pid = await pidOf(address);
      if (pid) byPid.set(String(pid), address);
    }
    if (!byPid.size) return;
    const conversations = await readConversations([...byPid.keys()], machine);
    const raw = await readLogs(conversations.flatMap(logsToRead), machine);
    const logs = new Map([...raw].map(([id, log]) => [id, this.log(id, log)]));
    for (const id of this.logs.keys()) if (this.logs.get(id).machine === machine && !raw.has(id)) this.logs.delete(id);
    for (const [id] of raw) this.logs.get(id).machine = machine;
    for (const conversation of conversations) {
      const address = byPid.get(conversation.arg);
      // The roster was caught half written.
      if (conversation.torn) { keep(address); continue; }
      const tree = describe(conversation, logs, Date.now());
      if (tree) next.set(address, tree);
    }
  }

  // Most sessions are asleep, so most logs are the same as last time.
  log(id, raw) {
    const text = raw.text + raw.notices.join();
    const last = this.logs.get(id);
    if (last?.text === text) return last.log;
    const log = readLog(raw);
    this.logs.set(id, { text, log });
    return log;
  }
}
