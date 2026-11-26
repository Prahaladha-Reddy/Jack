// Talks to the person's always-on box. Its address comes from /box.json at runtime (so a new box never
// needs a rebuild); VITE_BOX_URL overrides it in development.
let BOX = (import.meta.env.VITE_BOX_URL as string | undefined)?.replace(/\/$/, "") || "";
let USER = "";
let TOKEN = "";
export const auth = () => ({ user: USER, token: TOKEN });
const hdr = () => (TOKEN ? { "x-jack-token": TOKEN } : {}) as Record<string, string>;
let ready: Promise<string> | null = null;
export type BoxInfo = { url: string; token?: string; state: string; ms?: number; bootMs?: number };
let info: BoxInfo | null = null;
const listeners = new Set<(i: BoxInfo) => void>();
export function onBox(f: (i: BoxInfo) => void) { listeners.add(f); if (info) f(info); return () => { listeners.delete(f); }; }

export function setUser(u: string) { if (u !== USER) { USER = u; } }

// Each person gets their own always-on computer. The control plane finds, resumes or creates it.
export function box(): Promise<string> {
  if (BOX) return Promise.resolve(BOX);
  ready ||= (async () => {
    try {
      if (USER) {
        const r = await fetch("/api/box", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: USER }) });
        if (r.ok) {
          info = await r.json();
          BOX = info!.url.replace(/\/$/, "");
          TOKEN = info!.token || "";
          listeners.forEach((f) => f(info!));
          return BOX;
        }
      }
    } catch { /* fall back below */ }
    const j = await fetch("/box.json", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    BOX = String(j.url || "").replace(/\/$/, "");
    return BOX;
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

export type Ev =
  | { ev: "status"; text: string; route?: string | null }
  | { ev: "ack"; text: string }
  | { ev: "reset" }
  | { ev: "trace"; tool: string }
  | { ev: "say"; text: string }
  | { ev: "say_end" }
  | { ev: "say_lang"; lang: string }
  | { ev: "block"; block: any }
  | { ev: "patch"; block: string; index: number; image: string }
  | { ev: "done"; ms?: number }
  | { ev: "error"; text: string };

export async function ask(body: unknown, onEv: (e: Ev) => void, signal?: AbortSignal) {
  const base = await box();
  const timeout = AbortSignal.timeout(130_000);
  const r = await fetch(`${base}/ask`, { method: "POST", headers: { "content-type": "application/json", ...hdr() }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!r.ok || !r.body) throw new Error("I can't reach my computer right now. Give it a sec?");
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { try { onEv(JSON.parse(line)); } catch { /* partial line */ } }
    }
  }
  if (buf.trim()) { try { onEv(JSON.parse(buf)); } catch { /* ignore */ } }
}

export async function post(path: string, body: unknown) {
  const base = await box();
  const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...hdr() }, body: JSON.stringify({ user: USER, ...(body as object) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "That didn't work.");
  return j;
}

export async function get(path: string) {
  const base = await box();
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(`${base}${path}${path.includes("user=") ? "" : `${sep}user=${encodeURIComponent(USER)}`}`, { headers: hdr() });
  if (!r.ok) throw new Error("That didn't work.");
  return r.json();
}

// Live feed pushed by the box: task updates, card state changes, notices, Telegram.
export function live(user: string, onMsg: (m: any) => void) {
  let es: EventSource | null = null, stop = false, wait = 1000;
  const open = async () => {
    if (stop) return;
    const base = await box();
    es = new EventSource(`${base}/live?user=${encodeURIComponent(user)}${TOKEN ? `&token=${TOKEN}` : ""}`);
    es.onopen = () => { wait = 1000; };
    es.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch { /* ignore */ } };
    es.onerror = () => { es?.close(); setTimeout(open, (wait = Math.min(wait * 2, 15000))); };
  };
  open();
  return () => { stop = true; es?.close(); };
}
