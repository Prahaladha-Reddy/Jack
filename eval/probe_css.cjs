// Print the computed layout of the home "Try" chips.
const { chromium } = require(process.env.PW);
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, isMobile: true });
  const p = await ctx.newPage();
  await p.goto("http://localhost:4173", { waitUntil: "load" });
  await p.waitForTimeout(2000);
  console.log(await p.evaluate(() => {
    const c = document.querySelector(".home .chips");
    if (!c) return "no chips";
    const cs = getComputedStyle(c);
    const kids = [...c.children].slice(0, 3).map((k) => { const r = k.getBoundingClientRect(); const s = getComputedStyle(k); return `${k.tagName}.${k.className} ${Math.round(r.width)}x${Math.round(r.height)} display=${s.display} flex=${s.flex} width=${s.width}`; });
    return `container display=${cs.display} dir=${cs.flexDirection} wrap=${cs.flexWrap} width=${c.getBoundingClientRect().width}\n` + kids.join("\n");
  }));
  await ctx.close();
})();
