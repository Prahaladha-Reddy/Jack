// Control plane: every person gets their own always-on computer, an E2B sandbox from the "jack-box" snapshot.
// POST { user } -> { url, state, ms }. Stateless: E2B metadata is the registry.
//   found + running  -> return it
//   found + paused   -> resume from its memory snapshot (processes, harness, sessions intact)
//   none             -> create from the snapshot (Jack's server is already running inside), then write the keys
//                       into env.json, which the box server picks up within half a second.
// Plain REST + fetch, no SDK: the SDK's CommonJS build cannot load on Vercel's runtime.
const API = "https://api.e2b.app";
const TEMPLATE = "jack-box";
const MAX_BOXES = Number(process.env.JACK_MAX_BOXES || 12);
import crypto from "node:crypto";
const token = (user) => crypto.createHmac("sha256", process.env.JACK_SECRET || "dev").update(user).digest("hex").slice(0, 40);
const KEYS = ["JACK_SECRET", "OPENROUTER_API_KEY", "COMPOSIO_API_KEY", "VLLM_SR_API_KEY", "SARVAM_API_KEY", "TELEGRAM_BOT_TOKEN", "JACK_MODELS", "JACK_PROVIDER", "TURSO_URL", "TURSO_TOKEN"];

const e2b = async (method, path, body) => {
  const r = await fetch(API + path, {
    method,
    headers: { "X-API-Key": process.env.E2B_API_KEY, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`e2b ${method} ${path} ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
};
const host = (id, port = 8787) => `https://${port}-${id}.e2b.app`;

async function list(meta) {
  const q = new URLSearchParams({ metadata: new URLSearchParams(meta).toString() });
  q.set("state", "running,paused");
  const r = await e2b("GET", `/v2/sandboxes?${q}`);
  return Array.isArray(r) ? r : r.sandboxes || r.items || [];
}

async function healthy(url, ms, needKeys = true) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url + "/health", { signal: AbortSignal.timeout(2500) }); if (r.ok) { const j = await r.json(); if (!needKeys || j.provisioned) return j; } } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

async function provision(created) {
  const env = {};
  for (const k of KEYS) if (process.env[k]) env[k] = process.env[k];
  const headers = { "content-type": "application/octet-stream" };
  if (created.envdAccessToken) headers["X-Access-Token"] = created.envdAccessToken;
  const r = await fetch(`${host(created.sandboxID, 49983)}/files?path=${encodeURIComponent("/home/user/jack/env.json")}&username=user`, {
    method: "POST", headers, body: JSON.stringify(env), signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`provision ${r.status} ${(await r.text()).slice(0, 200)}`);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const user = String((req.body || {}).user || "");
  if (!/^[a-z0-9]{6,40}$/i.test(user)) return res.status(400).json({ error: "bad user" });
  const t0 = Date.now();
  try {
    const mine = (await list({ app: "jack", user }))[0];
    if (mine) {
      const id = mine.sandboxID;
      // connect resumes a paused box and returns its file-access token either way
      const info = await e2b("POST", `/v2/sandboxes/${id}/connect`, { timeout: 3600 }).catch(() => null);
      let h = await healthy(host(id), 8000, false);
      // a box whose server restarted (an update or a crash) has lost its keys, which live only in memory: send them again
      if (h && !h.provisioned) { await provision({ sandboxID: id, ...(info || {}) }).catch((e) => console.error("reprovision", e?.message)); h = await healthy(host(id), 6000); }
      return res.json({ url: host(id), token: token(user), state: mine.state === "paused" ? "resumed" : "running", ms: Date.now() - t0, provisioned: !!h?.provisioned });
    }
    const all = await list({ app: "jack" });
    if (all.length >= MAX_BOXES) {
      const shared = all.find((s) => s.metadata?.user === "shared") || all[0];
      if (shared.state === "paused") await e2b("POST", `/v2/sandboxes/${shared.sandboxID}/connect`, { timeout: 3600 });
      return res.json({ url: host(shared.sandboxID), token: token(user), state: "shared", ms: Date.now() - t0 });
    }
    const created = await e2b("POST", "/v2/sandboxes", {
      templateID: TEMPLATE, metadata: { app: "jack", user }, timeout: 3600,
      autoPause: true, autoResume: { enabled: true },
    });
    const bootMs = Date.now() - t0;
    await provision(created);
    const h = await healthy(host(created.sandboxID), 10000);
    return res.json({ url: host(created.sandboxID), token: token(user), state: "created", ms: Date.now() - t0, bootMs, provisioned: !!h?.provisioned });
  } catch (e) {
    console.error("box", e?.message);
    return res.status(502).json({ error: "Couldn't start your computer just now." });
  }
}
