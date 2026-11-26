// Decision-first test: a price watch (box-run quick checks), inbox triage, and the decisions in the next turn's context.
const B = process.argv[2] || "https://8787-i8xe4f5i4s8xzv5itvuea.e2b.app";
const user = "dec" + Date.now(), chat = "c" + Date.now();
async function ask(q) {
  const t0 = Date.now(); let lede = "", tools = [];
  const r = await fetch(B + "/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, chat, question: q, profile: { name: "Prahalad", city: "Hyderabad" } }) });
  const txt = await r.text();
  for (const l of txt.split("\n")) { if (!l.trim()) continue; const e = JSON.parse(l); if (e.ev === "block" && e.block.type === "lede") lede = e.block.text; if (e.ev === "trace") tools.push(e.tool); if (e.ev === "block" && e.block.type === "task") tools.push("CARD:" + e.block.title + (e.block.decisionFirst ? " (decision-first)" : "")); }
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${q}\n   tools ${JSON.stringify(tools)}\n   lede: ${lede}`);
}
await ask("Watch the iPhone 17 price on Amazon India every 2 minutes and tell me if it drops below 70000");
await ask("Any important emails today?");
console.log("waiting 170 s for the box's own quick checks...");
await new Promise((r) => setTimeout(r, 170_000));
const h = await (await fetch(`${B}/history?user=${user}`)).json();
for (const t of h.tasks) console.log("TASK", t.title, "| check:", JSON.stringify(t.check), "| runs", t.runs, "woke", t.woke, "| log:", JSON.stringify(t.log.map((l) => l.when + " " + l.text)));
for (const d of h.decisions) console.log("DECISION", new Date(d.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }), d.kind, "|", d.subject || "", "|", d.question, "->", d.choice, d.confidence != null ? d.confidence + "%" : "", "|", d.outcome || "");
await ask("What have you checked for me so far, and what did the quick models decide?");
