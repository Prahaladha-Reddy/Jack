// Run one shell command in the existing box: node box/sh.mjs "<cmd>" [timeoutSec]
import { Sandbox } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const id = (process.env.BOX_ID || fs.readFileSync(new URL("./sandbox_id.txt", import.meta.url), "utf8")).trim();
const sbx = await Sandbox.connect(id);
const r = await sbx.commands.run(process.argv[2], { timeoutMs: (Number(process.argv[3]) || 120) * 1000 }).catch((e) => e);
process.stdout.write((r.stdout || "") + (r.stderr || "") + (r.exitCode === undefined ? `\n[error] ${r.message || r}\n` : `\n[rc=${r.exitCode}]\n`));
