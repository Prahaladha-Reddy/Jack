// Phone screenshots of the real app on a real box: home, a number answer, a places answer, an email draft.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const out = __dirname + "/shots/";
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const logs = [];
  p.on("pageerror", (e) => logs.push("PAGEERROR " + e.message));
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem("jack.profile", JSON.stringify({ id: "ui" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: false, lang: "unknown" })); });
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(2500);
  await p.screenshot({ path: out + "r4_home.png" });
  async function ask(q, name) {
    await p.click('button[aria-label="Type"]');
    await p.fill(".composer input", q);
    await p.keyboard.press("Enter");
    await p.waitForTimeout(1200);
    await p.screenshot({ path: out + `r4_${name}_working.png` });
    for (let i = 0; i < 60; i++) { if (!(await p.$(".navpill .mic.busy"))) break; await p.waitForTimeout(1000); }
    await p.waitForTimeout(2500);
    const last = await p.$$(".turn");
    if (last.length) await last[last.length - 1].scrollIntoViewIfNeeded();
    await p.evaluate(() => { const t = [...document.querySelectorAll(".turn")].pop(); if (t) t.scrollIntoView({ block: "start" }); });
    await p.waitForTimeout(600);
    await p.screenshot({ path: out + `r4_${name}.png` });
    await p.evaluate(() => document.querySelector(".scroller").scrollBy(0, 600));
    await p.waitForTimeout(500);
    await p.screenshot({ path: out + `r4_${name}_2.png` });
    await p.click('button[aria-label="Home"]'); await p.waitForTimeout(800);
  }
  const qs = (process.argv[3] || "").split("|").filter(Boolean);
  if (qs.length) { let k = 0; for (const q of qs) await ask(q, "q" + (k++)); }
  else {
    await ask("Gold rate in Hyderabad this week", "gold");
    await ask("Good biryani for 4 tonight in Banjara Hills", "places");
    await ask("Draft an email to test@example.com saying I will be 10 minutes late", "mail");
  }
  console.log("errors", JSON.stringify(logs));
  await ctx.close();
})();
