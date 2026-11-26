// Ask the Jack database a question: node db/q.mjs "select ..."
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const r = await fetch(`${env.TURSO_URL}/v2/pipeline`, { method: "POST", headers: { authorization: `Bearer ${env.TURSO_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql: process.argv[2] } }, { type: "close" }] }) });
const j = await r.json(); const res = j.results[0];
if (res.type === "error") { console.log("ERROR", res.error.message); process.exit(1); }
const cols = res.response.result.cols.map((c) => c.name);
for (const row of res.response.result.rows) console.log(cols.map((c, i) => `${c}=${String(row[i].value ?? "null").slice(0, 90)}`).join("  "));
