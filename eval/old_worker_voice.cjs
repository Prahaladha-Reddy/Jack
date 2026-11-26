// Reproduce the phone: new app + the OLD cached engine file (no request ids). Does Jack speak?
const { chromium } = require(process.env.PW);
const fs = require("fs");
const base = process.argv[2] || "http://localhost:4173";
const old = process.argv[3] !== "new";
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, args: ["--autoplay-policy=no-user-gesture-required"] });
  if (old) await ctx.route(/\/hima\/worker\.js/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", headers: { "Cross-Origin-Embedder-Policy": "credentialless", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin" }, body: fs.readFileSync(__dirname + "/bench/worker_old.js", "utf8") }));
  const p = await ctx.newPage();
  const logs = [];
  p.on("console", (m) => { logs.push(m.type() + ": " + m.text().slice(0, 160)); });
  p.on("response", (r) => { if (r.status() >= 400) logs.push("HTTP " + r.status() + " " + r.url().slice(0, 120)); });
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem("jack.profile", JSON.stringify({ id: "voice" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: true, lang: "unknown" })); });
  await p.reload({ waitUntil: "load" });
  for (let i = 0; i < 90; i++) { const t = await p.textContent("header"); if (!/Voice \d/.test(t || "")) break; await p.waitForTimeout(1000); }
  await p.click('button[aria-label="Type"]');
  await p.fill(".composer input", "hey jack, what's up?");
  await p.keyboard.press("Enter");
  await p.waitForTimeout(20000);
  logs.push("header: " + (await p.textContent("header")));
  logs.push("audio buffer ms: " + JSON.stringify(await p.evaluate(() => { const c = new AudioContext({ sampleRate: 24000, latencyHint: "playback" }); const d = new AudioContext({ sampleRate: 24000 }); const r = { playback: Math.round(c.baseLatency * 1000), interactive: Math.round(d.baseLatency * 1000) }; c.close(); d.close(); return r; })));
  logs.push("page: " + ((await p.textContent(".scroller")) || "").slice(0, 200));
  console.log(old ? "OLD engine file:" : "NEW engine file:", JSON.stringify(await p.evaluate(() => window.__voice)), "errors", JSON.stringify(logs));
  await ctx.close();
})();
