// Chat threads end to end on a real box: new chat, follow-up in the same chat (context), History, reload survives.
// Also counts voice gaps (__voice) and main-thread long frames while answering.
const { chromium } = require(process.env.PW);
const base = process.argv[2] || "http://localhost:4173";
const out = __dirname + "/shots/";
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/bench/profile", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await ctx.newPage();
  const logs = [];
  p.on("pageerror", (e) => logs.push("PAGEERROR " + e.message));
  await p.goto(base, { waitUntil: "load" });
  const uid = "thread" + Date.now();
  await p.evaluate((u) => { localStorage.clear(); localStorage.setItem("jack.profile", JSON.stringify({ id: u, name: "Prahalad", city: "Hyderabad", voice: "Siddharth", speak: true, lang: "unknown" })); }, uid);
  await p.reload({ waitUntil: "load" });
  // wait for the voice to be ready (cached model)
  for (let i = 0; i < 120; i++) { const t = await p.textContent("header"); if (!/Voice \d/.test(t || "")) break; await p.waitForTimeout(1000); }
  await p.evaluate(() => { window.__frames = []; let l = performance.now(); const t = (n) => { window.__frames.push(n - l); l = n; requestAnimationFrame(t); }; requestAnimationFrame(t); });
  async function askIt(q) {
    await p.click('button[aria-label="Type"]');
    await p.fill(".composer input", q);
    await p.keyboard.press("Enter");
    const t0 = Date.now();
    await p.waitForTimeout(3000);
    for (let i = 0; i < 120; i++) { const busy = await p.$(".mic.busy"); if (!busy) break; await p.waitForTimeout(1000); }
    await p.waitForTimeout(12000); // let the voice finish
    return Date.now() - t0;
  }
  const a = await askIt("Hyderabad mein kal baarish hogi kya?");
  const b = await askIt("Aur parso ka kya?");
  const turns = await p.$$eval(".turn", (els) => els.map((e) => (e.querySelector(".ask-q")?.textContent || "") + " => " + (e.querySelector(".lede")?.textContent || "")));
  const voice = await p.evaluate(() => window.__voice);
  const fr = await p.evaluate(() => { const f = window.__frames.slice(5); const s = [...f].sort((x, y) => x - y); return { n: f.length, over34: f.filter((x) => x > 34).length, over50: f.filter((x) => x > 50).length, p95: Math.round(s[Math.floor(s.length * 0.95)]), worst: Math.round(s[s.length - 1]) }; });
  console.log("turn ms", a, b);
  console.log("turns", JSON.stringify(turns, null, 1));
  console.log("voice", JSON.stringify(voice), "frames", JSON.stringify(fr));
  await p.evaluate(() => document.querySelector(".scroller").scrollTo(0, 0));
  await p.screenshot({ path: out + "thread_top.png" });
  await p.evaluate(() => document.querySelector(".scroller").scrollTo(0, 1e6));
  await p.screenshot({ path: out + "thread_end.png" });
  await p.click('button[aria-label="New"]'); await p.waitForTimeout(800);
  await p.evaluate(() => document.querySelector(".scroller").scrollTo(0, 1e6)); await p.waitForTimeout(400);
  await p.screenshot({ path: out + "home_recent.png" });
  await p.reload({ waitUntil: "load" }); await p.waitForTimeout(1500);
  await p.click('button[aria-label="History"]'); await p.waitForTimeout(2500);
  await p.screenshot({ path: out + "history.png" });
  const rows = await p.$$eval(".hrow", (els) => els.map((e) => e.textContent));
  console.log("history rows after reload", JSON.stringify(rows));
  const box = await p.evaluate(async (u) => { const b = (await (await fetch("/box.json")).json()).url; const j = await (await fetch(b + "/chats?user=" + u)).json(); return j.chats.map((c) => c.pages.length); }, uid);
  console.log("box chats (pages each)", JSON.stringify(box));
  // reopen and check it continues
  await p.click(".hrow"); await p.waitForTimeout(1200);
  console.log("reopened turns", await p.$$eval(".turn", (e) => e.length));
  for (const t of ["done", "memory"]) { await p.click('button[role="tab"]:nth-child(' + (t === "done" ? 3 : 4) + ')').catch(() => {}); }
  console.log("errors", JSON.stringify(logs));
  await ctx.close();
})();
