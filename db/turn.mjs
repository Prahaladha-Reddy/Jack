// Show one turn in full: the page blocks, tool calls with timings, decisions around it.
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
async function q(sql, args = []) {
  const r = await fetch(`${env.TURSO_URL}/v2/pipeline`, { method: "POST", headers: { authorization: `Bearer ${env.TURSO_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql, args: args.map((v) => ({ type: typeof v === "number" ? "integer" : "text", value: String(v) })) } }, { type: "close" }] }) });
  const res = (await r.json()).results[0].response.result; const cols = res.cols.map((c) => c.name);
  return res.rows.map((row) => Object.fromEntries(row.map((v, i) => [cols[i], v.value])));
}
const [t] = await q("select * from turns where chat = ? order by at limit 1 offset " + (process.argv[3] || 0), [process.argv[2]]);
console.log("Q:", t.question, "| total", t.ms, "ms |", t.model, "| route", t.route);
for (const b of JSON.parse(t.blocks)) console.log(" ", b.type.padEnd(8), JSON.stringify(b.text || b.title || b.items || b.rows || b.points || "").slice(0, 230));
const at = Number(t.at);
for (const c of await q("select at, tool, ms, args, substr(result,1,300) r from tool_calls where chat = ? and at >= ? order by at", [process.argv[2], at])) console.log(`TOOL +${((Number(c.at) - at) / 1000).toFixed(1)}s ${c.tool} ${c.ms}ms ${c.args.slice(0, 160)}\n     -> ${c.r.replace(/\s+/g, " ").slice(0, 260)}`);
for (const d of await q("select at, kind, choice, confidence from decisions where user = ? and at >= ? and at <= ? order by at", [t.user, at - 1000, at + Number(t.ms)])) console.log(`DECISION +${((Number(d.at) - at) / 1000).toFixed(1)}s ${d.kind} -> ${d.choice} ${d.confidence}%`);
