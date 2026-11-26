// Push Jack's box code + keys into the running box, restart the server, verify /health from outside.
import { Sandbox } from "e2b";
import fs from "node:fs";
const root = new URL("../", import.meta.url);
const env = Object.fromEntries(fs.readFileSync(new URL(".env", root), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const learn = Object.fromEntries(fs.readFileSync("/Users/prahaladreddy/Developer/learn_voice/.env", "utf8").split("\n").filter(l => /^[A-Za-z_]+=/.test(l)).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "").trim()]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const id = fs.readFileSync(new URL("box/sandbox_id.txt", root), "utf8").trim();
const sbx = await Sandbox.connect(id, { timeoutMs: 60 * 60_000 });
const files = {
  "box/remote/server.mjs": "/home/user/jack/server.mjs",
  "box/remote/JACK.md": "/home/user/jack/JACK.md",
  "box/remote/jack.cordis.yml": "/home/user/jack/jack.cordis.yml",
  "box/plugins/jack-stream.ts": "/home/user/jack/plugins/jack-stream.ts",
  "box/plugins/jack-tools.ts": "/home/user/jack/plugins/jack-tools.ts",
};
for (const [l, r] of Object.entries(files)) await sbx.files.write(r, fs.readFileSync(new URL(l, root)));
const boxEnv = {
  OPENROUTER_API_KEY: env.OPENROUTER_API_KEY || learn.OPENROUTER,
  COMPOSIO_API_KEY: env.COMPOSIO_API_KEY,
  VLLM_SR_API_KEY: env.VLLM_SR_API_KEY,
  SARVAM_API_KEY: env.SARVAM_API_KEY,
  TURSO_URL: env.TURSO_URL,
  TURSO_TOKEN: env.TURSO_TOKEN,
  TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN || "",
  JACK_MODELS: env.JACK_MODELS || "",
  JACK_PROVIDER: env.JACK_PROVIDER || "",
};
const envLines = Object.entries(boxEnv).filter(([, v]) => v).map(([k, v]) => `export ${k}='${v}'`).join("\n") + "\n";
await sbx.files.write("/home/user/jack/env.sh", envLines);
await sbx.commands.run("chmod 600 /home/user/jack/env.sh; pkill -f '[n]ode server.mjs' ; pkill -f '[d]sh/lib/bin' ; sleep 1; true", { timeoutMs: 20000 }).catch(() => {});
await sbx.commands.run("cd /home/user/jack && . ./env.sh && exec node server.mjs >> /home/user/jack/server.log 2>&1", { background: true, timeoutMs: 0 });
const host = `https://${sbx.getHost(8787)}`;
for (let i = 0; i < 40; i++) {
  await new Promise(r => setTimeout(r, 1500));
  try { const r = await fetch(host + "/health", { signal: AbortSignal.timeout(5000) }); if (r.ok) { console.log("UP", host, await r.text()); break; } } catch {}
  if (i === 39) console.log("NOT UP");
}
const tail = await sbx.commands.run("tail -20 /home/user/jack/server.log", { timeoutMs: 10000 });
console.log(tail.stdout);
fs.writeFileSync(new URL("box/host.txt", root), host);
process.exit(0);
