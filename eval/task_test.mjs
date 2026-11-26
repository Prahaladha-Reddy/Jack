// Always-on proof: start a 2-minute task, then listen on the live feed for scheduled updates (no further asks).
import fs from "node:fs";
const H = fs.readFileSync(new URL("../box/host.txt", import.meta.url), "utf8").trim();
const user = "tasktest" + Date.now().toString(36);
const t0 = Date.now();
const stamp = () => ((Date.now() - t0) / 1000).toFixed(0) + "s";
const feed = await fetch(`${H}/live?user=${user}`);
(async () => {
  const rd = feed.body.getReader(); const dec = new TextDecoder(); let buf = "";
  for (;;) { const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf("\n\n")) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i + 2); const d = ev.match(/^data: (.*)$/m); if (d) console.log(stamp(), "FEED", d[1].slice(0, 300)); } }
})();
const r = await fetch(`${H}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, question: "Every 2 minutes, check the current price of 1 gram 24K gold in Hyderabad and tell me if it changes", profile: { name: "Prahalad", city: "Hyderabad" } }) });
const text = await r.text();
for (const l of text.split("\n").filter(Boolean)) { const e = JSON.parse(l); if (e.ev === "block") console.log(stamp(), "BLOCK", e.block.type, (e.block.title || e.block.text || "").slice(0, 100)); if (e.ev === "done" || e.ev === "error") console.log(stamp(), e.ev, e.text || ""); }
await new Promise((r) => setTimeout(r, 6.5 * 60 * 1000));
const tasks = await (await fetch(`${H}/tasks?user=${user}`)).json();
console.log(stamp(), "TASKS", JSON.stringify(tasks).slice(0, 800));
process.exit(0);
