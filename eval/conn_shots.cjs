// Connection status: home starts with no remembered apps, must flip to "Connected" by itself; onboarding Google step.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const out = __dirname + "/shots/";
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const logs = [];
  p.on("pageerror", (e) => logs.push("PAGEERROR " + e.message));
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem("jack.profile", JSON.stringify({ id: "conn" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: false, lang: "unknown" })); });
  await p.reload({ waitUntil: "load" });
  const t0 = Date.now();
  await p.waitForSelector(".conn.on", { timeout: 30000 }).catch(() => logs.push("no badge in 30s"));
  console.log("badge after", Date.now() - t0, "ms");
  await p.waitForTimeout(300);
  await p.screenshot({ path: out + "conn_home.png" });
  // onboarding Google step
  await p.evaluate(() => localStorage.removeItem("jack.profile"));
  await p.reload({ waitUntil: "load" });
  await p.fill("input", "Prahalad"); await p.keyboard.press("Enter"); await p.waitForTimeout(900);
  await p.fill("input", "Hyderabad"); await p.keyboard.press("Enter");
  await p.waitForSelector(".glinks", { timeout: 30000 }).catch(() => logs.push("no glinks"));
  await p.waitForTimeout(900);
  await p.screenshot({ path: out + "conn_onboarding.png" });
  console.log("errors:", JSON.stringify(logs));
  await b.close();
})();
