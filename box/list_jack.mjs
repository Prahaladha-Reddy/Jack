// List every box tagged app=jack (the E2B account is shared: never touch untagged boxes).
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const r = await fetch("https://api.e2b.app/v2/sandboxes?metadata=" + encodeURIComponent("app=jack") + "&state=running,paused", { headers: { "X-API-Key": env.E2B_API_KEY } });
const list = await r.json();
for (const s of list) console.log(s.sandboxID, s.state, s.metadata?.user, s.templateID, s.startedAt);
