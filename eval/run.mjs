// Jack eval: real requests against the live box. Measures speed and page quality per request.
import fs from "node:fs";
const H = fs.readFileSync(new URL("../box/host.txt", import.meta.url), "utf8").trim();
const tag = process.argv[2] || "run";
const CASES = [
  { id: "biryani", q: "Find me a good biryani place in Banjara Hills for 4 people tonight", want: ["cards"] },
  { id: "smalltalk", q: "hey jack, what's up?", want: [] },
  { id: "compare", q: "Compare Ola S1 Pro and Ather 450X for city riding", want: ["table"] },
  { id: "task", q: "Keep an eye on the iPhone 17 price on Amazon India and tell me if it drops below 70k", want: ["task"] },
  { id: "inbox", q: "Any important emails I missed today?", want: ["action"] },
  { id: "draft", q: "Email my landlord Ravi at ravi.landlord@example.com that this month's rent will be 3 days late, sorry", want: ["action"] },
  { id: "plumber", q: "Need a plumber in Kondapur, kitchen sink is leaking", want: ["cards"] },
];
const only = process.argv[3] ? process.argv[3].split(",") : null;
const rows = [];
for (const c of CASES.filter(c => !only || only.includes(c.id))) {
  const t0 = Date.now();
  const r = await fetch(H + "/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: `eval-${tag}-${c.id}`, question: c.q, profile: { name: "Prahalad", city: "Hyderabad" } }), signal: AbortSignal.timeout(150000) }).catch(e => ({ ok: false, err: e }));
  const row = { id: c.id, firstSay: null, firstBlock: null, total: null, blocks: [], tools: [], errors: [], say: "" };
  if (!r.ok) { row.errors.push(String(r.err || r.status)); rows.push(row); continue; }
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
  for (;;) {
    let chunk; try { chunk = await reader.read(); } catch (e) { row.errors.push("stream: " + e.message); break; }
    const { done, value } = chunk; if (done) break;
    buf += dec.decode(value, { stream: true }); let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!l) continue;
      const e = JSON.parse(l); const t = Date.now() - t0;
      if (e.ev === "say") { row.firstSay ??= t; row.say += e.text; }
      if (e.ev === "block") { row.firstBlock ??= t; row.blocks.push(e.block.type === "action" ? "action:" + e.block.kind : e.block.type); if (e.block.type === "lede") row.lede = e.block.text; }
      if (e.ev === "ack") row.ack ??= t;
      if (e.ev === "trace") row.tools.push(e.tool);
      if (e.ev === "error") row.errors.push(e.text);
      if (e.ev === "done") row.total = t;
    }
  }
  row.total ??= Date.now() - t0;
  const has = (t) => row.blocks.some(b => b === t || b.startsWith(t + ":"));
  row.formatOk = has("lede") && has("next") && row.say.length > 0;
  const dev = (row.lede || "").match(/[\u0900-\u097F]/g)?.length || 0;
  row.langOk = dev < 0.3 * (row.lede || "x").replace(/\s/g, "").length; // English question -> English page
  row.wantOk = c.want.every(w => has(w));
  rows.push(row);
  console.log(JSON.stringify({ ...row, say: row.say.slice(0, 80) }));
}
fs.writeFileSync(new URL(`./${tag}.json`, import.meta.url), JSON.stringify(rows, null, 1));
const ok = rows.filter(r => r.formatOk).length, want = rows.filter(r => r.wantOk).length;
const med = (a) => { const s = a.filter(x => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const lang = rows.filter(r => r.langOk).length;
console.log(`SUMMARY ${tag}: format ${ok}/${rows.length}, english page ${lang}/${rows.length}, expected blocks ${want}/${rows.length}, median first-say ${med(rows.map(r => r.firstSay))} ms, median total ${med(rows.map(r => r.total))} ms`);
