// Seconds from send to: first text on screen, first photo visible; plus how many photos and any "check" wording.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const QS = (process.argv[3] || "Show me photos of Hampi|Gandikota fort ki photos dikhao|Show me pictures of Paradise biryani Hyderabad").split("|");
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.setItem("jack.profile", JSON.stringify({ id: "pt" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: false, lang: "unknown" })); });
  await p.reload({ waitUntil: "load" }); await p.waitForTimeout(2000);
  for (const q of QS) {
    await p.click('button[aria-label="Type"]'); await p.fill(".composer input", q);
    const t0 = Date.now(); await p.keyboard.press("Enter");
    let text = null, photo = null;
    for (let i = 0; i < 300; i++) {
      const s = await p.evaluate(() => { const t = [...document.querySelectorAll(".turn")].pop(); return { lede: !!t?.querySelector(".lede"), img: !!t?.querySelector(".gtile img.on") }; });
      if (s.lede && text == null) text = (Date.now() - t0) / 1000;
      if (s.img && photo == null) photo = (Date.now() - t0) / 1000;
      if (text != null && photo != null) break;
      if (!(await p.$(".navpill .mic.busy")) && Date.now() - t0 > 4000 && photo == null && i > 50) break;
      await p.waitForTimeout(100);
    }
    for (let i = 0; i < 60; i++) { if (!(await p.$(".navpill .mic.busy"))) break; await p.waitForTimeout(500); }
    const r = await p.evaluate(() => { const t = [...document.querySelectorAll(".turn")].pop(); return { n: t?.querySelectorAll(".gtile").length || 0, check: /check|filter|verif/i.test(t?.innerText || "") }; });
    console.log(`${q.padEnd(50)} text ${text}s  photos ${photo}s  count ${r.n}  mentions-checks ${r.check}`);
    await p.click('button[aria-label="Home"]'); await p.waitForTimeout(600);
  }
  await ctx.close();
})();
