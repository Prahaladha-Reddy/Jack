// Does Jack SPEAK Hindi by default, even for English questions, and switch only when asked? One chat per question.
const B = process.argv[2] || "https://8787-i8xe4f5i4s8xzv5itvuea.e2b.app";
const deva = (t) => /[ऀ-ॿ]/.test(t), latinWords = (t) => (t.match(/[A-Za-z]{3,}/g) || []).length;
async function ask(user, chat, q) {
  const txt = await (await fetch(B + "/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, chat, question: q, profile: { name: "Prahalad", city: "Hyderabad" } }) })).text();
  let say = "", lang = "";
  for (const l of txt.split("\n")) { if (!l.trim()) continue; const e = JSON.parse(l); if (e.ev === "say") say += e.text; if (e.ev === "say_lang") lang = e.lang; }
  return { say, lang };
}
const QS = ["What's the gold rate in Hyderabad today?", "Find me a good biryani place for 4 tonight", "Any important emails today?", "Hey Jack, what can you do?", "Compare Ola S1 Pro and Ather 450X", "What's the weather in Kadapa tomorrow?", "Remind me to call mom at 7", "Best dermatologist in Kadapa?", "How do I renew my passport?", "Tell me a fun fact"];
let ok = 0;
await Promise.all(QS.map(async (q, i) => {
  const r = await ask("lang" + Date.now() + i, "c" + i + Date.now(), q);
  const pass = deva(r.say) && latinWords(r.say) <= 3;
  if (pass) ok++;
  console.log(pass ? "PASS" : "FAIL", `[${r.lang}]`, q, "→", r.say.slice(0, 70));
}));
console.log(`default Hindi: ${ok}/${QS.length}`);
const u = "lsw" + Date.now(), c = "sw" + Date.now();
await ask(u, c, "Hey Jack, how are you?");
const a = await ask(u, c, "Please speak in English from now on");
const b = await ask(u, c, "What's the gold rate today?");
console.log("after asking for English:", !deva(a.say) && !deva(b.say) ? "PASS" : "FAIL", "|", a.say.slice(0, 50), "|", b.say.slice(0, 50));
