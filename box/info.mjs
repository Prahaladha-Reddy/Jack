import { Sandbox } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const id = fs.readFileSync(new URL("./sandbox_id.txt", import.meta.url), "utf8").trim();
const info = await Sandbox.getInfo(id);
console.log(JSON.stringify({ id, state: info.state, startedAt: info.startedAt, endAt: info.endAt, lifecycle: info.lifecycle }));
process.exit(0);
