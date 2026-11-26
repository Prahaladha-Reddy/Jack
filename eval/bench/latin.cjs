// Does the Hindi voice speak English-letter words, or skip them? Compare audio length for the same sentence.
const { chromium } = require(process.env.PW);
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/profile", {});
  const p = await ctx.newPage();
  await p.goto("http://localhost:4173/bench.html");
  const r = await p.evaluate(async () => {
    const w = new Worker("/hima/worker.js?t=6");
    const ready = new Promise((res) => { let n = 0; w.onmessage = (e) => { if (e.data.type === "ready" && ++n === 2) res(); }; });
    w.postMessage({ type: "warm", file: "hi.bin" }); w.postMessage({ type: "warm", file: "hi-voices.bin" });
    await ready;
    const say = (text) => new Promise((res) => { w.onmessage = (e) => { if (e.data.type === "audio") res(+(e.data.samples.length / 24000).toFixed(2)); if (e.data.type === "error") res("ERR " + e.data.text); }; w.postMessage({ type: "speak", text, voice: "Siddharth", seed: 3, rid: 1 }); });
    const out = {};
    for (const t of ["बंजारा हिल्स में Biryaniwalla & Co सबसे अच्छा ऑप्शन है।", "बंजारा हिल्स में बिरयानीवाला एंड कंपनी सबसे अच्छा ऑप्शन है।", "बंजारा हिल्स में सबसे अच्छा ऑप्शन है।", "PRP और laser treatment बढ़िया है।", "पी आर पी और लेज़र ट्रीटमेंट बढ़िया है।"]) out[t] = await say(t);
    return out;
  });
  console.log(JSON.stringify(r, null, 1));
  await ctx.close();
})();
