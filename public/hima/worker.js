// Runs the engine off the page's thread. Messages in: {type:"speak", text, voice, seed} | {type:"voices"}.
// Messages out: {type:"progress", text, done, total} | {type:"audio", samples, info} | {type:"voices", list} | {type:"error", text}.
// versioned like the worker itself: phones cache these files for a day, and an old engine lacks streaming
const ENGINE_V = new URL(self.location.href).searchParams.get("v") || "0";
importScripts("hima.js?v=" + ENGINE_V);
// The engine's helper threads load this same file (emscripten starts them from the current script's URL); in them
// hima.js above has already taken over, so the page logic below runs only in the main worker.
if (self.name !== "em-pthread") {

// Model pieces live on Hugging Face (free CDN, allows cross-site fetches), pinned to one commit; a local test server
// serves them from models/. Every rebuilt file must also match the hash pinned here, whatever the manifest says.
const HF_REV = "767a265cd86cb745284f00f4b0f6d810c7173dc4";
const MODELS = `https://huggingface.co/Prahaladha/hima-tts-web/resolve/${HF_REV}/`;
const PINNED = {
  "te-voices.bin": "d475359bda748934358c730d1195263b22fe6ddd17085e2d141fcf3ee15f2880",
  "te.bin": "03cf007a17509dd27db025802c027dceffbeb359dc96373f734676fa2430ccf6",
  "hi-voices.bin": "8272d24c6e504fbb9f08a8cd6452234b50bd613183c2e5aaf5fc8e7a84c67ecd",
  "hi.bin": "0780d82f2e52461725054ca1ca913dfb64663fae0ee8f540cdd24d2462efae5a",
};
let mod = null, manifest = null;
const loaded = new Set();
const post = (m, t) => self.postMessage(m, t || []);

async function engine() {
  if (mod) return mod;
  post({ type: "progress", text: "Starting the engine" });
  mod = await createHima({ locateFile: (p) => p + "?v=" + ENGINE_V });
  // ?t=N picks the thread count (bench); the page passes its own choice the same way
  const asked = Number(new URL(self.location.href).searchParams.get("t"));
  // Leave cores for the page and the audio thread: every engine thread spins while a sentence is made, and on a
  // phone (8 cores, few of them big) taking 7 starved the screen and the speaker. Measured: 4 threads is still ~13x real time on a laptop.
  const hc = navigator.hardwareConcurrency || 4;
  const threads = asked > 0 ? asked : hc >= 10 ? Math.min(6, hc - 4) : Math.max(2, Math.min(3, hc - 4));
  mod._hima_init(threads);
  return mod;
}
async function getManifest() {
  if (!manifest) manifest = await (await fetch(MODELS + "manifest.json")).json();
  return manifest;
}

// ---- local copy (the browser's private file storage), named by hash so a new model version never mixes with an old one
async function opfs() { try { return await navigator.storage.getDirectory(); } catch (e) { return null; } }
async function readCached(name, size) {
  const dir = await opfs(); if (!dir) return null;
  try {
    const f = await (await dir.getFileHandle(name)).getFile();
    if (f.size !== size) return null;
    return new Uint8Array(await f.arrayBuffer());
  } catch (e) { return null; }
}
async function writeCached(name, bytes, keepPrefix) {
  const dir = await opfs(); if (!dir) return;
  try {
    for await (const [n] of dir.entries()) if (n.endsWith(keepPrefix) && n !== name) await dir.removeEntry(n);   // older versions of this file
    const h = await dir.getFileHandle(name, { create: true });
    if (h.createSyncAccessHandle) { const a = await h.createSyncAccessHandle(); a.truncate(0); a.write(bytes, { at: 0 }); a.flush(); a.close(); }
    else { const w = await h.createWritable(); await w.write(bytes); await w.close(); }
  } catch (e) { /* no space or no permission: it just downloads again next time */ }
}

// ---- download: every piece in parallel, unzipped natively while it arrives
async function fetchStreams(names, m, onBytes) {
  const out = {};
  await Promise.all(names.map(async (name) => {
    const s = m.streams[name], buf = new Uint8Array(s.size);
    let at = 0; const starts = s.pieces.map((p) => { const a = at; at += p.size; return a; });
    await Promise.all(s.pieces.map(async (p, i) => {
      const r = await fetch(MODELS + p.file);
      if (!r.ok) throw new Error("download failed: " + p.file);
      const counted = r.body.pipeThrough(new TransformStream({ transform(c, ctl) { onBytes(c.byteLength); ctl.enqueue(c); } }));
      const reader = counted.pipeThrough(new DecompressionStream("gzip")).getReader();
      let o = starts[i];
      for (;;) { const { done, value } = await reader.read(); if (done) break; buf.set(value, o); o += value.byteLength; }
      if (o - starts[i] !== p.size) throw new Error("damaged piece " + p.file);
    }));
    out[name] = buf;
  }));
  return out;
}
// rebuild the exact model file from the streams (see tools/pack.py)
function rebuild(f, streams, dst) {
  let o = 0;
  for (const [s, off, len, kind] of f.spans) {
    const src = streams[s];
    if (kind === 0) dst.set(src.subarray(off, off + len), o);
    else if (kind === 1) { const n = len >> 2; for (let i = 0; i < n; i++) { dst[o + 4 * i] = 0; dst[o + 4 * i + 1] = 0; dst[o + 4 * i + 2] = src[off + n + i]; dst[o + 4 * i + 3] = src[off + i]; } }
    else { const n = len >> 2; for (let i = 0; i < n; i++) { dst[o + 4 * i + 3] = src[off + i]; dst[o + 4 * i + 2] = src[off + n + i]; dst[o + 4 * i + 1] = src[off + 2 * n + i]; dst[o + 4 * i] = src[off + 3 * n + i]; } }
    o += len;
  }
}
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

async function ensure(file) {
  if (loaded.has(file)) return;
  const M = await engine(), m = await getManifest(), f = m.files[file];
  if (!f || f.sha256 !== PINNED[file]) throw new Error("unexpected model file " + file);
  const cacheName = f.sha256.slice(0, 16) + "-" + file;
  let bytes = await readCached(cacheName, f.size);
  if (bytes) post({ type: "progress", text: "Loading the saved model" });
  else {
    const total = f.streams.reduce((a, s) => a + m.streams[s].pieces.reduce((b, p) => b + p.gz, 0), 0);
    let got = 0;
    post({ type: "progress", text: "Downloading the model (first time only)", done: 0, total });
    const streams = await fetchStreams(f.streams, m, (n) => { got += n; post({ type: "progress", text: "Downloading the model (first time only)", done: got, total }); });
    post({ type: "progress", text: "Unpacking" });
    bytes = new Uint8Array(f.size);
    rebuild(f, streams, bytes);
    const sum = hex(await crypto.subtle.digest("SHA-256", bytes));
    if (sum !== f.sha256) throw new Error("the model did not unpack correctly (checksum mismatch), so it was not used");
    post({ type: "progress", text: "Saving the model on this device" });
    await writeCached(cacheName, bytes, "-" + file);
  }
  const ptr = M._malloc(bytes.length);
  if (!ptr) throw new Error("not enough memory for the model");
  M.HEAPU8.set(bytes, ptr);
  bytes = null;
  M.ccall("hima_register", null, ["string", "number", "number"], ["/models/" + file, ptr, f.size]);
  if (M.ccall("hima_load", "number", ["string"], [file]) !== 0) throw new Error("the model could not be loaded");
  loaded.add(file);
}

self.onmessage = async (e) => {
  const q = e.data;
  try {
    const M = await engine();
    if (q.type === "voices") { post({ type: "voices", list: JSON.parse(M.ccall("hima_voice_list", "string", [], [])) }); return; }
    if (q.type === "warm") { await ensure(q.file); post({ type: "ready" }); return; }
    if (q.type === "speak_stream") {
      // chunks are posted from inside the engine as they are decoded ({type:"chunk", rid, samples, last})
      const needs = JSON.parse(M.ccall("hima_needs", "string", ["string", "string"], [q.text, q.voice || ""]));
      if (needs.error) throw new Error(needs.error);
      for (const f of needs) await ensure(f);
      const info = JSON.parse(M.ccall("hima_speak_stream", "string", ["string", "string", "number", "number"], [q.text, q.voice || "", q.seed, q.rid]));
      post({ type: "stream_done", rid: q.rid, info });
      return;
    }
    if (q.type === "speak") {
      const needs = JSON.parse(M.ccall("hima_needs", "string", ["string", "string"], [q.text, q.voice || ""]));
      if (needs.error) throw new Error(needs.error);
      for (const f of needs) await ensure(f);
      post({ type: "progress", text: "Speaking" });
      const info = JSON.parse(M.ccall("hima_speak", "string", ["string", "string", "number"], [q.text, q.voice || "", q.seed]));
      if (info.error) throw new Error(info.error);
      const n = M._hima_audio_len(), p = M._hima_audio() >> 2;
      const samples = new Float32Array(n); samples.set(M.HEAPF32.subarray(p, p + n));
      post({ type: "audio", samples, info, rid: q.rid }, [samples.buffer]);
    }
  } catch (err) { post({ type: "error", text: String(err && err.message || err), rid: q && q.rid }); }
};
}
