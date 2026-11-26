import { Sandbox } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const id = fs.readFileSync(new URL("./sandbox_id.txt", import.meta.url), "utf8").trim();
for (const h of [3, 12, 24]) {
  try { await Sandbox.setTimeout(id, h * 3600_000); console.log(`setTimeout ${h}h: OK`); }
  catch (e) { console.log(`setTimeout ${h}h: FAIL ${e.message.slice(0, 200)}`); }
}
const info = await Sandbox.getInfo(id);
console.log("info", JSON.stringify({ startedAt: info.startedAt, endAt: info.endAt, state: info.state, cpu: info.cpuCount, mem: info.memoryMB, lifecycle: info.lifecycle }));
process.exit(0);
