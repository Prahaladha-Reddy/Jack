// Start a fresh box from the jack-box image and keep its id in box/sandbox_id.txt
import { Sandbox } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const sbx = await Sandbox.create("jack-box", { timeoutMs: 60 * 60_000, lifecycle: { onTimeout: "pause" } });
fs.writeFileSync(new URL("./sandbox_id.txt", import.meta.url), sbx.sandboxId);
console.log("box", sbx.sandboxId, "host", sbx.getHost(8787));
const r = await sbx.commands.run("free -m | head -2; nproc; node -v; cd ~/jack && ls node_modules/@deepseek-ai | tr '\\n' ' ' | head -c 1500; echo; npx dsh --version", { timeoutMs: 120000 }).catch(e => e);
console.log(r.stdout, r.stderr, r.exitCode);
