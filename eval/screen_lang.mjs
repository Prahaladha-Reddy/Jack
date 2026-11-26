// Screen English by default, voice Hindi by default, both switch only when asked.
const B = "https://8787-i8xe4f5i4s8xzv5itvuea.e2b.app", user = "scr" + Date.now(), chat = "c" + Date.now();
const deva = (t) => /[ऀ-ॿ]/.test(t);
async function ask(q) {
  const txt = await (await fetch(B + "/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, chat, question: q, profile: { name: "Prahalad", city: "Hyderabad" } }) })).text();
  let say = "", screen = [];
  for (const l of txt.split("\n")) { if (!l.trim()) continue; const e = JSON.parse(l); if (e.ev === "say") say += e.text; if (e.ev === "block") screen.push(JSON.stringify(e.block)); }
  const hindiBlocks = screen.filter((b) => deva(b)).length;
  console.log(`YOU: ${q}\n   screen: ${screen.length - hindiBlocks}/${screen.length} blocks English${hindiBlocks ? ` (${hindiBlocks} in Hindi)` : ""}  |  voice: ${deva(say) ? "Hindi" : "English"}: ${say.slice(0, 80)}\n   next: ${(screen.find((b) => b.includes('"next"')) || "").slice(0, 140)}`);
}
await ask("आज हैदराबाद में सोने का भाव क्या है?");
await ask("Banjara Hills mein acha biryani kahan milega?");
await ask("Isko Hindi mein dikhao screen pe");
