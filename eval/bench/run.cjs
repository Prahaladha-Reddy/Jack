// Voice engine speed vs threads, and main-thread frame drops while it runs. Optional CPU throttle (phone-ish).
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const throttle = Number(process.argv[3] || 1);
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/profile", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  await p.goto(base + "/bench.html", { waitUntil: "load" });
  if (throttle > 1) { const s = await ctx.newCDPSession(p); await s.send("Emulation.setCPUThrottlingRate", { rate: throttle }); }
  for (const blur of [true, false]) {
    const r = await p.evaluate(([b]) => window.bench([7, 4, 3, 2], b), [blur]);
    for (const x of r) {
      const ms = x.out.reduce((a, o) => a + (o.ms || 0), 0), sec = x.out.reduce((a, o) => a + (o.sec || 0), 0);
      console.log(`throttle=${throttle} blur=${blur} threads=${x.threads}  speed ${(sec / (ms / 1000)).toFixed(2)}x realtime  per-sentence ms ${x.out.map((o) => o.ms + "/" + o.sec + "s").join(" ")}  frames ${JSON.stringify(x.f)}`);
    }
  }
  await ctx.close();
})();
