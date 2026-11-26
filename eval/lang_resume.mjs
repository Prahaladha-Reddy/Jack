// The model follows "speak English" by itself, and a chat survives a server restart.
import { execSync } from "node:child_process";
const B = "https://8787-i8xe4f5i4s8xzv5itvuea.e2b.app", user = "lang" + Date.now(), chat = "c" + Date.now();
async function ask(q) {
  const t0 = Date.now(); let lede = "", say = "", ack = "", err = "";
  const txt = await (await fetch(B + "/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user, chat, question: q, profile: { name: "Prahalad", city: "Kadapa" } }) })).text();
  for (const l of txt.split("\n")) { if (!l.trim()) continue; const e = JSON.parse(l); if (e.ev === "block" && e.block.type === "lede") lede = e.block.text; if (e.ev === "say") say += e.text; if (e.ev === "ack") ack = e.text; if (e.ev === "error") err = e.text; }
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] YOU: ${q}\n   ack: ${ack}\n   says: ${say.slice(0, 140)}\n   lede: ${lede.slice(0, 100)}${err ? "\n   ERROR: " + err : ""}`);
}
await ask("Namaste Jack, kaise ho?");
await ask("Hello hello, speak in English, don't speak in Hindi");
await ask("What's the weather in Kadapa tomorrow?");
console.log("--- restarting the box server mid-chat ---");
execSync("node box/deploy.mjs", { stdio: "ignore" });
await ask("And the day after?");
