// Records the microphone as 16 kHz mono WAV, stops by itself after the person goes quiet,
// and exposes a live level for the waveform. Transcription happens on the server (Sarvam).

export type Recording = { stop: () => void; level: { value: number }; done: Promise<Blob | null> };

export async function record(opts: { silenceMs?: number; maxMs?: number } = {}): Promise<Recording> {
  const silenceMs = opts.silenceMs ?? 1300, maxMs = opts.maxMs ?? 20000;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  const level = { value: 0 };
  let heard = false, quietSince = 0, stopped = false;
  const t0 = performance.now();
  let finish!: (b: Blob | null) => void;
  const done = new Promise<Blob | null>((r) => (finish = r));

  proc.onaudioprocess = (e) => {
    if (stopped) return;
    const x = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(x));
    let s = 0;
    for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    const rms = Math.sqrt(s / x.length);
    level.value = Math.min(1, rms * 9);
    const now = performance.now();
    if (rms > 0.025) { heard = true; quietSince = now; }
    if (heard && now - quietSince > silenceMs) stop();
    if (now - t0 > maxMs) stop();
  };
  src.connect(proc);
  proc.connect(ctx.destination);

  function stop() {
    if (stopped) return;
    stopped = true;
    proc.disconnect(); src.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    const rate = ctx.sampleRate;
    ctx.close();
    if (!heard) { finish(null); return; }
    finish(wav16k(chunks, rate));
  }
  return { stop, level, done };
}

function wav16k(chunks: Float32Array[], rate: number): Blob {
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  const ratio = rate / 16000, n = Math.floor(total / ratio);
  const dv = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (p: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(p + i, s.charCodeAt(i)); };
  w(0, "RIFF"); dv.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    // average the source samples that fall into this output sample (cheap low-pass)
    const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += all[j];
    const v = Math.max(-1, Math.min(1, s / (b - a)));
    dv.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return new Blob([dv.buffer], { type: "audio/wav" });
}

import { auth, box } from "./api";

export async function transcribe(b: Blob, lang: string): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const base = await box();
  const { user, token } = auth();
  const r = await fetch(`${base}/asr`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-jack-token": token } : {}) }, body: JSON.stringify({ user, audio: btoa(bin), lang }) });
  if (!r.ok) throw new Error("I couldn't hear that clearly.");
  const j = await r.json();
  return (j.text || "").trim();
}
