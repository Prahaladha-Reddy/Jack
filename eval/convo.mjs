// One person, one conversation: Hinglish, Hindi, follow-ups that need context, and memory.
import fs from "node:fs";
const H = fs.readFileSync(new URL("../box/host.txt", import.meta.url), "utf8").trim();
const user = "convo" + Date.now().toString(36);
const turns = [
  "Hyderabad mein kal baarish hogi kya?",
  "Mujhe ek acha dermatologist chahiye Gachibowli mein",
  "Second wala kaisa hai? Reviews batao",
  "आज हैदराबाद में सोने का भाव क्या है?",
  "Remember that my mom lives in Vijayawada and her name is Lakshmi",
  "Where does my mom live, and what's her name?",
];
for (const q of turns) {
  const t0 = Date.now();
  const r = await fetch(H + "/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, question: q, profile: { name: "Prahalad", city: "Hyderabad" } }), signal: AbortSignal.timeout(150000) }).catch((e) => ({ ok: false, e }));
  if (!r.ok) { console.log("FAIL", q, r.e?.message || r.status); continue; }
  const text = await r.text();
  const ev = text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const blocks = ev.filter((e) => e.ev === "block").map((e) => e.block);
  const tools = ev.filter((e) => e.ev === "trace").map((e) => e.tool);
  const lede = blocks.find((b) => b.type === "lede")?.text || "";
  const say = ev.filter((e) => e.ev === "say").map((e) => e.text).join("");
  console.log(`\n> ${q}\n  ${((Date.now() - t0) / 1000).toFixed(1)}s tools=${JSON.stringify(tools)} blocks=${blocks.map((b) => b.type === "action" ? "action:" + b.kind : b.type).join(",")}\n  lede: ${lede.slice(0, 220)}\n  say: ${say.slice(0, 120)}`);
  const cards = blocks.find((b) => b.type === "cards");
  if (cards) console.log("  cards:", cards.items.map((i) => i.title).join(" | "));
}
process.exit(0);
