// Draft an email, decline it, reload, reopen the chat from Recent: the card must show its outcome, not "Send it".
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem("jack.profile", JSON.stringify({ id: "card" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: false, lang: "unknown" })); });
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(1500);
  await p.click('button[aria-label="Type"]');
  await p.fill(".composer input", "Draft an email to test@example.com saying I will be 10 minutes late");
  await p.keyboard.press("Enter");
  await p.waitForSelector(".card.act .btn.ghost", { timeout: 60000 });
  for (let i = 0; i < 60; i++) { if (!(await p.$(".mic.busy"))) break; await p.waitForTimeout(1000); }
  await p.click(".card.act .btn.ghost");            // "Not now"
  await p.waitForTimeout(2500);
  console.log("before reload:", (await p.textContent(".card.act .btns")).trim());
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(2500);
  await p.click(".hrow");                            // Recent on home
  await p.waitForTimeout(3000);
  console.log("after reload, opened from Recent:", (await p.textContent(".card.act .btns")).trim());
  await p.screenshot({ path: __dirname + "/shots/card_after_reload.png" });
  await ctx.close();
})();
