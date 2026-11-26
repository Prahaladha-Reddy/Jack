// A full spoken answer on this machine: how many audio pieces played, how many gaps, first-sound timing; and whether
// any page element is wider than the phone (sideways scrolling).
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const q = process.argv[3] || "Gold rate in Hyderabad this week";
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await ctx.newPage();
  await p.goto(base, { waitUntil: "load" });
  await p.evaluate(() => { localStorage.setItem("jack.profile", JSON.stringify({ id: "vl" + Date.now(), name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: true, lang: "unknown" })); });
  await p.reload({ waitUntil: "load" });
  for (let i = 0; i < 90; i++) { const t = await p.textContent("header"); if (!/Voice \d/.test(t || "")) break; await p.waitForTimeout(1000); }
  await p.waitForTimeout(4000); // let the instant lines pre-make
  await p.click('button[aria-label="Type"]');
  await p.fill(".composer input", q);
  await p.keyboard.press("Enter");
  await p.waitForTimeout(48000);
  const r = await p.evaluate(() => ({ voice: window.__voice, wide: [...document.querySelectorAll(".scroller *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className).slice(0, 5) }));
  const t = await p.evaluate(() => JSON.parse(localStorage.getItem("jack.timing") || "null"));
  console.log(q, JSON.stringify(r), "timing", JSON.stringify(t));
  await ctx.close();
})();
