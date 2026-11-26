// Push the current box code into every per-person Jack box (tagged app=jack, not the shared one) and restart its
// server. State on disk (memory, chats, sessions) is kept. Keys live only in the old process's memory, so the box
// comes back unprovisioned; /api/box sends them again the next time that person opens the app.
import { Sandbox } from "e2b";
import fs from "node:fs";
const root = new URL("../", import.meta.url);
const env = Object.fromEntries(fs.readFileSync(new URL(".env", root), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const r = await fetch("https://api.e2b.app/v2/sandboxes?metadata=" + encodeURIComponent("app=jack") + "&state=running,paused", { headers: { "X-API-Key": env.E2B_API_KEY } });
const boxes = (await r.json()).filter((s) => s.metadata?.app === "jack" && s.metadata?.user !== "shared");
const files = {
  "box/remote/server.mjs": "/home/user/jack/server.mjs",
  "box/remote/JACK.md": "/home/user/jack/JACK.md",
  "box/remote/jack.cordis.yml": "/home/user/jack/jack.cordis.yml",
  "box/plugins/jack-stream.ts": "/home/user/jack/plugins/jack-stream.ts",
  "box/plugins/jack-tools.ts": "/home/user/jack/plugins/jack-tools.ts",
};
await Promise.all(boxes.map(async (b) => {
  try {
    const sbx = await Sandbox.connect(b.sandboxID, { timeoutMs: 60 * 60_000 });
    for (const [l, p] of Object.entries(files)) await sbx.files.write(p, fs.readFileSync(new URL(l, root)));
    await sbx.commands.run("pkill -f '[n]ode server.mjs' ; pkill -f '[d]sh/lib/bin' ; sleep 1; true", { timeoutMs: 20000 }).catch(() => {});
    await sbx.commands.run("cd /home/user/jack && exec node server.mjs >> /home/user/jack/server.log 2>&1", { background: true, timeoutMs: 0 });
    let h = "";
    for (let i = 0; i < 20 && !h; i++) { await new Promise((r) => setTimeout(r, 1500)); try { const x = await fetch(`https://${sbx.getHost(8787)}/health`, { signal: AbortSignal.timeout(4000) }); if (x.ok) h = await x.text(); } catch {} }
    console.log(b.sandboxID, b.metadata.user, h || "NOT UP");
  } catch (e) { console.log(b.sandboxID, "FAILED", e.message); }
}));
process.exit(0);
