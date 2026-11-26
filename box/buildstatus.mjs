import { Template } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const s = await Template.getBuildStatus({ templateId: "zzdqgio4wb4qg6zbfjyh", buildId: "217c53d4-d30a-495f-ab53-631216f25abd" }, { logsOffset: 0 }).catch(e => ({ err: e.message }));
console.log(s.status || s.err, JSON.stringify(s.reason || ""));
for (const l of (s.logEntries || s.logs || []).slice(-25)) console.log(typeof l === "string" ? l : (l.message || JSON.stringify(l)).slice(0, 200));
