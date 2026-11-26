// Screenshot the built app (home, history, settings) for a side-by-side with the round-4 drafts.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const out = __dirname + "/shots/";
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.setItem("jack.profile", JSON.stringify({ id: "cmp" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: false, lang: "unknown" })); localStorage.setItem("jack.apps", JSON.stringify(["gmail", "googlecalendar"])); });
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(6000);
  await p.evaluate(() => document.querySelector(".toast")?.remove());
  await p.screenshot({ path: out + "cmp_home.png" });
  await p.click('button[aria-label="History"]'); await p.waitForTimeout(1500);
  await p.screenshot({ path: out + "cmp_history.png" });
  await p.click('button[aria-label="Settings"]'); await p.waitForTimeout(1200);
  await p.screenshot({ path: out + "cmp_settings.png" });
  await ctx.close();
})();
