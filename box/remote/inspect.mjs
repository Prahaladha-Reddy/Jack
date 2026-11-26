// Print a compact trace of one harness session: node inspect.mjs [sessionId|latest] [maxCalls]
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
const dir = process.env.SDIR || "/home/user/.dsh/sessions/--home-user-work--";
let id = process.argv[2];
if (!id || id === "latest") id = fs.readdirSync(dir).map(d => [d, fs.statSync(path.join(dir, d)).mtimeMs]).sort((a, b) => b[1] - a[1])[0][0];
const raw = zlib.zstdDecompressSync(fs.readFileSync(path.join(dir, id, "session.v4.jsonl.zstd"))).toString("utf8");
const max = Number(process.argv[3] || 12);
let calls = 0;
console.log("session", id);
for (const l of raw.split("\n")) {
  if (!l.trim()) continue;
  let e; try { e = JSON.parse(l); } catch { continue; }
  const t = e.type, d = e.data || {};
  if (t === "tool/call") { calls++; if (calls <= max) console.log("CALL", JSON.stringify(d).slice(0, 380)); }
  else if (t === "tool/result" && calls <= max) console.log("  RES", JSON.stringify(d).slice(0, 500));
  else if (t === "assistant/message") console.log("ASSIST", JSON.stringify(d.message?.content || d).slice(0, 600));
  else if (t === "agent/error" || t === "turn/end") console.log(t.toUpperCase(), JSON.stringify(d).slice(0, 300));
}
console.log("total tool calls", calls);
