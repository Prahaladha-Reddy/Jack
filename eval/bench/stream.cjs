// Streaming vs whole-sentence: time to first sound, same sentence, same thread count (3 = a phone's setting here).
const { chromium } = require(process.env.PW);
(async () => {
  const ctx = await chromium.launchPersistentContext(__dirname + "/profile", {});
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  await p.goto("http://localhost:4173/bench.html");
  const r = await p.evaluate(async () => {
    const w = new Worker("/hima/worker.js?v=5&t=3");
    await new Promise((res) => { let n = 0; w.onmessage = (e) => { if (e.data.type === "ready" && ++n === 2) res(); if (e.data.type === "error") res(); }; w.postMessage({ type: "warm", file: "hi.bin" }); w.postMessage({ type: "warm", file: "hi-voices.bin" }); });
    const line = "आज हैदराबाद में सोने का भाव थोड़ा कम हुआ है, 24 कैरेट करीब 12,025 रुपये प्रति ग्राम है।";
    const whole = () => new Promise((res) => { const t0 = performance.now(); w.onmessage = (e) => { if (e.data.type === "audio") res({ first: Math.round(performance.now() - t0), secs: +(e.data.samples.length / 24000).toFixed(2) }); if (e.data.type === "error") res({ err: e.data.text }); }; w.postMessage({ type: "speak", text: line, voice: "Siddharth", seed: 5, rid: 1 }); });
    const stream = () => new Promise((res) => { const t0 = performance.now(); let first = 0, n = 0, chunks = 0; w.onmessage = (e) => { const m = e.data; if (m.type === "chunk") { if (m.samples.length && !first) first = performance.now() - t0; n += m.samples.length; chunks++; if (m.last) res({ first: Math.round(first), total: Math.round(performance.now() - t0), secs: +(n / 24000).toFixed(2), chunks }); } if (m.type === "error") res({ err: m.text }); }; w.postMessage({ type: "speak_stream", text: line, voice: "Siddharth", seed: 5, rid: 2 }); });
    await whole(); // warm-up
    return { whole: await whole(), stream: await stream(), stream2: await stream() };
  });
  console.log(JSON.stringify(r));
  await ctx.close();
})();
