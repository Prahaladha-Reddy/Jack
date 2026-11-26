// Where does a turn's time go? Prints every event from /ask with its time since send.
const B = process.argv[2], q = process.argv[3] || "Hyderabad mein kal baarish hogi kya?";
const t0 = Date.now(); const at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
const r = await fetch(B + "/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: "timeline" + Date.now(), chat: "t" + Date.now(), question: q }) });
const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "", firstSay = 0, says = "";
for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
  let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l.trim()) continue; const e = JSON.parse(l);
    if (e.ev === "say") { if (!firstSay) { firstSay = 1; console.log(at(), "say starts"); } says += e.text; continue; }
    console.log(at(), e.ev, e.ev === "block" ? e.block.type + " " + String(e.block.text || e.block.title || "").slice(0, 60) : (e.text || e.tool || e.ms || "")); } }
console.log("say:", says);
