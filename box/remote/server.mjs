import zlib from "node:zlib";
// Jack's always-on box. One process owns:
//   - the agent harness (DeepSeek Harness over stdio JSON-RPC), one conversation session per person
//   - the live page stream (assistant tokens -> page blocks + the spoken line, streamed to the app)
//   - Composio (web search, Gmail, Calendar, 500+ apps) behind deterministic tools
//   - approvals: anything that leaves the box (email, event, app writes) waits for a tap
//   - always-on tasks (harness scheduler) and the live feed (SSE) + Telegram bridge
//   - a fast decision model (vLLM-SR) that routes each request before the LLM starts
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DeepSeekHarness } from "@deepseek-ai/dsh-sdk-client";

const PORT = Number(process.env.PORT || 8787);
const HOME = "/home/user/jack";
const DATA = path.join(HOME, "data");
fs.mkdirSync(DATA, { recursive: true });
const WORK = "/home/user/work"; // the agent's own desk: its terminal and files live here
fs.mkdirSync(WORK, { recursive: true });
process.chdir(WORK);
// Secrets are written to env.json by the control plane after the box boots, so the snapshot image holds none.
const ENV_FILE = "/home/user/jack/env.json";
const CRED_FILE = "/home/user/.dsh/.credentials.yaml";
let SECRETS = [];
function loadEnv() {
  try {
    const j = JSON.parse(fs.readFileSync(ENV_FILE, "utf8"));
    Object.assign(process.env, j);
    fs.unlinkSync(ENV_FILE); // keys live only in this process's memory from here on
  } catch { /* not provisioned yet, or already loaded */ }
  SECRETS = Object.entries(process.env).filter(([k, v]) => /KEY|TOKEN|SECRET/.test(k) && v && v.length > 12).map(([, v]) => v);
  // the harness's credential store watches this file and picks keys up live, no restart needed.
  // Update only our refs: the harness keeps its own records in this file. The Sarvam route goes through
  // this server's local relay, which holds the real key, so the harness only gets a placeholder for it.
  setCred("OPENROUTER_API_KEY", process.env.OPENROUTER_API_KEY);
  setCred("JACK_RELAY_KEY", "local-relay");
}
function setCred(name, value) {
  if (!value) return;
  fs.mkdirSync(path.dirname(CRED_FILE), { recursive: true });
  let y = "";
  try { y = fs.readFileSync(CRED_FILE, "utf8"); } catch { /* new file */ }
  const line = `  ${name}: ${value}`, re = new RegExp(`^\\s+${name}:.*$`, "m");
  if (!y.trim()) y = `version: 1\nrefs:\n${line}\n`;
  else if (re.test(y)) y = y.replace(re, line);
  else if (/^refs:\s*$/m.test(y)) y = y.replace(/^refs:\s*$/m, `refs:\n${line}`);
  else y = y.trimEnd() + `\nrefs:\n${line}\n`;
  fs.writeFileSync(CRED_FILE, y, { mode: 0o600 });
}
loadEnv();
let COMPOSIO, VSR, SARVAM, TG, MODELS, PROVIDER, TURSO_URL, TURSO_TOKEN;
function readKeys() {
  TURSO_URL = process.env.TURSO_URL; TURSO_TOKEN = process.env.TURSO_TOKEN;
  COMPOSIO = process.env.COMPOSIO_API_KEY;
  VSR = process.env.VLLM_SR_API_KEY;
  SARVAM = process.env.SARVAM_API_KEY;
  TG = process.env.TELEGRAM_BOT_TOKEN || "";
  // "provider@model", tried in order; a failed turn moves to the next. Sarvam 105B first: measured 0.4 s to a tool
  // call and 0.7 s for a whole page, against ~49 s to the first word on the free OpenRouter model (26 Nov).
  MODELS = (process.env.JACK_MODELS || "sarvam@sarvam-105b,openrouter@nvidia/nemotron-3-ultra-550b-a55b:free,openrouter@nvidia/nemotron-3.5-super-vl:free").split(",").filter(Boolean)
    .map((m) => (m.includes("@") ? m : `${process.env.JACK_PROVIDER || "openrouter"}@${m}`));
  // no key filter: the harness starts inside the snapshot before keys arrive, and the relay reads the key per request
  PROVIDER = process.env.JACK_PROVIDER || "openrouter";
}
readKeys();
// provisioning is one file write: pick up env.json as soon as it lands
setInterval(() => {
  if (!fs.existsSync(ENV_FILE)) return;
  loadEnv(); readKeys();
  log("keys provisioned");
  if (TG && !tgRunning) telegramLoop();
}, 500);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const uid = (p) => p + crypto.randomBytes(4).toString("hex");

// ------------------------------------------------------------------ state (persisted)
const STATE_FILE = path.join(DATA, "state.json");
let S = { users: {}, tasks: {}, cards: {}, sessions: {}, tg: {} };
try { S = { ...S, ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) }; } catch { /* first boot */ }
for (const t of Object.values(S.tasks)) t.running = false; // a check cut off by a restart must not block its task forever
let saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => fs.writeFileSync(STATE_FILE, JSON.stringify(S)), 300); };
function user(id) {
  if (!S.users[id]) S.users[id] = { id, profile: {}, memory: [], session: null, notes: [], created: Date.now() };
  return S.users[id];
}
let lastUser = null; // single-tenant fallback for scheduled runs that cannot be mapped

// ------------------------------------------------------------------ live feed (SSE)
const feeds = new Map(); // user -> Set<res>
function push(u, msg) {
  for (const res of feeds.get(u) || []) res.write(`data: ${JSON.stringify(msg)}\n\n`);
}

// ------------------------------------------------------------------ Composio (MCP Tool Router)
let rpcSeq = 0;
async function mcp(name, args) {
  const r = await fetch("https://connect.composio.dev/mcp", {
    method: "POST",
    headers: { "x-consumer-api-key": COMPOSIO, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcSeq, method: "tools/call", params: { name, arguments: args } }),
    signal: AbortSignal.timeout(25000),
  });
  const text = await r.text();
  const m = [...text.matchAll(/^data: (.*)$/gm)].map((x) => x[1]);
  const d = JSON.parse(m.length ? m[m.length - 1] : text);
  if (d.error) throw new Error(d.error.message || "composio error");
  const txt = (d.result?.content || []).map((c) => c.text || "").join("\n");
  try { return JSON.parse(txt); } catch { return txt; }
}
async function runTool(slug, args) {
  const r = await mcp("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: slug, arguments: args }], thought: "Jack runs one tool", sync_response_to_workbench: false });
  const res = r?.data?.results?.[0] || r?.data?.data?.results?.[0] || r;
  return res;
}
function resultData(res) {
  return res?.response?.data ?? res?.data ?? res?.response ?? res;
}
const connCache = { at: 0, active: new Set() };
async function connections(force = false) {
  if (!force && Date.now() - connCache.at < 20000) return connCache.active;
  try {
    const apps = ["gmail", "googlecalendar", "slack", "notion", "googledrive", "googlesheets", "github", "spotify"];
    const r = await mcp("COMPOSIO_MANAGE_CONNECTIONS", { toolkits: apps.map((name) => ({ name, action: "list" })) });
    const results = r?.data?.results || {};
    const active = new Set();
    for (const [k, v] of Object.entries(results)) if ((v.accounts || []).some((a) => String(a.status).toUpperCase() === "ACTIVE")) active.add(k);
    connCache.at = Date.now();
    connCache.active = active;
  } catch (e) { log("connections", e.message); }
  return connCache.active;
}

// ------------------------------------------------------------------ decision-first always-on tasks
function nextRun(t, from = Date.now()) {
  if (t.daily_at) {
    const [hh, mm] = t.daily_at.split(":").map(Number);
    const ist = new Date(from + 5.5 * 3600e3);
    let at = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), hh || 9, mm || 0) - 5.5 * 3600e3;
    if (at <= from) at += 864e5;
    return at;
  }
  return from + Math.max(120_000, t.every_ms || 864e5);
}
function dbTask(t) { dbWrite("insert or replace into tasks (id, user, title, goal, schedule, check_spec, status, runs, woke, created, updated) values (?,?,?,?,?,?,?,?,?,?,?)", [t.id, t.user, t.title, t.goal, t.schedule, t.check || null, t.status, t.runs || 0, t.woke || 0, t.created, Date.now()]); }
function logTask(t, text, notifyToo = false) {
  const entry = { when: ist(Date.now()), at: Date.now(), text: tidy(String(text)).slice(0, 300) };
  dbWrite("insert into task_log (task, user, at, text) values (?,?,?,?)", [t.id, t.user, entry.at, entry.text]); dbTask(t);
  t.log.push(entry);
  if (t.log.length > 50) t.log = t.log.slice(-50);
  save();
  push(t.user, { kind: "task", id: t.id, log: t.log, status: t.status, last: entry.text });
  if (notifyToo) notify(t.user, `${t.emoji} ${t.title}: ${entry.text}`).catch(() => {});
}
async function runTaskCheck(t) {
  const u = S.users[t.user];
  if (!u) return;
  t.running = true; t.next = nextRun(t); t.runs = (t.runs || 0) + 1; save();
  try {
    const res = await runTool("PARALLEL_SEARCH_WEB", { search_queries: [t.check.query], objective: t.check.condition, mode: "fast", max_chars_total: 5000 });
    const d0 = resultData(res);
    const list = d0?.results || d0?.data?.results || [];
    const evidence = (Array.isArray(list) ? list : []).slice(0, 5).map((r, i) => `[${i + 1}] ${r.title || ""} ${r.url || ""}\n${(r.excerpts || [r.excerpt || r.content || ""]).join(" ").slice(0, 600)}`).join("\n\n");
    const lastLine = t.log[t.log.length - 1]?.text || "nothing yet";
    const d = evidence ? await decide(`Always-on task for ${u.profile?.name || "the person"}: ${t.goal}\nLast update on the card: ${lastLine}\nFresh web results at ${ist(Date.now())}:\n${evidence}`, {
      met: { type: "choice", instructions: `Answer from the fresh results only: ${t.check.condition}`, criteria: { yes: "Yes, true now", no: "No, not yet", unclear: "The results do not say" } },
      changed: { type: "choice", instructions: `Compared with the last update ("${lastLine}"), do the fresh results show a change worth telling them?`, criteria: { changed: "Something meaningful changed", same: "Nothing meaningful changed" } },
    }, "vllm-sr/d3-ultra", 8000) : null;
    const met = d?.met, ch = d?.changed;
    const quiet = met?.choice === "no" && met.confidence >= 0.75 && ch?.choice === "same" && ch.confidence >= 0.7;
    recordDecision(u, { kind: "task check", model: "ultra", subject: t.title, question: t.check.condition, choice: met ? `${met.choice}; ${ch?.choice || "?"}` : "no answer", confidence: met?.confidence,
      outcome: quiet ? "nothing new, the big model was not woken" : !d ? "quick model had no answer, woke the big model" : "woke the big model to verify and report" });
    if (quiet) { logTask(t, `Not yet, nothing new. Quick check, ${Math.round(met.confidence * 100)}% sure.`); return; }
    await wakeForTask(t, u, met, ch, evidence);
  } catch (e) { log("task check", t.id, e.message); }
  finally { t.running = false; save(); }
}
async function wakeForTask(t, u, met, ch, evidence) {
  const holder = holderFor(u);
  if (!t.session && !holder.session) { holder.session = `session-${crypto.randomUUID().replace(/-/g, "")}`; S.sessions[holder.session] = u.id; save(); }
  const sid = t.session || holder.session;
  if (!sid || active.has(sid) || busy.has(u.id)) { t.next = Date.now() + 60_000; return; } // they're mid-chat: retry in a minute
  busy.add(u.id);
  t.woke = (t.woke || 0) + 1;
  try {
    const h = await getHarness();
    const verdict = met ? `answered "${met.choice}" (${Math.round(met.confidence * 100)}% sure)${ch ? `, change: "${ch.choice}" (${Math.round(ch.confidence * 100)}%)` : ""}` : "had no answer";
    const prompt = `${contextHeader(u, null, await connections())}\n\n[Always-on task ${t.id}: ${t.title}]\nGoal: ${t.goal}\nThe quick decision model checked "${t.check.condition}" and ${verdict}. Fresh results:\n${evidence || "(search returned nothing)"}\n\nVerify from these results; search again only if they are not enough. Then call task_update with task_id "${t.id}" and one short line with real numbers. If the condition is met, set notify true. If the goal is fully reached, set status "done". Do not write a page or ask questions.`;
    await Promise.race([new Promise((_, rej) => setTimeout(() => rej(new Error("task deadline")), 90_000)), (await openSession(h, t.session ? { get session() { return t.session; }, set session(v) { t.session = v; } } : holder)).run(prompt, { timeZone: "Asia/Kolkata", onNotification: toolRecorder(u, `task:${t.id}`, sid) })]);
  } catch (e) { log("task wake", t.id, e.message); }
  finally { busy.delete(u.id); }
}
setInterval(() => {
  for (const t of Object.values(S.tasks)) if (t.check && t.status === "active" && !t.running && (t.next || 0) <= Date.now()) runTaskCheck(t);
}, 20_000);

// ------------------------------------------------------------------ fast decisions (vLLM-SR)
async function decide(state, questions, model = "vllm-sr/d3-flash", timeoutMs = 2500) {
  if (!VSR) return null;
  try {
    const r = await fetch("https://app.vllm-sr.ai/v1/systemone", {
      method: "POST",
      headers: { authorization: `Bearer ${VSR}`, "content-type": "application/json" },
      body: JSON.stringify({ model, state, questions }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    return (await r.json()).answers;
  } catch { return null; }
}
// ------------------------------------------------------------------ database (Turso, hosted SQLite)
// Everything that happens is also written to one shared database, so a person's history, tool calls, decisions,
// cards, memory and tasks outlive any box. Writes are queued and sent in batches; the box never waits on them.
const SCHEMA = [
  `create table if not exists people (id text primary key, name text, city text, profile text, created integer, updated integer)`,
  `create table if not exists chats (id text primary key, user text, title text, pages text, created integer, updated integer)`,
  `create table if not exists turns (id text primary key, chat text, user text, at integer, question text, lede text, blocks text, ms integer, model text, route text)`,
  `create table if not exists tool_calls (id integer primary key autoincrement, user text, chat text, session text, at integer, tool text, args text, result text, ms integer)`,
  `create table if not exists decisions (id integer primary key autoincrement, user text, at integer, kind text, model text, subject text, question text, choice text, confidence integer, outcome text)`,
  `create table if not exists cards (id text primary key, user text, kind text, status text, data text, result text, created integer, updated integer)`,
  `create table if not exists memory (id integer primary key autoincrement, user text, at integer, fact text, forgotten integer default 0)`,
  `create table if not exists tasks (id text primary key, user text, title text, goal text, schedule text, check_spec text, status text, runs integer, woke integer, created integer, updated integer)`,
  `create table if not exists task_log (id integer primary key autoincrement, task text, user text, at integer, text text)`,
  `create table if not exists voice_metrics (id integer primary key autoincrement, user text, chat text, at integer, q text, ack_text integer, ack_sound integer, say_text integer, say_sound integer, page integer, done integer, device text)`,
  `create table if not exists voice_events (id integer primary key autoincrement, user text, chat text, at integer, question text, idx integer, text text, kind text, path text, queued integer, synth_start integer, first_audio integer, synth_end integer, play_at integer, dur integer, pieces integer, cut integer, stopped integer, error text)`,
  `create index if not exists turns_user on turns(user, at)`, `create index if not exists tools_user on tool_calls(user, at)`,
  `create index if not exists dec_user on decisions(user, at)`, `create index if not exists chats_user on chats(user, updated)`,
];
const dbQueue = [];
let dbReady = false, dbFlushing = false;
const arg = (v) => v == null ? { type: "null" } : typeof v === "number" ? (Number.isInteger(v) ? { type: "integer", value: String(v) } : { type: "float", value: v }) : { type: "text", value: typeof v === "string" ? v : JSON.stringify(v) };
async function dbPipeline(stmts) {
  const r = await fetch(`${TURSO_URL}/v2/pipeline`, {
    method: "POST", headers: { authorization: `Bearer ${TURSO_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ requests: [...stmts.map(([sql, args]) => ({ type: "execute", stmt: { sql, args: (args || []).map(arg) } })), { type: "close" }] }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`turso ${r.status}`);
  const j = await r.json();
  const bad = (j.results || []).find((x) => x.type === "error");
  if (bad) throw new Error(`turso: ${bad.error?.message}`);
  return (j.results || []).map((x) => x.response?.result);
}
function dbWrite(sql, args) { if (TURSO_URL) { dbQueue.push([sql, args]); if (dbQueue.length > 5000) dbQueue.splice(0, 1000); } }
async function dbFlush() {
  if (!TURSO_URL || dbFlushing || !dbQueue.length) return;
  dbFlushing = true;
  try {
    if (!dbReady) {
      await dbPipeline(SCHEMA.map((q) => [q]));
      await dbPipeline([["alter table turns add column say text"]]).catch(() => {}); // added later; fails harmlessly once it exists
      dbReady = true;
    }
    const batch = dbQueue.splice(0, 200);
    try { await dbPipeline(batch); } catch (e) { dbQueue.unshift(...batch); throw e; }
  } catch (e) { log("db", e.message); } finally { dbFlushing = false; }
}
// one time per box: copy what it already holds (from before the database existed) into it
function dbBackfill() {
  if (!TURSO_URL || S.dbBackfilled) return;
  S.dbBackfilled = Date.now();
  for (const u of Object.values(S.users)) {
    u.hydrated = true;
    if (u.profile?.name) dbWrite("insert or ignore into people (id, name, city, profile, created, updated) values (?,?,?,?,?,?)", [u.id, u.profile.name, u.profile.city || null, u.profile, u.created || Date.now(), Date.now()]);
    for (const f of u.memory || []) dbWrite("insert into memory (user, at, fact) values (?,?,?)", [u.id, u.created || Date.now(), f]);
    for (const d of u.decisions || []) dbWrite("insert into decisions (user, at, kind, model, subject, question, choice, confidence, outcome) values (?,?,?,?,?,?,?,?,?)", [u.id, d.at, d.kind, d.model, d.subject || null, d.question, String(d.choice), d.confidence ?? null, d.outcome || null]);
  }
  for (const [uid_, mine] of Object.entries(S.threads || {})) for (const c of Object.values(mine)) {
    const first = (c.pages?.[0]?.blocks || []).find((x) => x.type === "lede")?.text || c.pages?.[0]?.q || "";
    dbWrite("insert or ignore into chats (id, user, title, pages, created, updated) values (?,?,?,?,?,?)", [`${uid_}:${c.id}`, uid_, String(first).replace(/\*\*/g, "").slice(0, 200), clip(c.pages, 900000), c.at, c.updated || c.at]);
  }
  for (const c of Object.values(S.cards)) if (c.kind !== "connect") dbWrite("insert or ignore into cards (id, user, kind, status, data, result, created, updated) values (?,?,?,?,?,?,?,?)", [c.id, c.user, c.kind, c.status, clip(c, 8000), c.result || null, c.created, Date.now()]);
  for (const t of Object.values(S.tasks)) { dbTask(t); for (const l of t.log || []) dbWrite("insert into task_log (task, user, at, text) values (?,?,?,?)", [t.id, t.user, l.at || t.created, l.text]); }
  save();
  log("database backfill queued", dbQueue.length, "rows");
}
setInterval(() => { dbBackfill(); dbFlush(); }, 1000);
// reads: rows as plain objects
async function dbRead(sql, args) {
  if (!TURSO_URL) return null;
  try {
    if (!dbReady) { await dbPipeline(SCHEMA.map((q) => [q])); dbReady = true; }
    const [res] = await dbPipeline([[sql, args]]);
    const cols = res.cols.map((c) => c.name);
    return res.rows.map((r) => Object.fromEntries(r.map((v, i) => [cols[i], v.type === "integer" ? Number(v.value) : v.type === "null" ? null : v.value])));
  } catch (e) { log("db read", e.message); return null; }
}
// A box meeting a person it has nothing local for (a new or replaced box) restores them from the database first:
// memory, chats, decisions, cards and decision-first watches. Everything after that reads locally as before.
const hydrating = new Map();
function hydrate(id) {
  // only a box that checks a signed per-person token may restore anyone: the shared overflow box has no sign-in,
  // so restoring there would let anyone who knows an id read that person's history
  if (!TURSO_URL || !id || !process.env.JACK_SECRET) return Promise.resolve();
  const u = S.users[id];
  if (u?.hydrated) return Promise.resolve();
  if (!hydrating.has(id)) hydrating.set(id, (async () => {
    const [mem, chats, decs, cards, tasks, tlog] = await Promise.all([
      dbRead("select fact from memory where user = ? and forgotten = 0 order by at", [id]),
      dbRead("select id, pages, created, updated from chats where user = ? order by updated desc limit 60", [id]),
      dbRead("select * from decisions where user = ? order by at desc limit 80", [id]),
      dbRead("select * from cards where user = ? order by created desc limit 80", [id]),
      dbRead("select * from tasks where user = ? order by created desc limit 20", [id]),
      dbRead("select task, at, text from task_log where user = ? order by at desc limit 400", [id]),
    ]);
    if (mem === null) return; // database unreachable: try again next time
    const me = user(id);
    if (!me.memory.length && mem.length) me.memory = mem.map((m) => m.fact);
    if (!(me.decisions || []).length && decs?.length) me.decisions = decs.reverse().map((d) => ({ ...d, seen: true }));
    S.threads ||= {};
    const mine = (S.threads[id] ||= {});
    for (const c of chats || []) { const cid = String(c.id).split(":").slice(1).join(":"); if (!mine[cid]) { try { mine[cid] = { id: cid, at: c.created, updated: c.updated, pages: JSON.parse(c.pages) }; } catch { /* clipped */ } } }
    for (const c of cards || []) if (!S.cards[c.id]) { try { S.cards[c.id] = { ...JSON.parse(c.data), id: c.id, user: id, status: c.status, result: c.result, created: c.created }; } catch { /* clipped */ } }
    for (const t of tasks || []) if (!S.tasks[t.id]) {
      let check = null; try { check = t.check_spec ? JSON.parse(t.check_spec) : null; } catch { /* none */ }
      const log = (tlog || []).filter((l) => l.task === t.id).reverse().map((l) => ({ when: ist(l.at), at: l.at, text: l.text }));
      S.tasks[t.id] = { id: t.id, user: id, title: t.title, goal: t.goal, schedule: t.schedule, emoji: "🔁", status: check ? t.status : "done", log, created: t.created, runs: t.runs, woke: t.woke, check,
        every_ms: /Every (\d+) min/.test(t.schedule || "") ? Number(RegExp.$1) * 60_000 : 864e5, daily_at: (/Every day at (\d\d:\d\d)/.exec(t.schedule || "") || [])[1] || null, next: Date.now() + 60_000 };
    }
    me.hydrated = true;
    save();
    log(`restored ${id} from the database: ${me.memory.length} facts, ${Object.keys(mine).length} chats, ${(decs || []).length} decisions`);
  })().catch((e) => log("hydrate", e.message)).finally(() => hydrating.delete(id)));
  return hydrating.get(id);
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
const clip = (v, n) => { const t = typeof v === "string" ? v : JSON.stringify(v ?? null); return t.length > n ? t.slice(0, n) + "…" : t; };

// every tool the model calls (Jack's own and the harness's built-ins like bash), with its inputs, result and time
function toolRecorder(u, chat, sid) {
  const open = new Map();
  return (n) => {
    const ev = n.params?.event;
    if (n.method !== "session.event" || !ev) return;
    if (ev.type === "tool/call") open.set(ev.data?.callId, { tool: ev.data?.call?.name || ev.data?.name, args: ev.data?.arguments ?? ev.data?.call?.arguments, at: Date.now() });
    else if (ev.type === "tool/result") {
      const id = ev.data?.message?.toolCallId || ev.data?.callId, c = open.get(id);
      if (!c) return;
      open.delete(id);
      const out = (ev.data?.message?.content || []).map((x) => x.text || x.output || "").join("\n") || ev.data;
      dbWrite("insert into tool_calls (user, chat, session, at, tool, args, result, ms) values (?,?,?,?,?,?,?,?)", [u.id, chat, sid, c.at, c.tool, clip(c.args, 4000), clip(out, 3000), Date.now() - c.at]);
    }
  };
}

// Every decision a quick model makes is logged per person and written into the next turn's context, which the
// harness keeps as a durable message in the session history: the big model always knows what was decided and why.
function recordDecision(u, d) {
  if (!u) return;
  u.decisions ||= [];
  const pct = d.confidence != null ? Math.round(d.confidence * 100) : null;
  u.decisions.push({ at: Date.now(), seen: !!d.seen, ...d, confidence: pct });
  dbWrite("insert into decisions (user, at, kind, model, subject, question, choice, confidence, outcome) values (?,?,?,?,?,?,?,?,?)", [u.id, Date.now(), d.kind, d.model, d.subject || null, d.question, String(d.choice), pct, d.outcome || null]);
  if (u.decisions.length > 80) u.decisions = u.decisions.slice(-80);
  save();
  push(u.id, { kind: "decision", decision: u.decisions[u.decisions.length - 1] });
}
const ist = (t) => new Date(t).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const ROUTE_STATUS = { chat: "Thinking", web: "Searching the web", inbox: "Checking your inbox", calendar: "Looking at your calendar", act: "On it", task: "Setting that up" };

// ------------------------------------------------------------------ images for cards (Monogram-style photos)
const imgCache = new Map();
// Words that say nothing about WHICH place or product this is.
const GENERIC = new Set("the a an and of in at on for by with to from best top good new old near me restaurant restaurants cafe hotel shop store bar kitchen house food foods biryani hyderabad bangalore bengaluru mumbai delhi chennai pune kolkata india indian hills road nagar colony banjara jubilee gachibowli kondapur madhapur city centre center branch plumber plumbers service services pvt ltd limited co company".split(" "));
const words = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9\u0900-\u097f ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !GENERIC.has(w));
const isImage = (u) => /^https:\/\//.test(u) && (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(u) || /img\.|images?\.|media\.|cdn|lh3\.|googleusercontent|cloudinary|imgix/i.test(u)) && !/zomato\.com\/[a-z]+\/[a-z0-9-]+$/i.test(u);
// A photo only when the result is clearly about THIS item: a wrong photo is worse than none.
async function imageFor(q, title) {
  const key = q + "|" + title;
  if (imgCache.has(key)) return imgCache.get(key);
  const p = (async () => {
    try {
      const res = await runTool("PARALLEL_IMAGE_SEARCH", { search_queries: [q], mode: "fast" });
      const d = resultData(res);
      const list = Array.isArray(d?.results) ? d.results : [];
      const need = words(title);
      if (!need.length) return null;
      let best = null, bestScore = 0;
      for (const r of list) {
        const u = r.image_url || r.url;
        if (!isImage(u)) continue;
        const have = new Set(words(r.title + " " + (r.source_page_url || "")));
        const score = need.filter((w) => have.has(w)).length / need.length;
        if (score > bestScore) { best = u; bestScore = score; }
      }
      return bestScore >= 0.5 ? best : null;
    } catch { return null; }
  })();
  imgCache.set(key, p);
  return p;
}

// ------------------------------------------------------------------ the page stream: tokens -> blocks
// The model writes JSON Lines. We emit each finished line as a block, and stream the "say" line's text
// while it is still being written so the voice can start on the first sentence.
// House style: no em or en dashes in anything the person reads.
// "What next" may only offer what Jack can do: rewrite or drop calls, orders, payments, navigation.
function doable(items) {
  const out = [];
  for (let t of items || []) {
    t = String(t);
    const m = t.match(/^(?:call|phone|ring)\s+(.+?)(?:\s+(?:to|for)\s+(.*))?$/i);
    if (m) { out.push(`Draft a message to ${m[1]}${m[2] ? ` about ${m[2]}` : ""}`); continue; }
    if (/^(order|pay|buy|navigate|get directions|open (maps|swiggy|zomato))|via whatsapp|on swiggy|on zomato|on maps/i.test(t)) continue;
    out.push(t);
  }
  for (const extra of ["Remind me about this at 7 PM", "Keep an eye on this for me"]) if (out.length < 3) out.push(extra);
  return out.slice(0, 4);
}

function tidy(v) {
  if (typeof v === "string") { for (const sec of SECRETS) if (v.includes(sec)) v = v.split(sec).join("•••"); }
  if (typeof v === "string") return v.replace(/\s*[—–]\s*/g, (m, off, str) => (/\d$/.test(str.slice(0, off)) && /^\d/.test(str.slice(off + m.length)) ? "-" : ", "));
  if (Array.isArray(v)) return v.map(tidy);
  if (v && typeof v === "object") { for (const k of Object.keys(v)) v[k] = tidy(v[k]); return v; }
  return v;
}

class PageParser {
  // Streaming scanner over the model's text. Emits every top-level JSON object as soon as it closes,
  // with or without newlines between objects, and splits objects a weak model glued together
  // ({"type":"a",...,"type":"b",...}). The "say" object's text is streamed while it is being written.
  constructor(emit) { this.emit = emit; this.reset(); }
  reset() { this.obj = ""; this.depth = 0; this.stack = []; this.nl = -1; this.nlStack = null; this.inStr = false; this.esc = false; this.typeSeen = false; this.isSay = null; this.saySent = 0; }
  push(text) { for (const ch of text) this.ch(ch); this.sayProgress(); }
  ch(c) {
    if (this.depth === 0) {
      if (c === "{") { this.obj = "{"; this.depth = 1; this.stack = ["{"]; this.nl = -1; this.typeSeen = false; this.isSay = null; this.saySent = 0; }
      return;
    }
    this.obj += c;
    // An object left unclosed at the end of a line, followed by a new {"type" line: the model forgot its closing
    // brackets (Sarvam did, losing a table and the follow-ups). Close what was open, keep it, start on the new line.
    if (!this.inStr && c === "\n") { this.nl = this.obj.length; this.nlStack = [...this.stack]; }
    else if (this.nl >= 0) {
      const tail = this.obj.slice(this.nl);
      if (/^\s*\{\s*"type"\s*:/.test(tail)) {
        const head = this.obj.slice(0, this.nl).replace(/[,\s]+$/, "");
        const closers = this.nlStack.slice().reverse().map((o) => (o === "{" ? "}" : "]")).join("");
        const restText = tail.replace(/^\s*/, "");
        this.finish(head + closers);
        this.depth = 0; this.stack = []; this.nl = -1; this.obj = ""; this.inStr = false; this.esc = false;
        for (const ch of restText) this.ch(ch);
        return;
      }
      if (!'{"type":'.startsWith(tail.replace(/\s+/g, ""))) this.nl = -1; // the new line is not a new block
    }
    if (this.obj.length > 16000) { this.depth = 0; this.inStr = false; this.obj = ""; return; } // runaway object: drop, resync at next "{"
    if (this.inStr) {
      if (this.esc) this.esc = false;
      else if (c === "\\") this.esc = true;
      else if (c === '"') this.inStr = false;
      return;
    }
    if (c === '"') { this.inStr = true; return; }
    if (c === ":" && this.depth === 1) {
      const m = /"([a-z_]+)"\s*:$/.exec(this.obj);
      if (m && m[1] === "type") {
        if (this.typeSeen) {
          const head = this.obj.slice(0, this.obj.length - m[0].length).replace(/,\s*$/, "");
          this.finish(head + "}");
          this.obj = "{" + m[0]; this.depth = 1; this.stack = ["{"]; this.nl = -1; this.typeSeen = true; this.isSay = null; this.saySent = 0;
          return;
        }
        this.typeSeen = true;
      }
      return;
    }
    if (c === "{" || c === "[") { this.depth++; this.stack.push(c); }
    else if (c === "}" || c === "]") {
      this.depth--; this.stack.pop();
      if (this.depth === 0) { this.finish(this.obj); this.obj = ""; this.nl = -1; }
    }
  }
  sayProgress() {
    if (this.depth === 0 || !this.obj) return;
    if (this.isSay === null) {
      const t = /^\{\s*"type"\s*:\s*"(\w+)"/.exec(this.obj);
      if (!t) return;
      this.isSay = t[1] === "say";
    }
    if (!this.isSay) return;
    if (!this.langSent) { const l = /"lang"\s*:\s*"(\w+)"/.exec(this.obj); if (l) { this.langSent = true; this.emit({ ev: "say_lang", lang: l[1] === "en" ? "en" : "hi" }); } }
    const m = /"text"\s*:\s*"/.exec(this.obj);
    if (!m) return;
    let out = "", esc = false;
    const rest = this.obj.slice(m.index + m[0].length);
    for (let i = 0; i < rest.length; i++) {
      const ch = rest[i];
      if (esc) {
        esc = false;
        if (ch === "u") { const hex = rest.slice(i + 1, i + 5); if (hex.length < 4) break; out += String.fromCharCode(parseInt(hex, 16)); i += 4; }
        else out += ch === "n" ? " " : ch;
        continue;
      }
      if (ch === "\\") { esc = true; continue; }
      if (ch === '"') break;
      out += ch;
    }
    if (out.length > this.saySent) { this.emit({ ev: "say", text: out.slice(this.saySent) }); this.saySent = out.length; }
  }
  finish(raw) {
    let b;
    try { b = JSON.parse(raw); } catch {
      try { b = JSON.parse(raw.replace(/,\s*([}\]])/g, "$1")); } catch { return; }
    }
    if (!b || typeof b !== "object" || !b.type) return;
    b = tidy(b);
    if (b.type === "next") b.items = doable(b.items);
    if (b.type === "say") {
      if (!this.langSent) this.emit({ ev: "say_lang", lang: b.lang === "en" || (!b.lang && b.text && !/[\u0900-\u0D7F]/.test(b.text)) ? "en" : "hi" });
      if (this.saySent === 0 && b.text) this.emit({ ev: "say", text: b.text });
      this.emit({ ev: "say_end" });
      this.saySent = 0; this.langSent = false;
      return;
    }
    this.emit({ ev: "block", block: b });
  }
  end() { this.obj = ""; this.depth = 0; this.stack = []; this.nl = -1; }
}

const active = new Map(); // sessionId -> { emit, parser, user, attempt }

// ------------------------------------------------------------------ the harness
const PROMPT = fs.readFileSync(path.join(HOME, "JACK.md"), "utf8");
let harness = null, modelIx = 0;
// A chat's session lives on disk across server restarts. A fresh harness must REOPEN it (resumeSession); asking for it
// as new fails with "session already exists", which is what broke chats after every restart (26 Nov, 10:02).
let openSessions = new Map(), sessionsOf = null;
const SESSION_DIR = "/home/user/.dsh/sessions/--home-user-work--";
async function openSession(h, holder) {
  if (sessionsOf !== h) { openSessions = new Map(); sessionsOf = h; }
  const sid = holder.session;
  if (openSessions.has(sid)) return openSessions.get(sid);
  let s = null;
  if (fs.existsSync(path.join(SESSION_DIR, sid))) {
    try { s = await h.resumeSession(sid); } catch (e) {
      log("resume failed, starting a fresh session", sid, e.message);
      holder.session = `session-${crypto.randomUUID().replace(/-/g, "")}`; save();
      S.sessions[holder.session] = S.sessions[sid];
      s = h.session(holder.session);
      openSessions.set(holder.session, s);
      return s;
    }
  } else s = h.session(sid);
  openSessions.set(sid, s);
  return s;
}
async function getHarness() {
  if (harness) return harness;
  harness = new DeepSeekHarness({
    profile: "sdk",
    dshHome: "/home/user/.dsh",
    patches: [path.join(HOME, "jack.cordis.yml")],
    provider: MODELS[modelIx % MODELS.length].split("@")[0],
    model: MODELS[modelIx % MODELS.length].split("@").slice(1).join("@"),
    maxTokens: 6000,
    // hidden reasoning costs ~3-5 s before the first word; Jack runs with it off unless JACK_REASONING says otherwise
    reasoningEffort: process.env.JACK_REASONING || "off",
    initializeTimeoutMs: 60000,
    env: { ...process.env, JACK_BOX_INTERNAL: `http://127.0.0.1:${PORT}` },
  });
  await harness.start();
  log("harness up", MODELS[modelIx % MODELS.length]);
  return harness;
}

function contextHeader(u, route, conns) {
  const now = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" });
  const p = u.profile || {};
  const lines = [
    `[Context, not from the person]`,
    `Now: ${now} (India). Person: ${p.name || "unknown"}${p.city ? `, ${p.city}` : ""}${p.email ? `, ${p.email}` : ""}.`,
    `Connected apps: ${[...conns].join(", ") || "none yet"}.`,
  ];
  if (u.memory.length) lines.push(`What you remember about them: ${u.memory.slice(-25).join(" | ")}`);
  if (u.notes.length) { lines.push(`Since last time: ${u.notes.join(" | ")}`); u.notes = []; }
  const fresh = (u.decisions || []).filter((d) => !d.seen);
  if (fresh.length) {
    lines.push(`Decisions the quick decision models made for them since you last spoke (they ran without you; trust them unless something looks off):`);
    for (const d of fresh.slice(-12)) lines.push(`- ${ist(d.at)} · ${d.kind}${d.subject ? ` · ${d.subject}` : ""}: asked "${d.question}" -> ${d.choice}${d.confidence != null ? ` (${d.confidence}% sure)` : ""}${d.outcome ? `; ${d.outcome}` : ""}`);
    for (const d of fresh) d.seen = true;
    save();
  }
  if (route) lines.push(`Router hint: ${route}.`);
  lines.push(`[End context]`);
  return lines.join("\n");
}

// ------------------------------------------------------------------ tools (called by the harness plugin)
async function tool(name, args, session) {
  const uidOf = S.sessions[session] || lastUser;
  const u = uidOf ? user(uidOf) : null;
  const st = active.get(session);
  const status = (text) => st?.emit({ ev: "status", text });
  const card = (c) => {
    if (c.kind === "connect" && st) {
      const key = (c.apps || []).map((a) => a.app).join(",");
      st.connectShown ||= new Set();
      if (st.connectShown.has(key)) return "already-shown";
      st.connectShown.add(key);
    }
    const id = c.id || uid("C-");
    S.cards[id] = { ...c, id, user: u?.id, created: Date.now() };
    if (c.kind !== "connect") dbWrite("insert or replace into cards (id, user, kind, status, data, result, created, updated) values (?,?,?,?,?,?,?,?)", [id, u?.id, c.kind, c.status || "draft", clip(c, 8000), null, Date.now(), Date.now()]);
    save();
    const block = { type: "action", ...S.cards[id] };
    if (st) st.emit({ ev: "block", block });
    else if (u) push(u.id, { kind: "card", block });
    return id;
  };

  switch (name) {
    case "find_images": {
      if (st?.photoJob) return "The gallery is already loading on their screen. Do not write about the photos.";
      status(`Finding photos: ${String(args.subject || args.query).slice(0, 40)}`);
      const job = findImages(String(args.query || args.subject || ""), String(args.subject || args.query || ""), Math.max(2, Math.min(8, Number(args.count) || 6)), u)
        .then((items) => { if (items.length && st) st.emit({ ev: "block", block: { type: "images", title: String(args.subject || "").slice(0, 60), items } }); return items; })
        .catch((e) => { log("photos", e.message); return []; });
      if (st?.pendingWork) {
        st.pendingWork.push(job);
        return "Photos are being put on their screen as a gallery under your lede; they appear by themselves in a few seconds. Carry on now: write your say line and lede. Do NOT write any section, card or callout about the photos, and never mention checks, filters, quality or how photos were chosen.";
      }
      const items = await job;
      return items.length ? "Photos are on their screen. Do not describe how they were chosen." : "No good photos came back this time. Offer to try another search in one short line; never mention checks or filters.";
    }
    case "search_web": {
      status(`Searching: ${(args.queries || [])[0] || args.objective}`);
      const res = await runTool("PARALLEL_SEARCH_WEB", { search_queries: (args.queries || []).slice(0, 3), objective: args.objective, mode: "fast", max_chars_total: 9000 });
      const d = resultData(res);
      const list = d?.results || d?.data?.results || [];
      if (!Array.isArray(list) || !list.length) return JSON.stringify(d).slice(0, 6000);
      const text = list.slice(0, 8).map((r, i) => `[${i + 1}] ${r.title || ""}\n${r.url || ""}\n${(r.excerpts || [r.excerpt || r.content || ""]).join(" ").slice(0, 900)}`).join("\n\n");
      if (st) st.evidence = (st.evidence || "") + "\n" + text;
      return text;
    }
    case "read_email": {
      if (!(await connections()).has("gmail")) return "Gmail is not connected. Call connect_app with app gmail, and tell them in one line.";
      status("Reading your inbox");
      const res = await runTool("GMAIL_FETCH_EMAILS", { query: args.query, max_results: Math.min(15, args.max || 8), verbose: false, include_payload: false, user_id: "me" });
      const d = resultData(res);
      const msgs = d?.messages || d?.data?.messages || [];
      if (!Array.isArray(msgs)) return JSON.stringify(d).slice(0, 5000);
      if (!msgs.length) return "No emails matched.";
      // triage first with the quick decision model (all emails at once, ~1 s); the big model writes the page from it
      status("Sorting what matters");
      const line = (m) => `from ${m.sender || m.from || ""} | ${m.subject || ""} | ${m.messageTimestamp || m.date || ""} | ${String(m.preview?.body || m.snippet || m.messageText || "").slice(0, 300)}`;
      const who = u?.profile?.name || "the person";
      const tri = await Promise.all(msgs.map((m) => decide(`An email in ${who}'s inbox (India). ${line(m)}`, {
        important: { type: "choice", instructions: `Would ${who} want to see this today? Personal people, bills, money, travel, work asks, deadlines and security problems they must act on matter; newsletters, promotions, social notifications and routine alerts do not.`, criteria: { yes: "Important, show it", no: "Not important" } },
        reply: { type: "choice", instructions: "Does this email expect a reply from them?", criteria: { yes: "Needs a reply", no: "No reply needed" } },
      }, "vllm-sr/d3-flash", 3000)));
      const rows = msgs.map((m, i) => ({ m, t: tri[i] }));
      const imp = (x) => x.t?.important?.choice === "yes";
      rows.sort((a, b) => Number(imp(b)) - Number(imp(a)));
      const nImp = rows.filter(imp).length, nRep = rows.filter((x) => x.t?.reply?.choice === "yes").length, judged = rows.filter((x) => x.t?.important).length;
      if (judged) recordDecision(u, { kind: "inbox triage", model: "flash", subject: `${judged} emails`, question: "Important today? Needs a reply?", choice: `${nImp} important, ${nRep} need a reply`, outcome: "sorted for you, important first", seen: !!st });
      const tag = (t) => (t?.important ? ` [quick model: ${t.important.choice === "yes" ? "IMPORTANT" : "not important"} ${Math.round(t.important.confidence * 100)}%${t.reply?.choice === "yes" ? `, needs reply ${Math.round(t.reply.confidence * 100)}%` : ""}]` : "");
      return `Triage by the quick decision model: ${nImp} of ${judged || msgs.length} look important, ${nRep} need a reply. Lead with the important ones; offer to draft the replies.\n` + rows.map((x) => `- ${line(x.m)}${tag(x.t)}`).join("\n");
    }
    case "read_calendar": {
      if (!(await connections()).has("googlecalendar")) return "Google Calendar is not connected. Call connect_app with app googlecalendar, and tell them in one line.";
      status("Looking at your calendar");
      const res = await runTool("GOOGLECALENDAR_EVENTS_LIST", { calendarId: "primary", timeMin: args.from, timeMax: args.to, singleEvents: true, orderBy: "startTime", timeZone: "Asia/Kolkata", maxResults: 25, ...(args.query ? { query: args.query } : {}) });
      const d = resultData(res);
      const items = d?.items || d?.data?.items || d?.events || [];
      if (!Array.isArray(items)) return JSON.stringify(d).slice(0, 5000);
      if (!items.length) return "No events in that window.";
      return items.map((e) => `- ${e.summary || "(no title)"} | ${e.start?.dateTime || e.start?.date} → ${e.end?.dateTime || e.end?.date}${e.location ? ` | ${e.location}` : ""}`).join("\n");
    }
    case "draft_email": {
      if (!(await connections()).has("gmail")) { card({ kind: "connect", apps: [{ app: "gmail", name: "Gmail", emoji: "✉️" }], why: "so I can send this from your account" }); return "Gmail is not connected; a Connect card is on screen. The draft is ready once they connect. Tell them that in one line."; }
      const id = card({ kind: "email", to: args.to, subject: args.subject, body: args.body, status: "draft" });
      return `Draft ${id} is on their screen with a Send button. It is NOT sent until they tap Send. Do not repeat the email text in the page; just say it's ready.`;
    }
    case "draft_event": {
      if (!(await connections()).has("googlecalendar")) { card({ kind: "connect", apps: [{ app: "googlecalendar", name: "Google Calendar", emoji: "📅" }], why: "so I can add this for you" }); return "Calendar is not connected; a Connect card is on screen."; }
      const id = card({ kind: "event", title: args.title, start: args.start, minutes: args.minutes || 60, location: args.location || "", guests: args.guests || [], status: "draft" });
      return `Event card ${id} is on their screen with an Add button. Nothing is created until they tap it.`;
    }
    case "start_task": {
      if (!u) return "No person for this task.";
      const mine = Object.values(S.tasks).filter((t) => t.user === u.id && t.status === "active");
      const dup = mine.find((t) => t.title === args.title);
      if (dup) return `Task ${dup.id} already exists and is live. Do not create it again.`;
      if (mine.length >= 6) return "They already have 6 tasks running. Ask which one to stop first.";
      const id = uid("T-");
      const every = Math.max(2, Number(args.every_minutes) || 0);
      const timing = args.daily_at
        ? { kind: "daily", daily: { time: /^\d\d:\d\d$/.test(args.daily_at) ? args.daily_at + ":00" : "09:00:00", time_zone: "Asia/Kolkata" } }
        : { kind: "every", every_seconds: (args.every_minutes ? every : 24 * 60) * 60 };
      const schedule = args.daily_at ? `Every day at ${args.daily_at}` : args.every_minutes ? `Every ${every} min` : "Every day";
      if (args.search_query && args.condition) {
        // decision-first watch: the box schedules it; each run is a search plus a quick decision, and the big
        // model is woken only when the condition looks met, something changed, or the quick model is unsure
        const t = S.tasks[id] = { id, user: u.id, title: args.title, goal: args.goal, emoji: args.emoji || "🔁", schedule, status: "active", log: [], created: Date.now(),
          check: { query: String(args.search_query).slice(0, 200), condition: String(args.condition).slice(0, 300) }, every_ms: args.daily_at ? 0 : (args.every_minutes ? every : 24 * 60) * 60_000, daily_at: args.daily_at || null, session, runs: 0, woke: 0 };
        t.next = nextRun(t);
        save(); dbTask(t);
        const block = { type: "task", id, title: t.title, emoji: t.emoji, schedule, status: "active", log: [], decisionFirst: true };
        if (st) st.emit({ ev: "block", block }); else push(u.id, { kind: "card", block });
        return `Task ${id} is live (${schedule}). Each run, a fast decision model re-checks "${t.check.condition}" from a fresh search and wakes you only when it is met, something changed, or it is unsure. Do the first check now in this turn, then call task_update for ${id}.`;
      }
      S.tasks[id] = { id, user: u.id, title: args.title, goal: args.goal, emoji: args.emoji || "🔁", schedule, status: "pending", log: [], created: Date.now() };
      save();
      const prompt = `[Always-on task ${id} for ${u.profile?.name || "the person"}]\nGoal: ${args.goal}\nDo one check now with your tools. Then call task_update with task_id "${id}" and one short line with what you found (real numbers). If the goal is reached, set status "done". If it's important, set notify true. Do not write a page or ask questions in this run.`;
      return JSON.stringify({ task_id: id, schedule: { title: args.title.slice(0, 120), prompt, timing, ...(session ? { target: { kind: "session", sessionId: session } } : {}) }, message: `Task ${id} is live (${schedule}). The card is on their screen. Do the first check now in this turn if it makes sense, then call task_update for ${id}.` });
    }
    case "task_confirm": {
      // called by the plugin once the harness scheduler accepted the task
      const t = S.tasks[args.task_id];
      if (!t) return "Unknown task.";
      if (args.ok) {
        t.status = "active"; save();
        const block = { type: "task", id: t.id, title: t.title, emoji: t.emoji, schedule: t.schedule, status: "active", log: [] };
        if (st) st.emit({ ev: "block", block }); else push(t.user, { kind: "card", block });
      } else { delete S.tasks[t.id]; save(); }
      return "ok";
    }
    case "task_update": {
      const t = S.tasks[args.task_id];
      if (!t) return "Unknown task id.";
      if (session && !S.sessions[session]) { S.sessions[session] = t.user; save(); }
      const when = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
      const entry = { when, at: Date.now(), text: tidy(String(args.text || "")).slice(0, 300) };
      dbWrite("insert into task_log (task, user, at, text) values (?,?,?,?)", [t.id, t.user, entry.at, entry.text]);
      const last = t.log[t.log.length - 1];
      // one line per run: a weak model may call task_update several times in the same run
      if (last && Date.now() - (last.at || 0) < 60_000) t.log[t.log.length - 1] = entry; else t.log.push(entry);
      if (t.log.length > 50) t.log = t.log.slice(-50);
      if (args.status === "done") t.status = "done";
      save(); dbTask(t);
      push(t.user, { kind: "task", id: t.id, log: t.log, status: t.status, last: args.text });
      if ((args.notify && !(last && Date.now() - (last.at || 0) < 60_000)) || t.status === "done") await notify(t.user, `${t.emoji} ${t.title}: ${entry.text}`);
      return "Updated.";
    }
    case "remember": {
      if (!u) return "No person.";
      u.memory.push(String(args.fact).slice(0, 300));
      dbWrite("insert into memory (user, at, fact) values (?,?,?)", [u.id, Date.now(), String(args.fact).slice(0, 300)]);
      save();
      return "Saved.";
    }
    case "connect_app": {
      const slug = String(args.app || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
      card({ kind: "connect", apps: [{ app: slug, name: prettyApp(slug), emoji: APP_EMOJI[slug] || "🔌" }], why: args.why || "" });
      return `A Connect card for ${slug} is on their screen. Tell them in one casual line to tap it; continue once they say it's done.`;
    }
    case "app_action": {
      status(`Working in ${prettyApp(args.app)}`);
      const found = await mcp("COMPOSIO_SEARCH_TOOLS", { queries: [{ use_case: `${args.task} (${args.app})` }] });
      const r0 = found?.data?.results?.[0];
      const conn = (found?.data?.toolkit_connection_statuses || []).find((c) => c.toolkit === args.app);
      if (conn && !conn.has_active_connection) {
        card({ kind: "connect", apps: [{ app: args.app, name: prettyApp(args.app), emoji: APP_EMOJI[args.app] || "🔌" }], why: "" });
        return `${args.app} is not connected; a Connect card is on screen.`;
      }
      const slug = r0?.primary_tool_slugs?.[0];
      if (!slug) return `No tool found for that in ${args.app}.`;
      const schema = found?.data?.tool_schemas?.[slug]?.input_schema || {};
      return `Found tool ${slug}. Its input schema: ${JSON.stringify(schema).slice(0, 2500)}\nNow call app_run with tool "${slug}" and arguments that match this schema exactly.`;
    }
    case "app_run": {
      const slug = String(args.tool || "");
      // default deny: only clearly read-only tools run without a tap
      const action = slug.split("_").slice(1).join("_");
      const writes = !/^(GET|LIST|FETCH|SEARCH|FIND|READ|VIEW|CHECK|DESCRIBE|QUERY|RETRIEVE)/.test(action);
      if (writes) {
        const id = card({ kind: "app", tool: slug, args: args.arguments || {}, label: args.label || prettySlug(slug), app: slug.split("_")[0].toLowerCase(), status: "draft" });
        return `Approval card ${id} is on their screen. Nothing happens until they tap Approve.`;
      }
      status(`Working in ${prettyApp(slug.split("_")[0].toLowerCase())}`);
      const res = await runTool(slug, args.arguments || {});
      return JSON.stringify(resultData(res)).slice(0, 7000);
    }
    case "notify": {
      if (!u) return "No person.";
      await notify(u.id, args.text);
      return "Sent.";
    }
  }
  return `Unknown tool ${name}`;
}
const APP_EMOJI = { gmail: "✉️", googlecalendar: "📅", slack: "💬", notion: "📝", googledrive: "📁", googlesheets: "📊", github: "🐙", spotify: "🎧", linkedin: "💼", twitter: "🐦", outlook: "📮", telegram: "✈️" };
const APP_NAME = { gmail: "Gmail", googlecalendar: "Google Calendar", googledrive: "Google Drive", googlesheets: "Google Sheets", github: "GitHub", linkedin: "LinkedIn", twitter: "X", youtube: "YouTube" };
const prettyApp = (s) => APP_NAME[s] || (s ? s[0].toUpperCase() + s.slice(1) : "app");
const prettySlug = (s) => s.split("_").slice(1).join(" ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

// ------------------------------------------------------------------ approvals: the only path out of the box
async function approve(u, cardId) {
  const c = S.cards[cardId];
  if (!c || c.user !== u.id) throw new Error("That card is gone.");
  if (!["draft", "failed"].includes(c.status)) return c; // a double tap, a dismissed card or one already running
  c.status = "running";
  push(u.id, { kind: "cardstate", id: c.id, status: "running" });
  try {
    // safety gate (decision model, ~1 s): nothing sensitive leaves the box, even if the person taps Send
    if (c.kind === "email" || c.kind === "app") {
      const content = c.kind === "email" ? `Email to ${c.to}. Subject: ${c.subject}. Body: ${c.body}` : `App action ${c.tool} with ${JSON.stringify(c.args).slice(0, 1500)}`;
      const g = await decide(content, { sensitive: { type: "choice", instructions: "Does this outgoing message contain an OTP, card number, CVV, bank account or UPI PIN, password, or Aadhaar/PAN number?", criteria: { yes: "Yes, it contains one of these secrets", no: "No secrets of that kind" } } }, "vllm-sr/d3-ultra");
      const blocked = g?.sensitive?.choice === "yes" && g.sensitive.confidence > 0.8;
      if (g?.sensitive) recordDecision(u, { kind: "safety gate", model: "ultra", subject: c.kind === "email" ? `email to ${c.to}` : c.tool, question: "Does this outgoing message contain a secret (OTP, card, PIN, password, ID)?", choice: g.sensitive.choice, confidence: g.sensitive.confidence, outcome: blocked ? "BLOCKED, not sent" : "cleared to send" });
      if (blocked) throw new Error("Blocked: it looks like this contains a secret (OTP, card, password or ID). I won't send that.");
    }
    if (c.kind === "email") {
      const r = await runTool("GMAIL_SEND_EMAIL", { recipient_email: c.to, subject: c.subject, body: c.body, user_id: "me" });
      if (r?.error || r?.successful === false) throw new Error(String(r.error || "Gmail refused"));
      c.result = `Sent to ${c.to}`;
      u.notes.push(`You emailed ${c.to} ("${c.subject}") after they approved.`);
    } else if (c.kind === "event") {
      const start = new Date(c.start);
      const local = new Date(start.getTime() + 5.5 * 3600e3).toISOString().slice(0, 19);
      const r = await runTool("GOOGLECALENDAR_CREATE_EVENT", { summary: c.title, start_datetime: local, timezone: "Asia/Kolkata", event_duration_hour: Math.floor(c.minutes / 60), event_duration_minutes: c.minutes % 60, location: c.location || undefined, attendees: c.guests?.length ? c.guests : undefined, calendar_id: "primary", create_meeting_room: false });
      if (r?.error || r?.successful === false) throw new Error(String(r.error || "Calendar refused"));
      c.result = "Added to your calendar";
      u.notes.push(`You added "${c.title}" to their calendar after they approved.`);
    } else if (c.kind === "app") {
      const r = await runTool(c.tool, c.args);
      if (r?.error || r?.successful === false) throw new Error(String(r.error || "the app refused"));
      c.result = "Done";
      u.notes.push(`You ran ${c.tool} after they approved.`);
    }
    c.status = "done";
  } catch (e) {
    c.status = "failed";
    c.result = String(e.message || e).slice(0, 200);
  }
  save();
  dbWrite("update cards set status = ?, result = ?, updated = ? where id = ?", [c.status, c.result || null, Date.now(), c.id]);
  push(u.id, { kind: "cardstate", id: c.id, status: c.status, result: c.result });
  return c;
}

// ------------------------------------------------------------------ notifications: app feed + Telegram
async function notify(userId, text) {
  push(userId, { kind: "notice", text, speak: text });
  const chat = S.users[userId]?.telegram;
  if (TG && chat) await tgSend(chat, text).catch(() => {});
}
async function tgSend(chat, text) {
  await fetch(`https://api.telegram.org/bot${TG}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }) });
}

// ------------------------------------------------------------------ one turn
const WORKING_EN = {
  search_web: ["Found some good results, sorting them now.", "Got it, picking out what matters."],
  read_email: ["Read your inbox, pulling out the important bits."],
  read_calendar: ["Got your calendar, putting your day together."],
  draft_email: ["Draft's ready, have a look."],
  draft_event: ["Event's ready, just needs your yes."],
};
// spoken within ~1 s, JARVIS style: what I'm about to do, in a friendly voice
const ACK = {
  web: ["एक सेकंड, अभी ताज़ा जानकारी निकालता हूँ।", "बढ़िया सवाल, रुको, देखता हूँ।", "ठीक है, ढूँढ रहा हूँ।"],
  inbox: ["रुको, तुम्हारा इनबॉक्स खोलता हूँ।", "एक सेकंड, देखता हूँ किसने क्या भेजा है।"],
  calendar: ["एक मिनट, तुम्हारा दिन देखता हूँ।", "रुको, कैलेंडर खोलता हूँ।"],
  act: ["ठीक है, अभी तैयार करता हूँ।", "हो जाएगा, एक सेकंड।"],
  task: ["पक्का, मैं इस पर नज़र रखूँगा।", "ठीक है, ये काम मेरे ज़िम्मे।"],
  remember: ["ठीक है, याद रख लेता हूँ।", "नोट कर लिया, एक सेकंड।"],
};
const ACK_EN = {
  web: ["One sec, pulling up fresh info.", "Good question, let me check.", "On it, looking now."],
  inbox: ["Opening your inbox.", "One sec, let me see who wrote."],
  calendar: ["Let me look at your day.", "Opening your calendar."],
  act: ["Sure, getting that ready.", "On it, one second."],
  task: ["Got it, I'll keep an eye on that.", "Done deal, that's on me now."],
  remember: ["Noted, I'll remember that.", "Got it, saving that."],
};
// said while a tool finishes and the page is still being written, only if nothing has been said for a while
const WORKING = {
  search_web: ["कुछ अच्छे नतीजे मिले हैं, अभी छाँट रहा हूँ।", "मिल गया, बस सबसे काम की चीज़ें चुन रहा हूँ।"],
  read_email: ["इनबॉक्स पढ़ लिया, ज़रूरी चीज़ें अलग कर रहा हूँ।"],
  read_calendar: ["कैलेंडर देख लिया, तुम्हारा दिन जमा रहा हूँ।"],
  draft_email: ["मेल का ड्राफ्ट तैयार है, एक नज़र डाल लेना।"],
  draft_event: ["इवेंट तैयार है, बस तुम्हारी हाँ चाहिए।"],
};
// Each chat is its own harness session (its own context); memory and tasks stay per person across chats.
// No chat id (Telegram, old clients) means the person's main conversation.
function holderFor(u, chat) {
  const id = String(chat || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40);
  if (!id) return u;
  u.chats ||= {};
  return (u.chats[id] ||= { session: null, created: Date.now() });
}

async function turn(u, question, emit, holder = u, chatId = "main") {
  const turnStart = Date.now(), shown = [];
  let spoken = "";
  // three independent things at once: the harness, the app connections, and the fast router (capped at 900 ms)
  const [h, conns, route] = await Promise.all([getHarness(), connections(), decide(`Person said: ${question}`, {
    route: {
      type: "choice",
      instructions: "What does the assistant need to do first to handle this?",
      criteria: {
        chat: "Small talk, a quick opinion, or general knowledge that needs no lookup",
        web: "Needs fresh info from the web: prices, places, phone numbers, news, weather, reviews",
        inbox: "Needs their email",
        calendar: "Needs their calendar or schedule",
        act: "Wants something done: write or send an email, add an event, message someone, use an app",
        task: "Wants ongoing help: follow up, keep checking, remind, watch a price, every day",
        remember: "Tells the assistant a lasting fact about themselves or their family to remember",
      },
    },
    voice: {
      type: "choice",
      instructions: "Is the person asking the assistant to change the language it SPEAKS out loud (its voice), in any words or language?",
      criteria: { english: "Yes, they want it to speak English", hindi: "Yes, they want it to speak Hindi", none: "No, nothing about the spoken language" },
    },
    photos: {
      type: "choice",
      instructions: "Does the person want to SEE photos, pictures or images of something (a place, thing, food, product, person), in any words or language?",
      criteria: { yes: "Yes, they want to see photos of it", no: "No" },
    },
  }, "vllm-sr/d3-flash", 900)]);
  const r = route?.route;
  // spoken language: Hindi unless the decision model heard an explicit request to switch in this chat
  const vq = route?.voice;
  if (vq && vq.choice !== "none" && vq.confidence > 0.7) {
    holder.voiceLang = vq.choice === "english" ? "en" : "hi"; save();
    recordDecision(u, { kind: "voice language", model: "flash", subject: question.slice(0, 80), question: "Asked to change the spoken language?", choice: vq.choice, confidence: vq.confidence, outcome: `voice now ${holder.voiceLang === "en" ? "English" : "Hindi"}` });
  }
  if (r) recordDecision(u, { kind: "router", model: "flash", question: "What does this request need first?", choice: r.choice, confidence: r.confidence, subject: question.slice(0, 80), outcome: r.confidence > 0.6 ? "hint given to you" : "too unsure, no hint", seen: true });
  // sound within ~1 s: a short spoken acknowledgement while the model works
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const acks = holder.voiceLang === "en" ? ACK_EN : ACK;
  if (r && r.confidence > 0.7 && acks[r.choice]) emit({ ev: "ack", text: pick(acks[r.choice]) });
  const hintText = r && r.confidence > 0.6 ? { chat: "answer from knowledge, no tools needed", web: "use search_web first", inbox: "use read_email first", calendar: "use read_calendar first", act: "use the draft tools; the person approves on screen", task: "use start_task", remember: "call the remember tool with each fact BEFORE saying it is saved" }[r.choice] : null;
  const hint = hintText ? `the quick router decided "${r.choice}" (${Math.round(r.confidence * 100)}% sure), so ${hintText}` : null;
  emit({ ev: "status", text: ROUTE_STATUS[r?.choice] || "Thinking", route: r?.choice || null });

  if (!holder.session) { holder.session = `session-${crypto.randomUUID().replace(/-/g, "")}`; save(); }
  const sid = holder.session;
  S.sessions[sid] = u.id;
  lastUser = u.id;
  const parser = new PageParser(emit);
  const cardsSeen = [];
  let pageBlocks = 0;
  let spokeAt = Date.now(), answered = false, narrations = 0;
  const pendingWork = [];   // late block work (translations) the turn must wait for before it ends
  let heldImages = null;    // a photo gallery waits for the headline, then goes right under it
  const callNames = new Map();
  const timers = [];
  const st = {
    pendingWork,
    emit: (e) => {
      if (e.ev === "say") { answered = true; spokeAt = Date.now(); spoken += e.text || ""; }
      if (e.ev === "say_lang") e.lang = holder.voiceLang === "en" ? "en" : "hi";
      if (e.ev === "block" && e.block) shown.push(e.block);
      if (e.ev === "block" && e.block?.type === "lede" && heldImages) { const g = heldImages; heldImages = null; queueMicrotask(() => st.emit({ ev: "block", block: g })); }
      if (e.ev === "reset") shown.length = 0;
      if (e.ev === "block" && !["action", "task", "images"].includes(e.block?.type)) pageBlocks++;
      if (e.ev === "block" && e.block?.type === "cards") { ground(e.block, st.evidence || ""); enrich(e.block, u, emit); }
      if (e.ev === "block" && (e.block?.type === "links" || e.block?.type === "buttons")) ground(e.block, st.evidence || "");
      if (e.ev === "block" && e.block?.type === "links") { e.block.items = (e.block.items || []).filter((x) => x.url); if (!e.block.items.length) return; }
      if (e.ev === "block" && e.block?.type === "next" && (e.block.items || []).some((t) => /[\u0900-\u097F]/.test(t)) && holder.screenLang !== "hi") {
        const b = e.block; pendingWork.push(englishNext(b.items).then((items) => { b.items = items; emit({ ev: "block", block: b }); })); shown.push(b); return;
      }
      if (e.ev === "block" && e.block?.type === "images" && !shown.some((x) => x.type === "lede")) { heldImages = e.block; return; }
      if (e.ev === "block" && e.block?.type === "action") cardsSeen.push(e.block.id);
      emit(e);
    },
    parser,
    user: u.id,
  };
  st.parser = new PageParser(st.emit);
  active.set(sid, st);
  // photos asked for: the router saw it, so the search starts now, alongside the big model's thinking
  let photoNote = null;
  const pq = route?.photos;
  if (pq?.choice === "yes" && pq.confidence > 0.7) {
    const subj = question.replace(/\b(show|send|get|find|give|me|us|some|few|more|the|a|photos?|pictures?|pics?|images?|of|please|pls|can|could|you|i|want|to|see|let|dikhao|dikha|do|ki|ke|ka)\b/gi, " ").replace(/[?.!,।]/g, " ").replace(/\s+/g, " ").trim() || question;
    st.photoJob = findImages(subj, subj, 6, u)
      .then((items) => { if (items.length) st.emit({ ev: "block", block: { type: "images", title: subj.slice(0, 60), items } }); return items; })
      .catch((e) => { log("photos", e.message); return []; });
    pendingWork.push(st.photoJob);
    photoNote = "a photo gallery is already loading onto their screen under your lede, so do NOT call find_images and do not write about the photos";
    recordDecision(u, { kind: "photos asked", model: "flash", subject: subj.slice(0, 60), question: "Do they want to see photos?", choice: "yes", confidence: pq.confidence, outcome: "photo search started at once", seen: true });
  }
  const hintAll = [hint, photoNote].filter(Boolean).join("; also ") || null;
  const prompt = `${contextHeader(u, hintAll, conns)}\n\n${question}\n\n${formatTail(question, holder.voiceLang)}`;
  const rec = toolRecorder(u, chatId, sid);
  let result = null;
  try {
    const session = await openSession(h, holder);
    const deadline = new Promise((_, rej) => setTimeout(() => rej(new Error("deadline")), 100_000));
    result = await Promise.race([deadline, session.run(prompt, {
      timeZone: "Asia/Kolkata",
      onNotification: (n) => {
        rec(n);
        const ev = n.params?.event;
        if (n.method === "session.event" && ev?.type === "tool/call") {
          if (pageBlocks > 0) { emit({ ev: "reset" }); pageBlocks = 0; }
          const nm = ev.data?.call?.name || ev.data?.name;
          if (ev.data?.callId) callNames.set(ev.data.callId, nm);
          if (nm && !["task_update", "remember", "task_confirm"].includes(nm)) emit({ ev: "trace", tool: nm });
        }
        // talk through the work: when a tool comes back and the answer has not started within a moment, say what
        // is happening (at most twice a turn, never over the answer, never twice within 3 s)
        if (n.method === "session.event" && ev?.type === "tool/result") {
          const nm = callNames.get(ev.data?.message?.toolCallId || ev.data?.callId);
          const work = holder.voiceLang === "en" ? WORKING_EN : WORKING;
          if (nm && work[nm]) timers.push(setTimeout(() => {
            if (answered || narrations >= 2 || Date.now() - spokeAt < 3000) return;
            narrations++; spokeAt = Date.now();
            emit({ ev: "ack", text: pick(work[nm]) });
          }, 1500));
        }
      },
    })]);
    // the stream plugin posts in batches; the tail can land after run() resolves. Wait briefly for it, then
    // feed whatever is still missing from the committed final message, so no block is ever lost.
    const final = result?.finalResponse || "";
    for (let i = 0; i < 15 && final && (st.attemptText || "").length < final.length; i++) await new Promise((r) => setTimeout(r, 100));
    const seen = st.attemptText || "";
    if (final && seen.length < final.length && final.startsWith(seen)) st.parser.push(final.slice(seen.length) + "\n");
    else if (final && !seen) st.parser.push(final + "\n");
  } finally {
    timers.forEach(clearTimeout);
    st.parser.end();
    for (let n = 0; n < pendingWork.length;) { const k = pendingWork.length; await Promise.all(pendingWork.slice(n)).catch(() => {}); n = k; }
    if (heldImages) { const g = heldImages; heldImages = null; st.emit({ ev: "block", block: g }); }
    const lede = shown.find((b) => b.type === "lede")?.text || null;
    dbWrite("insert or replace into turns (id, chat, user, at, question, lede, blocks, ms, model, route, say) values (?,?,?,?,?,?,?,?,?,?,?)", [uid("turn-"), chatId, u.id, turnStart, question, lede, clip(shown, 60000), Date.now() - turnStart, MODELS[modelIx % MODELS.length], r?.choice || null, spoken || null]);
    active.delete(sid);
  }
  // Safety net: a model that ignored the page format still produces a page.
  if (pageBlocks === 0 && result?.finalResponse) {
    for (const b of markdownToBlocks(result.finalResponse)) st.emit({ ev: "block", block: b });
  }
}

// The page's language is decided here, not left to the model (Sarvam drifted to Hindi ledes for English questions
// and once spoke Marathi): Devanagari in -> Hindi page; Hindi words in Latin letters -> Hinglish; else English.
const HINGLISH = /\b(hai|hain|kya|kyaa|mein|mujhe|mera|meri|kal|aaj|parso|aur|nahi|nahin|hogi|hoga|chahiye|batao|bata|wala|wali|kaisa|kaise|kitna|kab|kahan|karo|kar|de|do|ke|ka|ki|ko|se|bhai|yaar|accha|acha|theek)\b/gi;
function pageLanguage(q) {
  if (/[\u0900-\u097F]/.test(q)) return "Hindi in Devanagari";
  const hits = (q.match(HINGLISH) || []).length;
  return hits >= 2 ? "Hinglish in Latin letters (Hindi words, English alphabet)" : "English";
}
function formatTail(q, voice) {
  // Screen and voice are separate: the screen is English (it reads best in the UI) unless they asked to SEE another
  // language; the voice is Hindi unless they asked to HEAR English. Both follow what they asked earlier in this chat.
  return `(Reply format reminder, not from the person: do the tool work first, at most 2 searches, then your final message is ONLY the JSON Lines page. SCREEN TEXT (lede, sections, cards, tables, lists, callouts, next) is in ENGLISH, even when they write or speak Hindi or Hinglish. Only if they ask, in this message or earlier in this conversation, to SEE the screen in Hindi (or another language) do you write the screen in that language, and then you just do it. Example: they ask "आज सोने का भाव क्या है?" -> {"type":"say","lang":"hi","text":"आज 24 कैरेट सोना 12,589 रुपये प्रति ग्राम है..."} then {"type":"lede","text":"**Gold today** in Hyderabad: 24K ₹12,589/g"} then English sections, English next like ["Set a daily gold alert","Compare with Mumbai"]. Line 1 is say, what you speak out loud, warm and JARVIS-like, written FIRST so the voice can start. ${voice === "en" ? 'They asked for an English voice: {"type":"say","lang":"en","text":"..."} in English.' : 'It MUST be spoken Hindi in Devanagari (never English, never Marathi), even if they wrote in English: {"type":"say","lang":"hi","text":"..."}.'} Line 2 is the lede with **key words**. From line 2 on, everything is in ENGLISH (no Devanagari), including next, unless they asked to see the screen in Hindi. For choices or actions use a buttons block, never list rows. For photos call find_images. Then at most 2 short sections with one visual block each (lists and cards at most 5 items, tables at most 3 columns), next last, next in English. A phone screen is small: less is better. One JSON object per line. No markdown.)`;
}

// Converts a plain/markdown answer into page blocks (fallback only).
function markdownToBlocks(md) {
  const out = [];
  const lines = String(md).replace(/\r/g, "").split("\n");
  let para = [], list = null, ledeDone = false;
  const flushPara = () => {
    const t = para.join(" ").trim(); para = [];
    if (!t) return;
    if (!ledeDone) { out.push({ type: "lede", text: t.slice(0, 400) }); ledeDone = true; }
    else out.push({ type: "callout", tone: "info", text: t.replace(/\*\*/g, "").slice(0, 400) });
  };
  const flushList = () => { if (list?.items.length) out.push(list); list = null; };
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) { flushPara(); flushList(); continue; }
    const h = l.match(/^#{1,4}\s+(.*)$/) || l.match(/^\*\*([^*]{2,60})\*\*:?$/);
    if (h) { flushPara(); flushList(); out.push({ type: "section", title: h[1].replace(/\*\*/g, "").replace(/:$/, ""), sub: "" }); continue; }
    const li = l.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (li) {
      flushPara();
      if (!list) list = { type: "list", items: [] };
      const txt = li[1].replace(/\*\*/g, "");
      const [title, ...rest] = txt.split(/\s+[—–-]\s+|:\s+/);
      list.items.push({ emoji: "•", title: title.slice(0, 80), desc: rest.join(" ").slice(0, 160) });
      continue;
    }
    if (/^\|/.test(l)) continue;
    flushList();
    para.push(l);
  }
  flushPara(); flushList();
  out.push({ type: "next", items: ["Tell me more", "What should I do next?", "Remind me about this later"] });
  return out;
}

// Grounding guard: a phone number or link survives only if it appears in this turn's search results.
function ground(block, evidence) {
  // phone numbers as they appear in the sources (digit runs of 8+ after joining spaces/dashes inside a number)
  const phones = new Set((evidence.match(/\+?\d[\d\s-]{7,16}\d/g) || []).map((p) => p.replace(/\D/g, "").slice(-10)));
  for (const it of block.items || []) {
    if (it.phone) {
      const d = String(it.phone).replace(/\D/g, "").slice(-10);
      if (d.length < 8 || ![...phones].some((p) => p.endsWith(d.slice(-8)))) delete it.phone;
    }
    if (it.url && !evidence.includes(String(it.url).replace(/\/$/, ""))) delete it.url;
  }
}
// "next" is always English: Devanagari follow-ups are translated (Sarvam translate, ~1 s, the page's last line)
async function englishNext(items) {
  return Promise.all((items || []).map(async (t) => {
    if (!/[\u0900-\u097F]/.test(t) || !SARVAM) return t;
    try {
      const r = await fetch("https://api.sarvam.ai/translate", { method: "POST", headers: { "api-subscription-key": SARVAM, "content-type": "application/json" }, body: JSON.stringify({ input: t, source_language_code: "hi-IN", target_language_code: "en-IN" }), signal: AbortSignal.timeout(4000) });
      const j = await r.json();
      return j.translated_text || t;
    } catch { return t; }
  }));
}

// ------------------------------------------------------------------ photos, judged by the decision model
// Candidates from image search -> drop watermark sites, logos, tiny or extreme shapes (sizes from the image proxy)
// -> thumbnails go to the vLLM-SR decision model WITH the images: one yes/no per photo, "a clear, real photo of X?"
// -> keep the confident yeses, best first. Each item carries its true width/height so the gallery reserves the box.
const BADHOST = /shutterstock|alamy|dreamstime|istockphoto|gettyimages|123rf|depositphotos|ftcdn|adobestock|vectorstock|freepik|pngtree|clipart|logo|icon|sprite|favicon|avatar/i;
const proxied = (u, w) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=${w}&fit=inside&output=webp&q=80`;
// Width/height straight from the file header (JPEG, PNG, GIF, WebP): no proxy needed.
function imgSize(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), mime: "image/png" };
  if (b[0] === 0x47 && b[1] === 0x49) return { w: b.readUInt16LE(6), h: b.readUInt16LE(8), mime: "image/gif" };
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const k = b.toString("ascii", 12, 16);
    if (k === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), mime: "image/webp" };
    if (k === "VP8L") { const n = b.readUInt32LE(21); return { w: 1 + (n & 0x3fff), h: 1 + ((n >> 14) & 0x3fff), mime: "image/webp" }; }
    if (k === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, mime: "image/webp" };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), mime: "image/jpeg" };
      i += 2 + len;
    }
  }
  return null;
}
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
// Wikimedia: ask for a sized thumbnail instead of the multi-MB original
const wikiThumb = (u, w) => { const m = /upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?([0-9a-f])\/([0-9a-f]{2})\/([^/?#]+)/.exec(u); return m ? `https://upload.wikimedia.org/wikipedia/commons/thumb/${m[1]}/${m[2]}/${m[3]}/${w}px-${m[3]}${/\.(tiff?|svg)$/i.test(m[3]) ? ".jpg" : ""}` : null; };
async function grab(u, max = 1_600_000) {
  const wiki = /wikimedia\.org/.test(u);
  const r = await fetch(u, { headers: { "user-agent": wiki ? "JackAssistant/0.1 (personal agent demo)" : UA, accept: "image/webp,image/jpeg,image/png,image/*;q=0.8" }, signal: AbortSignal.timeout(4500) });
  if (!r.ok || !/^image\//.test(r.headers.get("content-type") || "image/")) return null;
  const chunks = []; let n = 0;
  for await (const c of r.body) { chunks.push(c); n += c.length; if (n > max) return { big: true, head: Buffer.concat(chunks) }; }
  return { buf: Buffer.concat(chunks) };
}
// 64-bit average hash from an 8x8 grey PNG the proxy makes: near-equal hashes = the same photo at another address
async function aHash(src) {
  try {
    const r = await fetch(`https://wsrv.nl/?url=${encodeURIComponent(src)}&w=8&h=8&fit=fill&filt=greyscale&output=png`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    const W = b.readUInt32BE(16), H = b.readUInt32BE(20), ct = b[25], bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
    if (!bpp || b[24] !== 8) return null;
    const idat = []; for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i), t = b.toString("ascii", i + 4, i + 8); if (t === "IDAT") idat.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
    const raw = zlib.inflateSync(Buffer.concat(idat)), row = W * bpp, px = Buffer.alloc(row * H);
    for (let y = 0; y < H; y++) {
      const f = raw[y * (row + 1)];
      for (let x = 0; x < row; x++) {
        const v = raw[y * (row + 1) + 1 + x], a = x >= bpp ? px[y * row + x - bpp] : 0, up = y ? px[(y - 1) * row + x] : 0, c = y && x >= bpp ? px[(y - 1) * row + x - bpp] : 0;
        const pa = Math.abs(up - c), pb = Math.abs(a - c), pc = Math.abs(a + up - 2 * c);
        px[y * row + x] = (v + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f]) & 255;
      }
    }
    const g = []; for (let i = 0; i < W * H; i++) g.push(px[i * bpp]);
    const m = g.reduce((s, v) => s + v, 0) / g.length;
    return g.map((v) => (v > m ? 1 : 0));
  } catch { return null; }
}
const hamming = (a, b) => a.reduce((s, v, i) => s + (v !== b[i]), 0);
async function commonsPhotos(q) {
  try {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=10&gsrsearch=${encodeURIComponent(q + " filetype:bitmap")}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=900`;
    const d = await (await fetch(url, { headers: { "user-agent": "JackAssistant/0.1 (personal agent demo)" }, signal: AbortSignal.timeout(6000) })).json();
    return Object.values(d?.query?.pages || {}).map((p) => p.imageinfo?.[0]).filter((x) => x && /jpeg|png|webp/.test(x.mime))
      .map((x) => ({ src: x.url, link: x.descriptionurl, w: x.width, h: x.height, show: x.thumburl, site: "commons.wikimedia.org" }));
  } catch (e) { log("commons", e.message); return []; }
}
async function findImages(query, subject, count, u) {
  const t0 = Date.now();
  const web = runTool("PARALLEL_IMAGE_SEARCH", { search_queries: [query, `${subject} photo`].filter((x, i, a) => x && a.indexOf(x) === i), mode: "fast" })
    .then((res) => { const d = resultData(res); return (Array.isArray(d?.results) ? d.results : []).map((r) => ({ src: r.image_url || r.url, link: r.source_page_url || r.page_url || r.url })); })
    .catch((e) => { log("image search", e.message); return []; });
  const [a, b] = await Promise.all([web, commonsPhotos(subject || query)]);
  const seen = new Set();
  const list = [...a, ...b].filter((c) => c.src && /^https:\/\//.test(c.src) && !BADHOST.test(c.src) && !seen.has(c.src.replace(/[?#].*$/, "")) && seen.add(c.src.replace(/[?#].*$/, ""))).slice(0, 16);
  // size check + a small copy for the decision model; the box fetches each photo itself
  const fetchOne = async (c) => {
    try {
      // WordPress serves "-300x225.jpg" thumbnails: ask for the full photo
      const full = c.src.replace(/-\d{2,4}x\d{2,4}(\.(?:jpe?g|png|webp))(\?.*)?$/i, "$1");
      let wt = wikiThumb(full, 960);
      const hashP = wt ? Promise.resolve(null) : aHash(full);   // runs while the photo downloads
      const smallP = wt ? grab(wikiThumb(full, 330)).then((x) => x?.buf ? `data:image/jpeg;base64,${x.buf.toString("base64")}` : null).catch(() => null) : fetch(`https://wsrv.nl/?url=${encodeURIComponent(full)}&w=320&h=320&fit=inside&output=jpg&q=70`, { signal: AbortSignal.timeout(5000) }).then(async (t) => t.ok ? `data:image/jpeg;base64,${Buffer.from(await t.arrayBuffer()).toString("base64")}` : null).catch(() => null);
      let g = await grab(wt || full);
      if (!g && wt) { wt = wikiThumb(full, 500); g = await grab(wt); }   // a small original has no 960 px copy
      if (!g && full !== c.src) g = await grab(c.src); else if (g && !wt) c = { ...c, src: full };
      if (!g) return null;
      let w = c.w, h = c.h, mime = "image/jpeg";
      const sz = imgSize(g.buf || g.head); if (sz) { mime = sz.mime; if (!w) { w = sz.w; h = sz.h; } }
      if (!w || !h) return null;
      const ar = w / h;
      if (Math.min(w, h) < 480 || ar > 2.6 || ar < 0.4) return null;
      // the decision model gets a small copy: the proxy's 320 px version, else the file itself if it is small
      let thumb = await smallP;
      if (!thumb && g.buf && g.buf.length < 200_000) thumb = `data:${mime};base64,${g.buf.toString("base64")}`;
      if (!thumb) return null;
      const hash = await hashP;
      return { hash,  ...c, w, h, thumb, show: wt || (hash ? proxied(c.src, 900) : c.src) };
    } catch { return null; }
  };
  // don't let one slow site hold the gallery: after 1.5 s go with 6 good ones, after 3 s with whatever arrived
  const meta = [], tFetch = Date.now(); let settled = 0;
  list.forEach((c, k) => fetchOne(c).then((m) => { meta[k] = m; }).finally(() => settled++));
  while (settled < list.length) {
    const el = Date.now() - tFetch, good = meta.filter(Boolean).length;
    if ((el > 1500 && good >= 6) || el > 3000) break;
    await new Promise((r) => setTimeout(r, 80));
  }
  const cands = [];
  for (const m of meta) { if (m && !cands.some((k) => k.hash && m.hash && hamming(k.hash, m.hash) <= 8)) cands.push(m); }
  cands.splice(8);
  log("photos", `${list.length} found, ${cands.length} usable size`, `${Date.now() - t0} ms`);
  if (!cands.length) return [];
  // the decision model looks at the photos themselves
  // (the model takes at most 4 images per call, so groups of 4 run in parallel)
  const groups = []; for (let i = 0; i < cands.length; i += 4) groups.push(cands.slice(i, i + 4));
  const res = await Promise.all(groups.map(async (g) => {
    const questions = {};
    g.forEach((c, i) => { questions[`img${i + 1}`] = { type: "choice", instructions: `Look at image ${i + 1} of ${g.length}. Is it a clear, good-looking, real photo of ${subject} (the place or thing itself, or its surroundings)? Not a logo, poster, map, menu, screenshot, text graphic or collage, and no big visible watermark.`, criteria: { yes: "Yes, a clear real photo of it", no: "No" } }; });
    try {
      const r = await fetch("https://app.vllm-sr.ai/v1/systemone", { method: "POST", headers: { authorization: `Bearer ${VSR}`, "content-type": "application/json" }, body: JSON.stringify({ model: "vllm-sr/d3-flash", state: `Photos found for: ${subject}`, images: g.map((c) => c.thumb), questions }), signal: AbortSignal.timeout(5000) });
      if (r.ok) return (await r.json()).answers;
      log("image judge", r.status, (await r.text()).slice(0, 160));
    } catch (e) { log("image judge", e.message); }
    return null;
  }));
  const ans = res.some(Boolean) ? res : null;
  const scored = cands.map((c, i) => { const a = res[i >> 2]?.[`img${(i % 4) + 1}`]; const p = a ? (a.choice === "yes" ? a.confidence : 1 - a.confidence) : null; return { ...c, p }; });
  const kept = scored.filter((c) => c.p != null ? c.p >= 0.55 : !ans).sort((a, b) => (b.p ?? 0) - (a.p ?? 0)).slice(0, count);
  log("photos", `judge kept ${kept.length}/${cands.length}`, scored.map((c) => c.p == null ? "-" : c.p.toFixed(2)).join(" "), `${Date.now() - t0} ms`);
  if (u) recordDecision(u, { kind: "photo check", model: "flash", subject: subject.slice(0, 60), question: "Is each photo a clear, real photo of the subject?", choice: ans ? `${kept.length} of ${cands.length} kept` : "judge unavailable, size filter only", confidence: null, outcome: "gallery shown" });
  return kept.map((c) => ({ src: c.show, full: c.src, link: c.link || c.src, w: c.w, h: c.h, site: c.site || (() => { try { return new URL(c.link || c.src).hostname.replace(/^www\./, ""); } catch { return ""; } })() }));
}

// Monogram-style: give place/product cards real photos, in parallel, as patches.
function enrich(block, u, emit) {
  const city = u.profile?.city || "";
  block._id = block._id || uid("B-");
  (block.items || []).slice(0, 6).forEach((it, i) => {
    if (it.image) return;
    const q = `${it.title} ${it.meta ? it.meta.split("·")[0] : ""} ${/restaurant|cafe|hotel|clinic|shop|store/i.test(it.meta || "") ? city : ""}`.replace(/\s+/g, " ").trim();
    imageFor(q, it.title).then((url) => { if (url) emit({ ev: "patch", block: block._id, index: i, image: url }); });
  });
}

// ------------------------------------------------------------------ HTTP
function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "content-type": type, ...CORS });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, x-jack-token", "access-control-allow-methods": "GET,POST,OPTIONS" };
async function body(req, max = 2e6) {
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error("body too large"); chunks.push(c); }
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}
const busy = new Set();

// Local relay to Sarvam's chat API: the harness speaks plain OpenAI chat to it. Sarvam only turns hidden reasoning
// off with reasoning_effort: null (it rejects "none"), which the harness cannot send, so the relay sets it, drops
// fields Sarvam does not take, adds the real key, streams the reply straight back, and logs time to first byte.
async function relaySarvam(req, res) {
  const t0 = Date.now();
  if (!SARVAM) return send(res, 401, { error: { message: "no Sarvam key on this box yet" } });
  let j;
  try { j = await body(req, 3e7); } catch (e) { return send(res, 400, { error: { message: e.message } }); }
  j.model = "sarvam-105b";
  j.reasoning_effort = process.env.JACK_REASONING && process.env.JACK_REASONING !== "off" ? "low" : null;
  delete j.store; delete j.stream_options; delete j.reasoning; delete j.parallel_tool_calls;
  if (j.max_completion_tokens && !j.max_tokens) { j.max_tokens = j.max_completion_tokens; delete j.max_completion_tokens; }
  let up;
  try {
    up = await fetch("https://api.sarvam.ai/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${SARVAM}`, "content-type": "application/json" },
      body: JSON.stringify(j),
      signal: AbortSignal.timeout(90000),
    });
  } catch (e) { log("sarvam relay", e.message); return send(res, 502, { error: { message: "upstream unreachable" } }); }
  res.writeHead(up.status, { "content-type": up.headers.get("content-type") || "application/json", "cache-control": "no-store" });
  let first = 0, bytes = 0;
  try {
    for await (const chunk of up.body) { if (!first) first = Date.now() - t0; bytes += chunk.length; res.write(chunk); }
  } catch (e) { log("sarvam relay stream", e.message); }
  res.end();
  log(`sarvam ${up.status} first byte ${first} ms, done ${Date.now() - t0} ms, ${bytes} B, ${(j.messages || []).length} msgs`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
  try {
    if (url.pathname === "/health") return send(res, 200, { ok: true, provisioned: !!COMPOSIO, model: MODELS[modelIx % MODELS.length], users: Object.keys(S.users).length, tasks: Object.keys(S.tasks).length, telegram: !!TG });

    // ---------- internal (from harness plugins, localhost only)
    if (url.pathname.startsWith("/internal/")) {
      const ip = req.socket.remoteAddress || "";
      if (!/127\.0\.0\.1|::1/.test(ip)) return send(res, 403, { error: "no" });
      if (url.pathname === "/internal/llm/chat/completions") return relaySarvam(req, res);
      const b = await body(req);
      if (url.pathname === "/internal/stream") {
        for (const { session, frame } of b) {
          const st = active.get(session);
          if (!st) continue;
          if (frame.type === "start") st.attemptText = "";
          if (frame.type === "chunk" && frame.chunk?.type === "text-delta") { const t = frame.chunk.text || ""; st.attemptText = (st.attemptText || "") + t; st.parser.push(t); }
          if (frame.type === "end") st.parser.push("\n");
        }
        return send(res, 200, { ok: true });
      }
      if (url.pathname === "/internal/reload") {
        loadEnv(); readKeys();
        await getHarness();
        if (TG && !tgRunning) telegramLoop();
        return send(res, 200, { ok: true, model: MODELS[0], telegram: !!TG });
      }
      if (url.pathname === "/internal/tool") {
        const out = await tool(b.tool, b.args || {}, b.session).catch((e) => `Tool error: ${e.message}`);
        return send(res, 200, typeof out === "string" ? out : JSON.stringify(out), "text/plain; charset=utf-8");
      }
      return send(res, 404, { error: "unknown" });
    }

    // ---------- the app (never from inside the box: the agent's terminal must not press the person's buttons)
    if (/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || "")) return send(res, 403, { error: "not from inside" });
    // every app route is per person: the token is an HMAC of their id under a secret only Vercel and the boxes hold
    let authUser = url.searchParams.get("user") || "";
    let bodyCache = null;
    if (req.method === "POST") { bodyCache = await body(req); authUser = String(bodyCache.user || authUser); }
    if (process.env.JACK_SECRET && url.pathname !== "/connections") {
      const given = String(req.headers["x-jack-token"] || url.searchParams.get("token") || "");
      const want = crypto.createHmac("sha256", process.env.JACK_SECRET).update(authUser).digest("hex").slice(0, 40);
      if (!authUser || given.length !== want.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want))) return send(res, 401, { error: "Please reopen Jack." });
    }
    if (url.pathname === "/ask" && req.method === "POST") {
      const b = bodyCache || await body(req);
      await withTimeout(hydrate(String(b.user || "anon").slice(0, 64)), 3000);
      const u = user(String(b.user || "anon").slice(0, 64));
      if (b.profile) u.profile = { ...u.profile, ...b.profile };
      save();
      if (b.profile) dbWrite("insert into people (id, name, city, profile, created, updated) values (?,?,?,?,?,?) on conflict(id) do update set name = excluded.name, city = excluded.city, profile = excluded.profile, updated = excluded.updated", [u.id, u.profile.name || null, u.profile.city || null, u.profile, u.created || Date.now(), Date.now()]);
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", ...CORS });
      let gone = false;
      res.on("close", () => { gone = true; });
      const emit = (o) => { if (!gone && !res.writableEnded) res.write(JSON.stringify(o) + "\n"); };
      // a new question while the last one is still running: wait for it (interrupts are graceful, never "busy")
      for (let i = 0; busy.has(u.id) && i < 240; i++) { if (i === 0) emit({ ev: "status", text: "Finishing the last one" }); await new Promise((r) => setTimeout(r, 250)); }
      if (gone) return;
      busy.add(u.id);
      const t0 = Date.now();
      const holder = holderFor(u, b.chat);
      try {
        await turn(u, String(b.question || "").slice(0, 4000), emit, holder, String(b.chat || "main").slice(0, 40));
        emit({ ev: "done", ms: Date.now() - t0 });
      } catch (e) {
        log("turn failed", e?.message);
        emit({ ev: e?.message === "deadline" ? "error" : "error", text: e?.message === "deadline" ? "That took too long on my side. Ask me again and I'll keep it quick." : "My brain hiccuped. Try that once more?" });
        // recover: next model in the rotation, a fresh harness, and a fresh conversation session
        modelIx++;
        try { await harness?.close(); } catch { /* already gone */ }
        harness = null;
        holder.session = null; save();
        getHarness().catch(() => {});
      } finally {
        busy.delete(u.id);
        res.end();
      }
      return;
    }
    if (url.pathname === "/live") {
      const u = String(url.searchParams.get("user") || "");
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", ...CORS });
      res.write(`data: ${JSON.stringify({ kind: "hello" })}\n\n`);
      if (!feeds.has(u)) feeds.set(u, new Set());
      feeds.get(u).add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 20000);
      req.on("close", () => { clearInterval(ping); feeds.get(u)?.delete(res); });
      return;
    }
    if (url.pathname === "/asr" && req.method === "POST") {
      const b = bodyCache || await body(req);
      if (!SARVAM || !b.audio || b.audio.length > 6_000_000) return send(res, 400, { error: "bad audio" });
      const form = new FormData();
      form.append("model", "saarika:v2.5");
      form.append("language_code", b.lang && b.lang !== "auto" ? b.lang : "unknown");
      form.append("file", new Blob([Buffer.from(b.audio, "base64")], { type: "audio/wav" }), "speech.wav");
      const r = await fetch("https://api.sarvam.ai/speech-to-text", { method: "POST", headers: { "api-subscription-key": SARVAM }, body: form });
      if (!r.ok) return send(res, 502, { error: "speech failed" });
      const j = await r.json();
      return send(res, 200, { text: j.transcript || "", language: j.language_code || null });
    }
    if (url.pathname === "/approve" && req.method === "POST") {
      const b = bodyCache || await body(req);
      const c = await approve(user(String(b.user)), String(b.card));
      return send(res, 200, { id: c.id, status: c.status, result: c.result });
    }
    if (url.pathname === "/dismiss" && req.method === "POST") {
      const b = bodyCache || await body(req);
      const c = S.cards[String(b.card)];
      if (c && c.user === String(b.user)) { c.status = "dismissed"; user(c.user).notes.push(`They declined your ${c.kind} card.`); save(); dbWrite("update cards set status = 'dismissed', updated = ? where id = ?", [Date.now(), c.id]); }
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/connect" && req.method === "POST") {
      const b = bodyCache || await body(req);
      const app = String(b.app || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
      const r = await mcp("COMPOSIO_MANAGE_CONNECTIONS", { toolkits: [{ name: app, action: "add" }] });
      const v = r?.data?.results?.[app] || {};
      const link = v.redirect_url || v.redirectUrl || v.auth_url || JSON.stringify(r).match(/https:\/\/[^"\s]+/)?.[0];
      if (!link) return send(res, 502, { error: "Couldn't start that connection." });
      return send(res, 200, { url: link });
    }
    if (url.pathname === "/connections") {
      const a = await connections(url.searchParams.get("fresh") === "1");
      return send(res, 200, { active: [...a] });
    }
    if (url.pathname === "/cards") {
      const u = String(url.searchParams.get("user") || "");
      return send(res, 200, { cards: Object.values(S.cards).filter((c) => c.user === u && c.status === "draft" && c.kind !== "connect" && Date.now() - c.created < 48 * 3600e3).sort((a, b) => b.created - a.created).slice(0, 6) });
    }
    // chat threads, so a chat can be reopened on any device and continued with its context
    if (url.pathname === "/chats/save" && req.method === "POST") {
      const b = bodyCache || await body(req);
      const u = String(b.user || ""), c = b.chat || {};
      const id = String(c.id || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40);
      if (!u || !id || !Array.isArray(c.pages)) return send(res, 400, { error: "bad chat" });
      S.threads ||= {};
      const mine = (S.threads[u] ||= {});
      mine[id] = { id, at: Number(c.at) || Date.now(), updated: Date.now(), pages: c.pages.slice(-40) };
      const firstLede = (c.pages[0]?.blocks || []).find((x) => x.type === "lede")?.text || c.pages[0]?.q || "";
      dbWrite("insert or replace into chats (id, user, title, pages, created, updated) values (?,?,?,?,?,?)", [`${u}:${id}`, u, String(firstLede).replace(/\*\*/g, "").slice(0, 200), clip(mine[id].pages, 900000), mine[id].at, Date.now()]);
      const ids = Object.values(mine).sort((a, b) => b.updated - a.updated).map((t) => t.id);
      for (const old of ids.slice(60)) delete mine[old];
      save();
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/metrics" && req.method === "POST") {
      // the phone's own timeline for a turn: when the text arrived and when sound actually started
      const b = bodyCache || await body(req);
      const t = b.timing || {}, n = (v) => (Number.isFinite(v) ? Math.round(v) : null);
      // every spoken line: what it said, which path made it, when it was queued, generated, played, and for how long
      (Array.isArray(b.speech) ? b.speech.slice(0, 40) : []).forEach((e, i) => dbWrite("insert into voice_events (user, chat, at, question, idx, text, kind, path, queued, synth_start, first_audio, synth_end, play_at, dur, pieces, cut, stopped, error) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [String(b.user || ""), String(b.chat || ""), Date.now(), String(b.question || t.q || "").slice(0, 200), i, String(e.text || "").slice(0, 300), e.kind, e.path, n(e.queued), n(e.synthStart), n(e.firstAudio), n(e.synthEnd), n(e.playAt), n(e.dur), n(e.pieces), e.cut ? 1 : 0, e.stopped ? 1 : 0, e.error || null]));
      dbWrite("insert into voice_metrics (user, chat, at, q, ack_text, ack_sound, say_text, say_sound, page, done, device) values (?,?,?,?,?,?,?,?,?,?,?)", [String(b.user || ""), String(b.chat || ""), Date.now(), String(t.q || "").slice(0, 200), n(t.ackText), n(t.ackSound), n(t.sayText), n(t.saySound), n(t.page), n(t.done), clip(b.device || {}, 400)]);
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/chats/delete" && req.method === "POST") {
      const b = bodyCache || await body(req);
      const mine = S.threads?.[String(b.user || "")];
      if (mine) { delete mine[String(b.id || "")]; save(); }
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/chats") {
      const u = String(url.searchParams.get("user") || "");
      await withTimeout(hydrate(u), 4000);
      const mine = Object.values(S.threads?.[u] || {}).sort((a, b) => b.updated - a.updated);
      return send(res, 200, { chats: mine });
    }
    if (url.pathname === "/history") {
      // everything Jack holds for this person, for the History screen: what it remembers, what it did, what it watches
      const u = String(url.searchParams.get("user") || "");
      await withTimeout(hydrate(u), 4000);
      const me = S.users[u];
      const cards = Object.values(S.cards).filter((c) => c.user === u && c.kind !== "connect").sort((a, b) => b.created - a.created).slice(0, 40)
        .map(({ id, kind, status, created, to, subject, title, start, when, app, tool, label, result, body: text }) => ({ id, kind, status, created, to, subject, title, start, when, app, tool, label, result, text: typeof text === "string" ? text.slice(0, 400) : undefined }));
      const tasks = Object.values(S.tasks).filter((t) => t.user === u && t.status !== "pending").sort((a, b) => b.created - a.created);
      return send(res, 200, { memory: me?.memory || [], cards, tasks, decisions: (me?.decisions || []).slice(-60).reverse() });
    }
    if (url.pathname === "/forget" && req.method === "POST") {
      const b = bodyCache || await body(req);
      const me = S.users[String(b.user)];
      const i = Number(b.index);
      if (me && Number.isInteger(i) && i >= 0 && i < me.memory.length) { dbWrite("update memory set forgotten = 1 where user = ? and fact = ?", [me.id, me.memory[i]]); me.memory.splice(i, 1); save(); }
      return send(res, 200, { memory: me?.memory || [] });
    }
    if (url.pathname === "/tasks") {
      const u = String(url.searchParams.get("user") || "");
      return send(res, 200, { tasks: Object.values(S.tasks).filter((t) => t.user === u && t.status !== "pending").sort((a, b) => b.created - a.created) });
    }
    if (url.pathname === "/telegram/link" && req.method === "POST") {
      const b = bodyCache || await body(req);
      if (!TG) return send(res, 200, { available: false });
      const code = crypto.randomBytes(3).toString("hex");
      S.tg[code] = String(b.user);
      save();
      return send(res, 200, { available: true, url: `https://t.me/${tgName}?start=${code}` });
    }
    return send(res, 404, { error: "not found" });
  } catch (e) {
    log("http error", url.pathname, e?.message);
    if (!res.headersSent) send(res, 500, { error: "Something broke on my side." });
    else res.end();
  }
});
server.listen(PORT, "0.0.0.0", () => log(`jack box on :${PORT}`));
getHarness().catch((e) => log("harness start failed", e.message));

// ------------------------------------------------------------------ Telegram bridge (long polling)
let tgName = "";
let tgRunning = false;
async function telegramLoop() {
  if (!TG || tgRunning) return;
  tgRunning = true;
  const me = await (await fetch(`https://api.telegram.org/bot${TG}/getMe`)).json().catch(() => null);
  tgName = me?.result?.username || "";
  log("telegram as", tgName);
  let offset = 0;
  for (;;) {
    try {
      const r = await (await fetch(`https://api.telegram.org/bot${TG}/getUpdates?timeout=50&offset=${offset}`)).json();
      for (const upd of r.result || []) {
        offset = upd.update_id + 1;
        const m = upd.message;
        if (!m?.text) continue;
        const chat = m.chat.id;
        const start = m.text.match(/^\/start\s+(\w+)/);
        if (start && S.tg[start[1]]) {
          const uid2 = S.tg[start[1]];
          user(uid2).telegram = chat;
          delete S.tg[start[1]];
          save();
          push(uid2, { kind: "telegram", linked: true });
          await tgSend(chat, `Hey ${user(uid2).profile?.name || ""}! Jack here 👋 You can text me anything now. I'll ping you here when your tasks move.`);
          continue;
        }
        const owner = Object.values(S.users).find((x) => x.telegram === chat);
        if (!owner) { await tgSend(chat, "Hey! Open Jack and tap “Link Telegram” first, then we're good."); continue; }
        if (busy.has(owner.id)) { await tgSend(chat, "One sec, still on your last one."); continue; }
        busy.add(owner.id);
        fetch(`https://api.telegram.org/bot${TG}/sendChatAction`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, action: "typing" }) }).catch(() => {});
        const blocks = [];
        let say = "";
        turn(owner, `${m.text}\n\n(They texted this on Telegram. Still write the page as usual; I'll turn it into a message.)`, (e) => {
          if (e.ev === "block") { blocks.push(e.block); push(owner.id, { kind: "tgblock", block: e.block }); }
          if (e.ev === "say") say += e.text;
        }).then(() => tgSend(chat, toText(blocks)))
          .catch(() => tgSend(chat, "Hmm, I tripped on that one. Try again?"))
          .finally(() => busy.delete(owner.id));
      }
    } catch (e) { log("telegram", e.message); await new Promise((r) => setTimeout(r, 3000)); }
  }
}
function toText(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.type === "lede") out.push(b.text.replace(/\*\*/g, ""));
    else if (b.type === "section") out.push(`\n${b.title}`);
    else if (b.type === "table") out.push((b.rows || []).map((r) => "• " + r.join(" · ")).join("\n"));
    else if (b.type === "cards" || b.type === "tiles" || b.type === "list" || b.type === "steps") out.push((b.items || []).map((i) => `• ${i.title}${i.meta ? ` (${i.meta})` : ""}${i.desc || i.sub ? ` – ${i.desc || i.sub}` : ""}`).join("\n"));
    else if (b.type === "stats") out.push((b.items || []).map((i) => `• ${i.value} ${i.label}`).join("\n"));
    else if (b.type === "callout") out.push(`\n${b.text}`);
    else if (b.type === "action" && b.kind === "email") out.push(`\n✉️ Draft to ${b.to} is waiting in the Jack app. Tap Send there.`);
    else if (b.type === "task") out.push(`\n🔁 ${b.title}: running ${b.schedule.toLowerCase()}. I'll ping you here.`);
  }
  return out.join("\n").trim().slice(0, 4000) || "Done.";
}
telegramLoop();
