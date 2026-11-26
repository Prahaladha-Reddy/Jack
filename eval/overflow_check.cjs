// Overflow test on real answers: ask varied questions on a narrow phone and fail on anything wider than the screen.
// Saves one screenshot per answer (top of the page) for a visual check.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const width = Number(process.argv[3] || 360);
const QS = [
  "Tell me about New Lazeez Family Restaurant in Kadapa, rating, phone and menu prices",
  "Gold rate in Hyderabad this week",
  "Veg biryani places in Hyderabad with price and timings",
  "Compare Ola S1 Pro and Ather 450X on range, price, charging time and top speed",
  "Best dermatologist in Kadapa with phone numbers",
  "Documents needed to renew a passport in India",
  "iPhone 17 price on Amazon, Flipkart and Croma",
  "Plan my Saturday in Hyderabad with timings",
];
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.setItem("jack.profile", JSON.stringify({ id: "ov" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: false, lang: "unknown" })); });
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(2000);
  let bad = 0;
  for (let k = 0; k < QS.length; k++) {
    await p.click('button[aria-label="Type"]');
    await p.fill(".composer input", QS[k]);
    await p.keyboard.press("Enter");
    await p.waitForTimeout(2500);
    for (let i = 0; i < 70; i++) { if (!(await p.$(".navpill .mic.busy"))) break; await p.waitForTimeout(1000); }
    await p.waitForTimeout(2500);
    const wide = await p.evaluate((w) => {
      const out = [];
      for (const e of document.querySelectorAll(".turn:last-of-type *")) {
        const r = e.getBoundingClientRect();
        if (r.width > 0 && (r.right > w + 1 || r.left < -1)) out.push((e.className || e.tagName).toString().slice(0, 30) + ":" + (e.textContent || "").trim().slice(0, 24));
      }
      return out.slice(0, 4);
    }, width);
    if (wide.length) bad++;
    console.log(wide.length ? "OVERFLOW" : "ok      ", QS[k].slice(0, 50), wide.length ? JSON.stringify(wide) : "");
    await p.evaluate(() => { const t = [...document.querySelectorAll(".turn")].pop(); if (t) t.scrollIntoView({ block: "start" }); });
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${__dirname}/shots/ov_${k}.png` });
    await p.click('button[aria-label="Home"]'); await p.waitForTimeout(600);
  }
  console.log(`overflow: ${bad}/${QS.length} answers at ${width}px`);
  await ctx.close();
})();
