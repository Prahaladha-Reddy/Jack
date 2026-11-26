// Smoothness: scroll a real answer page with the CPU slowed 4x (about a mid-range phone) and count slow frames.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(base, { waitUntil: "load" });
  await p.waitForTimeout(2500);
  await p.click(".ur.row4 .rowmain").catch(() => {});      // open the most recent chat (has a full page)
  await p.waitForTimeout(2000);
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const r = await p.evaluate(async () => {
    const sc = document.querySelector(".scroller"), iv = [];
    let last = performance.now(), on = true;
    const tick = (t) => { iv.push(t - last); last = t; if (on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    for (let k = 0; k < 3; k++) { for (let y = 0; y <= 1400; y += 40) { sc.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); } for (let y = 1400; y >= 0; y -= 40) { sc.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); } }
    on = false;
    const s = [...iv].sort((a, b) => a - b);
    return { frames: iv.length, p50: Math.round(s[s.length >> 1]), p95: Math.round(s[Math.floor(s.length * 0.95)]), over33: iv.filter((x) => x > 33.4).length };
  });
  console.log(process.argv[3] || "build", JSON.stringify(r));
  await ctx.close();
})();
