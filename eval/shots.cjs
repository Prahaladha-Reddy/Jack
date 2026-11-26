// Phone-size screenshots of the real app: onboarding, home, a live answer page (talks to the real box).
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const q = process.argv[3] || "Find me a good biryani place in Banjara Hills for 4 people tonight";
const tag = process.argv[4] || "a";
const out = __dirname + "/shots/";
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const logs = [];
  p.on("console", (m) => { if (m.type() === "error") logs.push(m.text()); });
  p.on("pageerror", (e) => logs.push("PAGEERROR " + e.message));
  await p.goto(base, { waitUntil: "load" });
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out + tag + "_1_onboarding.png" });
  await p.evaluate(() => localStorage.setItem("jack.profile", JSON.stringify({ id: "shot" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Meera", speak: false, lang: "unknown" })));
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(2500);
  await p.screenshot({ path: out + tag + "_2_home.png" });
  await p.click('button[aria-label="Type"]');
  await p.fill("input", q);
  await p.keyboard.press("Enter");
  await p.waitForTimeout(6000);
  await p.screenshot({ path: out + tag + "_3_working.png" });
  // wait until the dock is idle (no status) or 90s
  for (let i = 0; i < 90; i++) { const busy = await p.$(".mic.busy"); if (!busy && i > 3) break; await p.waitForTimeout(1000); }
  await p.waitForTimeout(3000);
  await p.screenshot({ path: out + tag + "_4_page.png" });
  await p.evaluate(() => document.querySelector(".scroller").scrollTo(0, 99999));
  await p.waitForTimeout(800);
  await p.screenshot({ path: out + tag + "_5_page_end.png" });
  await p.screenshot({ path: out + tag + "_6_full.png", fullPage: false });
  console.log("errors:", JSON.stringify(logs.slice(0, 8)));
  await b.close();
})();
