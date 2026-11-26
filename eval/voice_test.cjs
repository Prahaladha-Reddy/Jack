// Proves the in-browser voice: waits for the Hima model to load, asks a question with speech ON, and records
// when each audio clip starts playing (by instrumenting AudioBufferSourceNode.start) relative to the ask.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "https://jack-assistant-three.vercel.app";
(async () => {
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.addInitScript(() => {
    window.__plays = [];
    const orig = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when) { window.__plays.push({ at: performance.now(), dur: this.buffer?.duration || 0 }); return orig.apply(this, arguments); };
  });
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => localStorage.setItem("jack.profile", JSON.stringify({ id: "voice" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: true, lang: "unknown" })));
  await p.reload({ waitUntil: "load" });
  const t0 = Date.now();
  // wait for the voice chip to disappear (model ready) or 240 s
  for (let i = 0; i < 240; i++) { const chip = await p.$(".pillnote"); if (!chip && i > 3) break; await p.waitForTimeout(1000); }
  console.log("voice ready after", Math.round((Date.now() - t0) / 1000), "s");
  await p.click('button[aria-label="Type"]');
  await p.fill("input", "What's the 22K gold rate in Hyderabad today?");
  const askAt = await p.evaluate(() => performance.now());
  await p.keyboard.press("Enter");
  for (let i = 0; i < 70; i++) { await p.waitForTimeout(1000); const busy = await p.$(".mic.busy"); if (!busy && i > 5) break; }
  await p.waitForTimeout(4000);
  const plays = await p.evaluate(() => window.__plays);
  console.log("clips played:", plays.length);
  for (const x of plays) console.log(`  +${((x.at - askAt) / 1000).toFixed(2)} s  (${x.dur.toFixed(2)} s of audio)`);
  console.log("errors:", JSON.stringify(await p.evaluate(() => (window.__errs || []))));
  await b.close();
})();
