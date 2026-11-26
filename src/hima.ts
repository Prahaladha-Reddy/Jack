// Hima, the Hindi voice, running inside this browser tab (WebAssembly engine in a worker).
// The model downloads once in the background as soon as the app opens, then lives on the device.

type Listener = (s: VoiceState) => void;
export type VoiceState = { phase: "idle" | "downloading" | "ready" | "error"; done: number; total: number; note: string };

let worker: Worker | null = null;
const VOICE_V = "5";
let state: VoiceState = { phase: "idle", done: 0, total: 0, note: "" };
const listeners = new Set<Listener>();
// replies carry the request id, so a slow sentence that was given up on can never be played in place of the next one
const waiting = new Map<number, { resolve: (a: Float32Array) => void; reject: (e: Error) => void }>();
let rid = 0;
// streaming requests: audio chunks arrive while the sentence is still being generated
const streams = new Map<number, { onChunk: (a: Float32Array) => void; resolve: () => void; reject: (e: Error) => void }>();
let queue: Promise<unknown> = Promise.resolve();

function set(s: Partial<VoiceState>) {
  state = { ...state, ...s };
  listeners.forEach((l) => l(state));
}
export function onVoice(l: Listener) {
  listeners.add(l);
  l(state);
  return () => listeners.delete(l);
}
export const voiceState = () => state;

function boot() {
  if (worker) return worker;
  if (!self.crossOriginIsolated) {
    set({ phase: "error", note: "This browser cannot run the voice here." });
    return null;
  }
  // versioned URL: the engine files are cached by phones, so a change must arrive under a new address
  worker = new Worker(`/hima/worker.js?v=${VOICE_V}`);
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "progress") {
      if (m.total) set({ phase: state.phase === "ready" ? "ready" : "downloading", done: m.done, total: m.total, note: m.text });
      else if (state.phase !== "ready") set({ phase: "downloading", note: m.text });
    } else if (m.type === "ready") set({ phase: "ready", note: "" });
    else if (m.type === "chunk") {
      const st = streams.get(m.rid);
      if (st) { if (m.samples?.length) st.onChunk(m.samples as Float32Array); if (m.last) { streams.delete(m.rid); st.resolve(); } }
    } else if (m.type === "stream_done") { set({ phase: "ready" }); }
    else if (m.type === "error" && m.rid != null && streams.has(m.rid)) { streams.get(m.rid)!.reject(new Error(m.text)); streams.delete(m.rid); }
    else if (m.type === "audio") {
      set({ phase: "ready" });
      // an engine file cached from before request ids (phones keep it a day) replies without one: oldest first
      const id = m.rid ?? waiting.keys().next().value;
      waiting.get(id)?.resolve(m.samples as Float32Array);
      waiting.delete(id);
    } else if (m.type === "error") {
      const id = m.rid ?? (waiting.size ? waiting.keys().next().value : undefined);
      const w = id != null ? waiting.get(id) : null;
      if (w) { w.reject(new Error(m.text)); waiting.delete(id); }
      else if (state.phase !== "ready") set({ phase: "error", note: m.text });
    }
  };
  return worker;
}

// Start the Hindi model download right away (no sound yet).
export function warmVoice() {
  const w = boot();
  if (!w) return;
  set({ phase: "downloading", note: "Getting the voice ready" });
  w.postMessage({ type: "warm", file: "hi.bin" });
  w.postMessage({ type: "warm", file: "hi-voices.bin" });
}

// Synthesize text -> 24 kHz mono samples. Calls are serialized (one engine).
export function synth(text: string, voice: string): Promise<Float32Array> {
  const w = boot();
  if (!w) return Promise.reject(new Error("voice unavailable"));
  const id = ++rid;
  const run = () =>
    new Promise<Float32Array>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      w.postMessage({ type: "speak", text, voice, seed: Math.floor(Math.random() * 1e9), rid: id });
    });
  // a stalled engine reply must never freeze later speech; slow phones get longer for long sentences
  const limit = Math.max(15000, text.length * 250);
  const guarded = () => Promise.race([run(), new Promise<Float32Array>((_, rej) => setTimeout(() => { waiting.delete(id); rej(new Error("voice timeout")); }, limit))]);
  const p = queue.then(guarded, guarded);
  queue = p.catch(() => {});
  return p;
}

// Streaming synthesis: onChunk gets each piece of audio as soon as the engine decodes it (first after ~160 ms of
// audio is generated). Serialized with synth() on the same engine queue.
export function synthStream(text: string, voice: string, onChunk: (a: Float32Array) => void): Promise<void> {
  const w = boot();
  if (!w) return Promise.reject(new Error("voice unavailable"));
  const id = ++rid;
  const run = () => new Promise<void>((resolve, reject) => {
    streams.set(id, { onChunk, resolve, reject });
    w.postMessage({ type: "speak_stream", text, voice, seed: Math.floor(Math.random() * 1e9), rid: id });
  });
  const limit = Math.max(15000, text.length * 250);
  const guarded = () => Promise.race([run(), new Promise<void>((_, rej) => setTimeout(() => { streams.delete(id); rej(new Error("voice timeout")); }, limit))]);
  const p = queue.then(guarded, guarded);
  queue = p.catch(() => {});
  return p;
}

// ---- timing: when text arrived vs when sound started, per turn (shown in Settings, sent to the box) ----
export type VoiceMark = { kind: string; at: number; text?: string };
export const voiceMarks: VoiceMark[] = [];
export function markVoice(kind: string, text?: string, at = performance.now()) { voiceMarks.push({ kind, at, text: text?.slice(0, 40) }); }
export function resetMarks() { voiceMarks.length = 0; }

// ---- playback -------------------------------------------------------------------------------
let ctx: AudioContext | null = null;
export const level = { value: 0 };
let analyser: AnalyserNode | null = null;

export function unlockAudio() {
  if (!ctx) {
    // "playback" asks the phone for a large output buffer: the voice engine fills the CPU while you listen, and the
    // default (smallest, interactive) buffer crackles under that load. Latency doesn't matter for speech playback.
    ctx = new AudioContext({ sampleRate: 24000, latencyHint: "playback" });
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.connect(ctx.destination);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (analyser) {
        analyser.getByteTimeDomainData(buf);
        let s = 0;
        for (const v of buf) s += Math.abs(v - 128);
        level.value = Math.min(1, (s / buf.length) / 24);
      }
      requestAnimationFrame(tick);
    };
    tick();
  }
  if (ctx.state === "suspended") ctx.resume();
}

const playing = new Set<AudioBufferSourceNode>();
// 180 ms of headroom at the start and after any late sentence: the fix that ended the Pipecat studio's drops (7 Sep).
// 40-80 ms of slack lets any hiccup put the play cursor in the past, and the hole repeats for the rest of the turn.
const PREROLL = 0.18;
const EDGE = 96; // 4 ms fade at each sentence's edges, so a clip never starts or stops on a click
export const voiceStats = { clips: 0, gaps: 0 };
(globalThis as any).__voice = voiceStats;
let nextAt = 0;
let generation = 0; // bumps on stop(), so late synth results are dropped
export const speaking = { value: false };

// English: Hima has Hindi and Telugu models only, so English lines use the phone's own on-device voice
// (Web Speech; on Android this is Google's offline English (India) voice). Nothing leaves the device either way.
const isHindiScript = (t: string) => /[\u0900-\u0D7F]/.test(t);
let nativeVoice: SpeechSynthesisVoice | null = null;
function pickNativeVoice() {
  const vs = typeof speechSynthesis !== "undefined" ? speechSynthesis.getVoices() : [];
  nativeVoice = vs.find((v) => v.lang === "en-IN" && /male|ravi|prabhat|india/i.test(v.name)) || vs.find((v) => v.lang === "en-IN") || vs.find((v) => /^en-(GB|US)/.test(v.lang) && v.localService) || vs.find((v) => v.lang.startsWith("en")) || null;
}
if (typeof speechSynthesis !== "undefined") { pickNativeVoice(); speechSynthesis.onvoiceschanged = pickNativeVoice; }
function speakNative(text: string, gen: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof speechSynthesis === "undefined" || gen !== generation) return resolve();
    // let any Hindi audio already scheduled finish first, so two voices never overlap
    const wait = ctx ? Math.max(0, (nextAt - ctx.currentTime) * 1000) : 0;
    setTimeout(() => {
      if (gen !== generation) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      if (!nativeVoice) pickNativeVoice();
      if (nativeVoice) u.voice = nativeVoice;
      u.lang = nativeVoice?.lang || "en-IN";
      u.rate = 1.04;
      u.onstart = () => { speaking.value = true; voiceStats.clips++; markVoice("sound", text); };
      u.onend = u.onerror = () => { if (!speechSynthesis.speaking) speaking.value = false; resolve(); };
      speechSynthesis.speak(u);
    }, wait);
  });
}

export function stopSpeaking() {
  generation++;
  try { if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); } catch { /* none */ }
  for (const s of playing) { try { s.stop(); } catch { /* already stopped */ } }
  playing.clear();
  nextAt = 0;
  speaking.value = false;
}

function play(samples: Float32Array, gen: number) {
  unlockAudio();
  if (!ctx || !analyser || gen !== generation) return;
  const b = ctx.createBuffer(1, samples.length, 24000);
  const ch = b.getChannelData(0);
  ch.set(samples);
  const n = Math.min(EDGE, Math.floor(ch.length / 2));
  for (let i = 0; i < n; i++) { const g = i / n; ch[i] *= g; ch[ch.length - 1 - i] *= g; }
  const src = ctx.createBufferSource();
  src.buffer = b;
  src.connect(analyser);
  // Back to back on one clock. If the next sentence arrives after the last one ended, start it with a short
  // head start (as the Pipecat studio does) rather than the instant it lands, so it never begins clipped.
  const now = ctx.currentTime;
  let at = nextAt;
  if (nextAt < now + 0.02) { if (nextAt > 0 && playing.size === 0) voiceStats.gaps++; at = now + PREROLL; }
  nextAt = at + b.duration + 0.06; // a breath between sentences
  voiceStats.clips++;
  playing.add(src);
  speaking.value = true;
  src.onended = () => { playing.delete(src); if (!playing.size) speaking.value = false; };
  src.start(at);
}

// One sentence's player: chunks go back to back on the audio clock. The first chunk gets 180 ms of headroom (or a
// short breath after the previous sentence); a chunk that arrives late is rescheduled with headroom, never clipped.
function clipPlayer(gen: number, label: string) {
  let first = true;
  return (samples: Float32Array) => {
    unlockAudio();
    if (!ctx || !analyser || gen !== generation || !samples.length) return;
    const b = ctx.createBuffer(1, samples.length, 24000);
    const ch = b.getChannelData(0);
    ch.set(samples);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.max(-0.98, Math.min(0.98, ch[i]));
    if (first) { const n = Math.min(EDGE, ch.length); for (let i = 0; i < n; i++) ch[i] *= i / n; }
    const now = ctx.currentTime;
    let at: number;
    if (first) at = nextAt < now + 0.02 ? now + PREROLL : nextAt + 0.06;
    else if (nextAt < now + 0.005) { voiceStats.gaps++; at = now + PREROLL; }
    else at = nextAt;
    nextAt = at + b.duration;
    if (first) markVoice("sound", label, performance.now() + (at - now) * 1000);
    first = false;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.connect(analyser);
    playing.add(src);
    speaking.value = true;
    voiceStats.clips++;
    src.onended = () => { playing.delete(src); if (!playing.size) speaking.value = false; };
    src.start(at);
  };
}
// fixed phrases (the instant "on it" lines) are made once and then play with no wait
const phraseCache = new Map<string, Float32Array>();
async function speakHindi(t: string, voice: string, gen: number) {
  if (gen !== generation) return;
  const key = voice + "|" + t;
  const put = clipPlayer(gen, t);
  const hit = phraseCache.get(key);
  if (hit) { put(hit); return; }
  const parts: Float32Array[] = [];
  try {
    await synthStream(t, voice, (a) => { parts.push(a); put(a); });
  } catch {
    if (parts.length) return; // it was already speaking; don't repeat the sentence
    try { const a = await synth(t, voice); parts.push(a); put(a); } catch { return; } // engine without streaming
  }
  if (t.length <= 60 && parts.length) { const n = parts.reduce((x, p) => x + p.length, 0), all = new Float32Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } phraseCache.set(key, all); }
}
// make the instant lines in the background once the voice is ready, so the first "on it" has no wait either
export function prewarmPhrases(lines: string[], voice: string) {
  let i = 0;
  const next = () => {
    if (i >= lines.length || state.phase !== "ready") return;
    const t = lines[i++], key = voice + "|" + t;
    if (phraseCache.has(key)) return next();
    const parts: Float32Array[] = [];
    synthStream(t, voice, (a) => parts.push(a)).then(() => { const n = parts.reduce((x, p) => x + p.length, 0), all = new Float32Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } phraseCache.set(key, all); setTimeout(next, 300); }).catch(() => {});
  };
  next();
}

// Speak a whole line at once.
export async function say(text: string, voice: string) {
  if (!text.trim()) return;
  stopSpeaking();
  const gen = generation;
  if (!isHindiScript(text)) return speakNative(text, gen);
  if (state.phase === "error") return;
  await speakHindi(text, voice, gen);
}

// Speak text that is still arriving from the model: each finished sentence is synthesized and queued
// right away, so the voice starts after the first sentence, not after the whole answer.
export function speakStream(voice: string) {
  stopSpeaking();
  const gen = generation;
  let buf = "", sent = 0, chain: Promise<void> = Promise.resolve();
  const enqueue = (text: string) => {
    const t = text.trim();
    if (!t) return;
    if (!isHindiScript(t)) { chain = chain.then(() => { speakNative(t, gen); }); return; } // English: phone voice, queued in order
    if (state.phase !== "ready") return; // Hindi voice not downloaded yet: stay quiet rather than lag
    chain = chain.then(() => speakHindi(t, voice, gen));
  };
  const cut = (final: boolean) => {
    for (;;) {
      // sentence ends: Hindi danda, . ! ? followed by space; first chunk may also break at a comma
      const re = sent === 0 ? /[।.!?](\s|$)|[,،]\s(?=\S)/g : /[।.!?](\s|$)/g;
      let m: RegExpExecArray | null, at = -1;
      while ((m = re.exec(buf))) { if (m.index + 1 >= (sent === 0 ? 14 : 8)) { at = m.index + 1; break; } }
      if (at < 0) break;
      enqueue(buf.slice(0, at));
      buf = buf.slice(at);
      sent++;
    }
    if (final && buf.trim()) { enqueue(buf); buf = ""; }
  };
  return {
    line(text: string) { if (gen === generation) enqueue(text); }, // a whole sentence, queued in order (the instant acknowledgement)
    push(delta: string) { if (gen === generation) { buf += delta; cut(false); } },
    end() { if (gen === generation) cut(true); },
  };
}

// ---- for phone calls: 24 kHz float -> 8 kHz 16-bit PCM, little-endian -------------------------
export function toPhonePcm(samples: Float32Array): Uint8Array {
  const n = Math.floor(samples.length / 3);
  const out = new DataView(new ArrayBuffer(n * 2));
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const g = peak > 0.95 ? 0.95 / peak : 1;
  for (let i = 0; i < n; i++) {
    // simple 3-tap average as the anti-alias filter before keeping every third sample
    const a = samples[3 * i], b = samples[3 * i + 1] ?? a, c = samples[3 * i + 2] ?? b;
    const v = Math.max(-1, Math.min(1, ((a + b + c) / 3) * g));
    out.setInt16(2 * i, Math.round(v * 32767), true);
  }
  return new Uint8Array(out.buffer);
}
