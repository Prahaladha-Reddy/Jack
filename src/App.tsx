import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { BlockView, Arrow, type Block } from "./blocks";
import { Emoji, tint } from "./emoji";
import { ask, get, live, onBox, post, setUser, box } from "./api";
import { setNativeGender, onVoice, say, speakStream, speaking, stopSpeaking, unlockAudio, warmVoice, markVoice, resetMarks, voiceMarks, prewarmPhrases, synthStream, voiceState, engineStats, speechLog, setTurn, type VoiceState } from "./hima";

// the box's instant spoken lines (same strings as ACK/WORKING in box/remote/server.mjs): made ahead so they play at once
const HI_PHRASES = ["एक सेकंड, अभी ताज़ा जानकारी निकालता हूँ।", "बढ़िया सवाल, रुको, देखता हूँ।", "ठीक है, ढूँढ रहा हूँ।", "ठीक है, अभी तैयार करता हूँ।", "हो जाएगा, एक सेकंड।", "रुको, तुम्हारा इनबॉक्स खोलता हूँ।", "एक मिनट, तुम्हारा दिन देखता हूँ।", "कुछ अच्छे नतीजे मिले हैं, अभी छाँट रहा हूँ।", "मिल गया, बस सबसे काम की चीज़ें चुन रहा हूँ।"];
export type Timing = { at: number; q: string; ackText?: number; ackSound?: number; sayText?: number; saySound?: number; page?: number; done?: number };
// turn marks into "how long after you asked did X happen" (ms)
function timingOf(q: string): Timing {
  const m = voiceMarks, t0 = m.find((x) => x.kind === "sent")?.at ?? 0, ms = (x?: { at: number }) => (x ? Math.round(x.at - t0) : undefined);
  const ack = m.find((x) => x.kind === "ack-text"), sayT = m.find((x) => x.kind === "say-text");
  const sounds = m.filter((x) => x.kind === "sound");
  return { at: Date.now(), q, ackText: ms(ack), ackSound: ms(ack ? sounds.find((x) => x.at >= ack.at) : undefined), sayText: ms(sayT), saySound: ms(sayT ? sounds.find((x) => x.at >= sayT.at && x.text !== ack?.text) : undefined), page: ms(m.find((x) => x.kind === "page")), done: ms(m.find((x) => x.kind === "done")) };
}
import { record, transcribe, type Recording } from "./mic";
import { History, RecentRows, lastPhoto, type Held } from "./history";

// chats saved on this phone: newest 60; anything cut off mid-answer is closed on load
const last = (c: Chat) => c.pages[c.pages.length - 1]?.at || c.at;
function loadChats(): Chat[] {
  const c = store.get<Chat[]>("jack.chats", []);
  const old = store.get<Page[]>("jack.history", []).map((p) => ({ id: p.id, at: p.at, pages: [p] }));
  return [...c, ...old.filter((o) => !c.some((x) => x.id === o.id))]
    .map((ch) => ({ ...ch, pages: ch.pages.filter((p) => p.blocks.length).map((p) => ({ ...p, done: true })) }))
    .filter((ch) => ch.pages.length);
}

type Profile = { id: string; name: string; city: string; voice: string; speak: boolean; lang: string };
type Page = { id: string; q: string; at: number; blocks: Block[]; done: boolean };
type Chat = { id: string; at: number; pages: Page[] };

const VOICES = ["Siddharth", "Nikhil", "Ishaan", "Meera", "Sneha", "Nandini"];
const IDEAS = [
  { e: "🍛", t: "Biryani for 4 tonight" },
  { e: "📦", t: "Chase my Amazon refund daily" },
  { e: "✉️", t: "Anything important in my inbox?" },
  { e: "📅", t: "What's my day look like?" },
  { e: "🪙", t: "Gold rate in Hyderabad" },
  { e: "🔧", t: "Find a plumber near me" },
  { e: "🛵", t: "Ola S1 Pro vs Ather 450X" },
  { e: "🩺", t: "Book a dermatologist this week" },
];
const APPS = [
  { app: "gmail", name: "Gmail", emoji: "✉️" },
  { app: "googlecalendar", name: "Google Calendar", emoji: "📅" },
  { app: "slack", name: "Slack", emoji: "💬" },
  { app: "notion", name: "Notion", emoji: "📝" },
  { app: "googledrive", name: "Google Drive", emoji: "📁" },
  { app: "googlesheets", name: "Google Sheets", emoji: "📊" },
  { app: "github", name: "GitHub", emoji: "🐙" },
  { app: "spotify", name: "Spotify", emoji: "🎧" },
];
const TOOL_STATUS: Record<string, string> = {
  search_web: "Searching the web", read_email: "Reading your inbox", read_calendar: "Checking your calendar",
  draft_email: "Writing the email", draft_event: "Setting up the event", start_task: "Starting a task",
  app_action: "Opening the app", app_run: "Working in the app", connect_app: "Getting a link", bash: "Using my computer",
};

const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const greeting = () => { const h = new Date().getHours(); return h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const clock = (t: number) => new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

const I = {
  arrow: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
  lock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>,
  shield: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 3v6c0 4.4-3.4 8.3-8 9-4.6-.7-8-4.6-8-9V6l8-3z" /></svg>,
  x: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>,
  dots: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="5.5" r="1.1" /><circle cx="12" cy="12" r="1.1" /><circle cx="12" cy="18.5" r="1.1" /></svg>,
  history: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" /><path d="M3.5 4.5v3.8h3.8" /><path d="M12 7.5V12l3 2" /></svg>,
  menu: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 8h16M4 16h10" /></svg>,
  back: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>,
  mic: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>,
  kb: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><rect x="3" y="6" width="18" height="12" rx="3.5" /><path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" /></svg>,
  home: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" /></svg>,
  send: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>,
  check: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7" /></svg>,
  google: <svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.4-.2-2H12v3.9h6c-.1 1-.8 2.5-2.3 3.5v2.9h3.7c2.1-2 3.2-4.9 3.2-8.3z" /><path fill="#34A853" d="M12 23c3 0 5.6-1 7.4-2.7l-3.7-2.9c-1 .7-2.3 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2v2.9C3.8 20.6 7.6 23 12 23z" /><path fill="#FBBC05" d="M5.8 14c-.2-.7-.4-1.4-.4-2.1s.1-1.5.4-2.1V6.9H2C1.3 8.4.9 10.1.9 11.9s.4 3.5 1.1 5l3.8-2.9z" /><path fill="#EA4335" d="M12 5.3c1.6 0 3.1.6 4.2 1.7l3.2-3.2C17.6 2 15 1 12 1 7.6 1 3.8 3.4 2 6.9l3.8 2.9C6.7 7.2 9.1 5.3 12 5.3z" /></svg>,
};

function Ring({ p }: { p: number }) {
  const r = 6, c = 2 * Math.PI * r;
  return (
    <svg className="ring" viewBox="0 0 16 16">
      <circle cx="8" cy="8" r={r} fill="none" stroke="rgba(15,15,17,.12)" strokeWidth="2.2" />
      <circle cx="8" cy="8" r={r} fill="none" stroke="var(--ink)" strokeWidth="2.2" strokeDasharray={c} strokeDashoffset={c * (1 - p)} strokeLinecap="round" transform="rotate(-90 8 8)" />
    </svg>
  );
}

/* ============================== live cards ============================== */
// The safety check runs when you tap send (decision model). Before that the card says it will run; after, what it found.
function Gate({ status, result }: { status: string; result?: string }) {
  if (status === "failed") return <div className="gate bad">{I.x}<span>{result || "That didn't go through"}</span></div>;
  if (status === "done") return <div className="gate ok">{I.check}<span>Checked for OTPs, cards and IDs, then sent</span></div>;
  return <div className="gate">{I.shield}<span>I check for OTPs, cards and IDs before it goes</span></div>;
}

function EmailCard({ b, s, onApprove, onDismiss }: { b: Block; s: any; onApprove: () => void; onDismiss: () => void }) {
  const status = s?.status || b.status;
  const who = String(b.to || "").split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return (
    <div className="act">
      <div className="ur"><span className="th l">{(who || "?").split(" ").map((w) => w[0]).join("").slice(0, 2)}</span><span><b className="t">{who || b.to}</b><small>{String(b.to || "").split("@")[1] || ""}</small></span><span className={"st" + (status === "done" ? " ok" : "")}>{status === "done" ? I.check : I.lock}</span></div>
      <div className="card letter"><div className="subj">{b.subject}</div><div className="bodytext">{b.body}</div></div>
      <Gate status={status} result={s?.result} />
      <ActionButtons status={status} result={s?.result} label="Send it" hint="from your Gmail" doneLabel={s?.result || "Sent"} onApprove={onApprove} onDismiss={onDismiss} />
    </div>
  );
}

function EventCard({ b, s, onApprove, onDismiss }: { b: Block; s: any; onApprove: () => void; onDismiss: () => void }) {
  const d = new Date(b.start);
  const ok = !isNaN(d.getTime());
  const status = s?.status || b.status;
  return (
    <div className="act">
      <div className="ur"><span className="d"><span>{ok ? d.toLocaleDateString("en-IN", { month: "short", timeZone: "Asia/Kolkata" }) : ""}</span><b>{ok ? d.toLocaleDateString("en-IN", { day: "numeric", timeZone: "Asia/Kolkata" }) : "?"}</b></span><span><b className="t">{b.title}</b><small>{ok ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : ""} · {b.minutes || 60} min{b.location ? ` · ${b.location}` : ""}</small></span><span className={"st" + (status === "done" ? " ok" : "")}>{status === "done" ? I.check : I.lock}</span></div>
      <ActionButtons status={status} result={s?.result} label="Add to calendar" hint="Google Calendar" doneLabel={s?.result || "Added"} onApprove={onApprove} onDismiss={onDismiss} />
    </div>
  );
}

function AppCard({ b, s, onApprove, onDismiss }: { b: Block; s: any; onApprove: () => void; onDismiss: () => void }) {
  const status = s?.status || b.status;
  return (
    <div className="act">
      <div className="card letter"><span className="mono">Needs your OK · {b.app}</span><div className="subj" style={{ marginTop: 8 }}>{b.label}</div><div className="bodytext" style={{ fontFamily: "var(--mono)", fontSize: 11.5 }}>{JSON.stringify(b.args, null, 1).slice(0, 400)}</div></div>
      <Gate status={status} result={s?.result} />
      <ActionButtons status={status} result={s?.result} label="Approve" hint={b.app} doneLabel={s?.result || "Done"} onApprove={onApprove} onDismiss={onDismiss} />
    </div>
  );
}

function ActionButtons({ status, result, label, hint, doneLabel, onApprove, onDismiss }: { status: string; result?: string; label: string; hint?: string; doneLabel: string; onApprove: () => void; onDismiss: () => void }) {
  if (status === "done") return <div className="payb done"><span>{doneLabel}</span>{I.check}</div>;
  if (status === "dismissed") return <div className="notnow">Skipped</div>;
  return (
    <>
      <button className="payb" disabled={status === "running"} onClick={onApprove}><span>{status === "running" ? "Working…" : status === "failed" ? "Try again" : label}</span><small>{hint}</small></button>
      {status !== "running" && <button className="notnow" onClick={onDismiss}>Not now</button>}
    </>
  );
}

function ConnectCard({ b, s, onConnect }: { b: Block; s: any; onConnect: (app: string) => void }) {
  return (
    <div className="ul" style={{ margin: "12px 0" }}>
      {(b.apps || []).map((a: any) => {
        const st = s?.[a.app];
        return (
          <div className="ur" key={a.app}>
            <span className="th"><Emoji e={a.emoji} size={26} /></span>
            <span><b className="t">{st === "active" ? `${a.name} connected` : `Connect ${a.name}`}</b><small>{st === "active" ? "All set. Ask me again." : st === "pending" ? "Finish in the new tab, I'll notice." : b.why || "One tap, then I can help."}</small></span>
            {st === "active" ? <span className="st ok">{I.check}</span> : <button className="minib" onClick={() => onConnect(a.app)}>{st === "pending" ? <span className="thinkdot" /> : "Connect"}</button>}
          </div>
        );
      })}
    </div>
  );
}

function TaskCard({ b, s }: { b: Block; s: any }) {
  const t = { ...b, ...(s || {}) };
  const done = t.status === "done";
  const log: any[] = t.log || [];
  return (
    <div className="card k watch" style={{ margin: "12px 0" }}>
      <div className="row2"><span className="mono">Watching · {t.schedule}</span><span className="pill"><i className="dot" />{done ? "done" : "live"}</span></div>
      <div className="wt">{t.title}</div>
      <div className="dots">{Array.from({ length: 12 }, (_, i) => { const k = log.length - 12 + i; return <i key={i} className={k < 0 ? "" : k === log.length - 1 ? "now" : "on"} />; })}</div>
      {log.length > 0 && <div className="log">{log.slice(-3).reverse().map((l: any, i: number) => <div key={i}><span className="w">{l.when}</span><span>{l.text}</span></div>)}</div>}
    </div>
  );
}

/* ============================== app ============================== */
export default function App() {
  const [profile, setProfile] = useState<Profile | null>(() => store.get<Profile | null>("jack.profile", null));
  const [me] = useState<string>(() => { const p = store.get<Profile | null>("jack.profile", null); const id = p?.id || store.get<string>("jack.uid", "") || uid(); store.set("jack.uid", id); setUser(id); return id; });
  // every chat is its own session on the box; opening one continues it with all its context
  const [chats, setChats] = useState<Chat[]>(loadChats);
  const chatsRef = useRef(chats);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<"home" | "history">("home");
  const [held, setHeld] = useState<Held | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [listening, setListening] = useState<Recording | null>(null);
  const [heard, setHeard] = useState("");
  const [typing, setTyping] = useState(false);
  const [sheet, setSheet] = useState<{ kind: "detail"; item: any } | { kind: "settings" } | { kind: "apps" } | null>(null);
  const [voice, setVoice] = useState<VoiceState>({ phase: "idle", done: 0, total: 0, note: "" });
  const [cardState, setCardState] = useState<Record<string, any>>({});
  const [tasks, setTasks] = useState<any[]>([]);
  const [apps, setApps] = useState<string[]>(() => store.get<string[]>("jack.apps", []));
  const appsRef = useRef<string[]>(apps);
  const [pending, setPending] = useState<Block[]>([]);
  const [toast, setToast] = useState<{ text: string; at: number } | null>(null);
  const [talking, setTalking] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [lastTiming, setLastTiming] = useState<Timing | null>(() => store.get<Timing | null>("jack.timing", null));
  const [lvl, setLvl] = useState([0, 0, 0, 0, 0]);
  const scroller = useRef<HTMLDivElement>(null);
  const sheetDrag = useDragControls();
  // the phone's English voice follows the chosen Hima voice's gender
  useEffect(() => { if (profile) setNativeGender(!["Meera", "Sneha", "Nandini"].includes(profile.voice)); }, [profile?.voice]);
  const abort = useRef<AbortController | null>(null);
  const lastQ = useRef("");

  useEffect(() => { warmVoice(); const off = onVoice(setVoice); box(); return () => { off(); }; }, []);
  const warmedFor = useRef("");
  useEffect(() => { if (voice.phase === "ready" && profile && warmedFor.current !== profile.voice) { warmedFor.current = profile.voice; prewarmPhrases(HI_PHRASES, profile.voice); } }, [voice.phase, profile?.voice]);
  useEffect(() => onBox((i) => {
    if (i.state === "created") setToast({ text: `Your own computer is ready. Booted from snapshot in ${((i.bootMs || i.ms || 0) / 1000).toFixed(1)}s.`, at: Date.now() });
    else if (i.state === "resumed") setToast({ text: `Woke your computer from its snapshot in ${((i.ms || 0) / 1000).toFixed(1)}s. Everything's where you left it.`, at: Date.now() });
  }), []);
  useEffect(() => { if (profile) store.set("jack.profile", profile); }, [profile]);
  // A card's outcome (sent, declined, failed) is written into the saved chat itself, so reopening the chat later,
  // on any device, shows what really happened instead of the original draft with a live Send button.
  useEffect(() => {
    const FINAL = ["done", "dismissed", "failed", "blocked"];
    const touched: string[] = [];
    const next = chatsRef.current.map((c) => {
      let hit = false;
      const pages = c.pages.map((p) => {
        let ph = false;
        const blocks = p.blocks.map((b) => {
          const st = b.id ? cardState[b.id] : null;
          if (b.type === "action" && st && FINAL.includes(st.status) && (b.status !== st.status || b.result !== st.result)) { ph = true; return { ...b, status: st.status, result: st.result }; }
          return b;
        });
        if (ph) hit = true;
        return ph ? { ...p, blocks } : p;
      });
      if (hit) touched.push(c.id);
      return hit ? { ...c, pages } : c;
    });
    if (touched.length) { chatsRef.current = next; setChats(next); setTimeout(() => touched.forEach(saveChat), 0); }
  }, [cardState]);

  useEffect(() => {
    chatsRef.current = chats;
    const keep = chats.filter((c) => c.pages.some((p) => p.done && p.blocks.length)).sort((a, b) => last(b) - last(a)).slice(0, 60);
    store.set("jack.chats", keep);
  }, [chats]);
  useEffect(() => { let raf = 0; const t = () => { setTalking(speaking.value); raf = requestAnimationFrame(t); }; t(); return () => cancelAnimationFrame(raf); }, []);

  useEffect(() => { if (profile) loadHeld(); }, [profile?.id]);
  useEffect(() => {
    checkApps(true);
    const back = () => { if (document.visibilityState === "visible") checkApps(true); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    window.addEventListener("pageshow", back);
    return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); window.removeEventListener("pageshow", back); };
  }, []);

  // live feed from the box
  useEffect(() => {
    if (!profile) return;
    refreshHome(profile.id);
    return live(profile.id, (m) => {
      if (m.kind === "task") {
        setCardState((s) => ({ ...s, [m.id]: { ...(s[m.id] || {}), log: m.log, status: m.status } }));
        setTasks((ts) => ts.map((t) => (t.id === m.id ? { ...t, log: m.log, status: m.status } : t)));
      } else if (m.kind === "cardstate") {
        setCardState((s) => ({ ...s, [m.id]: { ...(s[m.id] || {}), status: m.status, result: m.result } }));
      } else if (m.kind === "notice") {
        setToast({ text: m.text, at: Date.now() });
      } else if (m.kind === "card") {
        setToast({ text: m.block.type === "task" ? `New task: ${m.block.title}` : "Something needs your OK", at: Date.now() });
        if (m.block.type === "action") setPending((ps) => [m.block, ...ps.filter((b) => b.id !== m.block.id)]);
      }
    });
  }, [profile?.id]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);

  // mic level -> bars
  useEffect(() => {
    if (!listening) return;
    let raf = 0;
    const tick = () => {
      const v = listening.level.value;
      setLvl([0.45, 0.8, 1, 0.7, 0.5].map((k, i) => Math.max(0.12, Math.min(1, v * k * (0.75 + 0.5 * Math.abs(Math.sin(performance.now() / 130 + i)))))));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [listening]);

  // Composio has no "send them back" link: after approving, people land on its page and switch back here
  // by hand, often after the original tab was frozen. So re-check whenever the app is looked at again.
  async function checkApps(fresh = true) {
    const j = await get(`/connections${fresh ? "?fresh=1" : ""}`).catch(() => null);
    if (!j || !Array.isArray(j.active)) return null;
    const now: string[] = j.active;
    const added = now.filter((a) => !appsRef.current.includes(a));
    appsRef.current = now;
    setApps(now);
    store.set("jack.apps", now);
    if (added.length) {
      setCardState((s) => {
        const next = { ...s };
        for (const k of Object.keys(next)) if (next[k] && typeof next[k] === "object") for (const a of added) if (next[k][a] === "pending") next[k] = { ...next[k], [a]: "active" };
        return next;
      });
      setToast({ text: `${added.map((a) => APPS.find((x) => x.app === a)?.name || a).join(" and ")} connected. I can read and draft for you now.`, at: Date.now() });
    }
    return now;
  }

  async function loadHeld() {
    if (!profile) return;
    const j = await get(`/history?user=${encodeURIComponent(profile.id)}`).catch(() => null);
    if (!j) return;
    setHeld({ memory: j.memory || [], cards: j.cards || [], tasks: j.tasks || [] });
    // an old answer reopened from History shows its email/event cards with what really happened to them
    setCardState((s) => { const n = { ...s }; for (const c of j.cards || []) if (!n[c.id]?.status) n[c.id] = { ...(n[c.id] || {}), status: c.status, result: c.result }; return n; });
  }
  async function forget(i: number) {
    if (!profile) return;
    const j = await post("/forget", { user: profile.id, index: i }).catch(() => null);
    if (j) setHeld((h) => (h ? { ...h, memory: j.memory || [] } : h));
  }
  function openChat(c: Chat) {
    stopSpeaking();
    loadHeld();
    setChats((cs) => (cs.some((x) => x.id === c.id) ? cs : [c, ...cs]));
    setOpenId(c.id);
    // land on the newest answer in the thread
    requestAnimationFrame(() => document.getElementById("pg-" + c.pages[c.pages.length - 1]?.id)?.scrollIntoView({ block: "start" }));
  }
  // chats live on the box too, so they follow the person to any device; the longer copy wins
  async function syncChats() {
    if (!profile) return;
    const j = await get(`/chats?user=${encodeURIComponent(profile.id)}`).catch(() => null);
    if (!j?.chats) return;
    setChats((cs) => {
      const byId = new Map(cs.map((c) => [c.id, c]));
      for (const r of j.chats as Chat[]) { const l = byId.get(r.id); if (!l || r.pages.length > l.pages.length) byId.set(r.id, { id: r.id, at: r.at, pages: r.pages.map((p) => ({ ...p, done: true })) }); }
      return [...byId.values()];
    });
  }
  function saveChat(id: string) {
    const c = chatsRef.current.find((x) => x.id === id);
    if (!c || !profile) return;
    post("/chats/save", { user: profile.id, chat: { id: c.id, at: c.at, pages: c.pages.filter((p) => p.done) } }).catch(() => {});
  }
  function deleteChat(id: string) {
    if (!profile) return;
    setChats((cs) => cs.filter((c) => c.id !== id));
    post("/chats/delete", { user: profile.id, id }).catch(() => {});
  }

  async function refreshHome(u: string) {
    get(`/tasks?user=${encodeURIComponent(u)}`).then((j) => setTasks(j.tasks || [])).catch(() => {});
    checkApps(false);
    get(`/cards?user=${encodeURIComponent(u)}`).then((j) => setPending((j.cards || []).map((c: any) => ({ type: "action", ...c })))).catch(() => {});
  }

  const chat = openId ? chats.find((c) => c.id === openId) || null : null;
  const page = chat ? chat.pages[chat.pages.length - 1] || null : null;
  const updPage = (cid: string, pid: string, f: (p: Page) => Page) =>
    setChats((cs) => cs.map((c) => (c.id !== cid ? c : { ...c, pages: c.pages.map((p) => (p.id === pid ? f(p) : p)) })));

  async function run(q: string) {
    if (!profile || !q.trim()) return;
    unlockAudio();
    stopSpeaking();
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    lastQ.current = q;
    setTyping(false);
    // asked from home: a new chat (fresh session). Asked inside a chat: the same session, with its context.
    const cid = openId || uid();
    const id = uid();
    const fresh: Page = { id, q, at: Date.now(), blocks: [], done: false };
    setChats((cs) => (cs.some((c) => c.id === cid) ? cs.map((c) => (c.id === cid ? { ...c, pages: [...c.pages, fresh] } : c)) : [{ id: cid, at: Date.now(), pages: [fresh] }, ...cs]));
    setOpenId(cid);
    setView("home");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = document.getElementById("pg-" + id);
      if (el && openId) el.scrollIntoView({ block: "start", behavior: "smooth" }); else scroller.current?.scrollTo({ top: 0 });
    }));
    setStatus("Thinking");
    resetMarks(); markVoice("sent", q); setSteps([]); setTurn(id);
    const sentAt = performance.now();
    let saidFirst = false, blockFirst = false;
    const speaker = profile.speak ? speakStream(profile.voice) : null;
    const add = (b: Block) => updPage(cid, id, (p) => ({ ...p, blocks: [...p.blocks, b] }));
    try {
      await ask({ user: profile.id, chat: cid, question: q, profile: { name: profile.name, city: profile.city } }, (e) => {
        if (e.ev === "ack") { markVoice("ack-text", e.text); speaker?.line(e.text); }
        else if (e.ev === "reset") updPage(cid, id, (p) => ({ ...p, blocks: p.blocks.filter((b) => b.type === "action" || b.type === "task") }));
        else if (e.ev === "status") { setStatus(e.text); setSteps((st) => (st[st.length - 1] === e.text ? st : [...st, e.text].slice(-4))); }
        else if (e.ev === "trace") setStatus(TOOL_STATUS[e.tool] || "Working");
        else if (e.ev === "say_lang") speaker?.setLang(e.lang);
        else if (e.ev === "say") { if (!saidFirst) { saidFirst = true; markVoice("say-text", e.text); } speaker?.push(e.text); setStatus("Writing"); }
        else if (e.ev === "say_end") speaker?.end();
        else if (e.ev === "block") { if (!blockFirst && e.block.type !== "action") { blockFirst = true; markVoice("page"); } add(e.block); }
        else if (e.ev === "patch") updPage(cid, id, (p) => ({ ...p, blocks: p.blocks.map((b) => (b._id !== e.block ? b : { ...b, items: b.items.map((it: any, i: number) => (i === e.index ? { ...it, image: e.image } : it)) })) }));
        else if (e.ev === "error") add({ type: "callout", tone: "warn", text: e.text });
      }, ac.signal);
    } catch (err: any) {
      if (!ac.signal.aborted) add({ type: "callout", tone: "warn", text: err.message || "Something went wrong." });
    } finally {
      speaker?.end();
      if (abort.current === ac) { setStatus(null); setHeard(""); }
      updPage(cid, id, (p) => ({ ...p, done: true }));
      markVoice("done");
      // sound can start after the page is done: read the marks once the voice has had time, then keep and report them
      setTimeout(() => {
        const t = timingOf(q);
        setLastTiming(t); store.set("jack.timing", t);
        const mine = speechLog.filter((e) => e.turn === id);
        for (const e of mine) speechLog.splice(speechLog.indexOf(e), 1);
        const rel = (v?: number) => (v == null ? null : Math.round(v - sentAt));
        const speech = mine.map((e) => ({ text: e.text, kind: e.kind, path: e.path, queued: rel(e.queued), synthStart: rel(e.synthStart), firstAudio: rel(e.firstAudio), synthEnd: rel(e.synthEnd), playAt: rel(e.playAt), dur: e.dur, pieces: e.pieces, cut: !!e.cut, stopped: !!e.stopped, error: e.error || null }));
        post("/metrics", { user: profile.id, chat: cid, question: q, speech, timing: t, device: { cores: navigator.hardwareConcurrency || 0, ua: navigator.userAgent.slice(0, 120), voice: profile.voice, firstMs: engineStats.first.splice(0), rtf: engineStats.rtf.splice(0) } }).catch(() => {});
      }, 30000);
      setTimeout(() => saveChat(cid), 0);
      refreshHome(profile.id);
    }
  }

  async function micTap() {
    unlockAudio();
    if (listening) { listening.stop(); return; }
    if (status) return;
    stopSpeaking();
    try {
      const rec = await record();
      setListening(rec);
      const wav = await rec.done;
      setListening(null);
      if (!wav) return;
      setStatus("Listening");
      const text = await transcribe(wav, profile?.lang || "unknown");
      setStatus(null);
      if (text) { setHeard(text); run(text); }
    } catch {
      setListening(null);
      setStatus(null);
      setTyping(true);
    }
  }

  async function approve(b: Block) {
    if (!profile) return;
    setCardState((s) => ({ ...s, [b.id]: { ...(s[b.id] || {}), status: "running" } }));
    try {
      const r = await post("/approve", { user: profile.id, card: b.id });
      setCardState((s) => ({ ...s, [b.id]: { ...(s[b.id] || {}), status: r.status, result: r.result } }));
    } catch (e: any) {
      setCardState((s) => ({ ...s, [b.id]: { ...(s[b.id] || {}), status: "failed", result: e.message } }));
    }
  }
  async function dismiss(b: Block) {
    if (!profile) return;
    setCardState((s) => ({ ...s, [b.id]: { ...(s[b.id] || {}), status: "dismissed" } }));
    post("/dismiss", { user: profile.id, card: b.id }).catch(() => {});
  }
  async function connect(app: string, key?: string, rerun = true) {
    const k = key || "apps";
    const tab = window.open("about:blank", "_blank");
    setCardState((s) => ({ ...s, [k]: { ...(s[k] || {}), [app]: "pending" } }));
    try {
      const j = await post("/connect", { app });
      if (tab) tab.location.href = j.url; else window.location.href = j.url;
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        const now = await checkApps(true);
        if (now?.includes(app)) {
          setCardState((s) => ({ ...s, [k]: { ...(s[k] || {}), [app]: "active" } }));
          if (rerun && key && lastQ.current) run(lastQ.current);
          return;
        }
      }
      setCardState((s) => ({ ...s, [k]: { ...(s[k] || {}), [app]: undefined } }));
    } catch {
      tab?.close();
      setCardState((s) => ({ ...s, [k]: { ...(s[k] || {}), [app]: undefined } }));
    }
  }

  function renderLive(b: Block) {
    if (b.type === "task") return <TaskCard b={b} s={cardState[b.id]} />;
    if (b.kind === "email") return <EmailCard b={b} s={cardState[b.id]} onApprove={() => approve(b)} onDismiss={() => dismiss(b)} />;
    if (b.kind === "event") return <EventCard b={b} s={cardState[b.id]} onApprove={() => approve(b)} onDismiss={() => dismiss(b)} />;
    if (b.kind === "app") return <AppCard b={b} s={cardState[b.id]} onApprove={() => approve(b)} onDismiss={() => dismiss(b)} />;
    if (b.kind === "connect") return <ConnectCard b={b} s={{ ...(cardState.apps || {}), ...(cardState[b.id] || {}), ...Object.fromEntries(apps.map((a) => [a, "active"])) }} onConnect={(app) => connect(app, b.id)} />;
    return null;
  }

  if (!profile) return <Onboarding voice={voice} onDone={(name, city) => {
    const p: Profile = { id: me, name, city, voice: "Siddharth", speak: true, lang: "unknown" };
    setProfile(p);
    unlockAudio();
    say(`अरे ${name}! मैं जैक हूँ। बताओ, आज क्या करना है?`, p.voice).catch(() => {});
  }} apps={apps} pending={cardState.apps || {}} onGoogle={(app) => connect(app, undefined, false)} />;

  const pct = voice.total ? voice.done / voice.total : voice.phase === "ready" ? 1 : 0;
  const auraState = listening ? "listening" : status ? "thinking" : talking ? "speaking" : page ? "page" : "";
  const activeTasks = tasks.filter((t) => t.status !== "done");

  return (
    <>
      <div className={"aura " + auraState}><div className="orb a" /><div className="orb b" /><div className="orb c" /><div className="orb d" /></div>
      <div className="grain" />
      <div className="app">
        <header className="top">
          {chat ? <button className="glassbtn icon" aria-label="Back" onClick={() => { stopSpeaking(); setOpenId(null); }}>{I.back}</button>
            : view === "history" ? <button className="glassbtn icon" aria-label="Back" onClick={() => setView("home")}>{I.back}</button>
            : <button className="glassbtn icon" aria-label="History" onClick={() => { setView("history"); scroller.current?.scrollTo({ top: 0 }); }}>{I.history}</button>}
          {voice.phase === "downloading"
            ? <span className="pillnote"><Ring p={pct} />Voice {Math.round(pct * 100)}%</span>
            : <span className="mono">{chat ? "Jack" : view === "history" ? "History" : new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }).replace(",", " ·")}</span>}
          <button className="avatar" aria-label="Settings" onClick={() => setSheet({ kind: "settings" })}>{profile.name.slice(0, 1).toUpperCase()}</button>
        </header>

        <div className="scroller" ref={scroller}>
          <div>
            {!chat && view === "history" ? (
              <History chats={chats} held={held} onOpen={openChat} onDelete={deleteChat} onForget={forget} onAsk={(q) => { setView("home"); run(q); }} onRefresh={() => { loadHeld(); syncChats(); }} />
            ) : !chat ? (
              <>
                <Home profile={profile} tasks={activeTasks} apps={apps} chats={chats} pending={cardState.apps || {}} onAsk={run} onOpen={openChat} onAll={() => { setView("history"); scroller.current?.scrollTo({ top: 0 }); }} onConnect={(a) => connect(a, undefined, false)} />
                {pending.filter((b) => !["done", "dismissed"].includes(cardState[b.id]?.status)).length > 0 && (
                  <div style={{ marginTop: 26 }}>
                    <span className="mono">Waiting for your OK</span>
                    {pending.filter((b) => !["done", "dismissed"].includes(cardState[b.id]?.status)).map((b) => <div key={b.id}>{renderLive(b)}</div>)}
                  </div>
                )}
              </>
            ) : (
              <div key={chat.id} className="thread">
                {chat.pages.length > 1 && <div className="thread-h mono">This chat · {chat.pages.length} questions · I remember all of it</div>}
                {chat.pages.map((pg, k) => {
                  const latest = k === chat.pages.length - 1;
                  return (
                    <section key={pg.id} id={"pg-" + pg.id} className={"turn" + (latest ? "" : " past")}>
                      <div className="ask"><span>{pg.q}</span></div>
                      {latest && !pg.done && status && <p className="status shimmer-t">{status}…</p>}
                      {pg.blocks.filter((b) => latest || b.type !== "next").map((b, i) => (
                        <BlockView key={(b as any)._id || b.id || i} b={b} h={{ ask: run, open: (item) => setSheet({ kind: "detail", item }), renderLive }} />
                      ))}
                      {!pg.done && pg.blocks.length === 0 && <Skeleton />}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="navpill">
          <button aria-label="Home" className={!chat && view === "home" ? "on" : ""} onClick={() => { stopSpeaking(); setOpenId(null); setView("home"); scroller.current?.scrollTo({ top: 0 }); }}>{I.home}</button>
          <button aria-label="History" className={!chat && view === "history" ? "on" : ""} onClick={() => { setOpenId(null); setView("history"); scroller.current?.scrollTo({ top: 0 }); }}>{I.history}</button>
          <button className={"mic" + (listening ? " listening" : status ? " busy" : "")} onClick={micTap} aria-label={listening ? "Stop" : "Speak"}>{status && !listening ? <span className="thinkdot" /> : I.mic}</button>
          <button aria-label="Type" onClick={() => setTyping(true)}>{I.kb}</button>
          <button aria-label="Settings" onClick={() => setSheet({ kind: "settings" })}>{I.dots}</button>
        </div>
      </div>

      <AnimatePresence>
        {listening && (
          <motion.div key="heard" className="heardbub" initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}>
            {heard || "Listening…"}
          </motion.div>
        )}
        {toast && (
          <motion.div className="toast" key={toast.at} initial={{ opacity: 0, y: -30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -30 }} onClick={() => setToast(null)}>
            <span className="livedot o" style={{ flex: "none" }} />
            <span><span className="mono">Jack · now</span>{toast.text}</span>
          </motion.div>
        )}
        {typing && <Composer key="composer" onClose={() => setTyping(false)} onSend={run} />}
        {sheet && (
          <>
            <motion.div key="scrim" className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSheet(null)} />
            {/* drag the grab handle (or the top strip) down to close; a short flick is enough */}
            <motion.div key="sheet" className="sheet" initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", damping: 32, stiffness: 320 }}
              drag="y" dragControls={sheetDrag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.9 }}
              onDragEnd={(_, i) => { if (i.offset.y > 90 || i.velocity.y > 450) setSheet(null); }}>
              <div className="grabzone" onPointerDown={(e) => sheetDrag.start(e)}><div className="grab" /></div>
              {sheet.kind === "detail" && <Detail item={sheet.item} onAsk={(q) => { setSheet(null); run(q); }} />}
              {sheet.kind === "settings" && <Settings timing={lastTiming} profile={profile} voice={voice} apps={apps} onChange={setProfile} onApps={() => setSheet({ kind: "apps" })} onReset={() => { try { localStorage.clear(); } catch { /* ignore */ } location.reload(); }} />}
              {sheet.kind === "apps" && <Apps apps={apps} state={cardState.apps || {}} onConnect={(a) => connect(a, undefined, false)} />}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

/* ============================== home ============================== */
// Real data only: the watch card shows the live task and one dot per real check; tiles show real connection state.
function Home({ profile, tasks, apps, chats, pending, onAsk, onOpen, onAll, onConnect }: { profile: Profile; tasks: any[]; apps: string[]; chats: Chat[]; pending: Record<string, string>; onAsk: (q: string) => void; onOpen: (c: Chat) => void; onAll: () => void; onConnect: (app: string) => void }) {
  const mail = apps.includes("gmail"), cal = apps.includes("googlecalendar");
  const t = tasks[0];
  const log: any[] = t?.log || [];
  const last = log[log.length - 1];
  // the watch's headline number is the first amount in its latest real check ("₹94,490 …"); none -> no big number
  const amount = last ? (String(last.text).match(/₹\s?[\d,]+(?:\.\d+)?/) || [])[0] : null;
  const photo = lastPhoto(chats);
  const hasChats = chats.some((c) => c.pages.length);
  return (
    <motion.div className="home" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}>
      <p className="hello">{greeting()}, {profile.name}.<br /><span>{t ? (tasks.length === 1 ? "One thing on watch." : `${tasks.length} things on watch.`) : "What's on your plate?"}</span></p>
      {t ? (
        <button className="card k watch" onClick={() => onAsk("How are my tasks doing?")}>
          <div className="row2"><span className="mono">Watching · {t.title}</span><span className="pill"><i className="dot" />live</span></div>
          {amount ? <div className="num">{amount.replace(/^₹\s?/, "")}<sup>₹</sup></div> : <div className="wt">{t.title}</div>}
          <div className="cap">{last ? `${last.when} · ${last.text}` : `First check running · ${t.schedule}`}</div>
          <div className="dots">{Array.from({ length: 12 }, (_, i) => { const k = log.length - 12 + i; return <i key={i} className={k < 0 ? "" : k === log.length - 1 ? "now" : "on"} />; })}</div>
        </button>
      ) : (
        <button className="card k watch" onClick={() => onAsk("Keep an eye on the iPhone 17 price on Amazon India for me")}>
          <div className="row2"><span className="mono">Always on</span><span className="pill"><i className="dot" />ready</span></div>
          <div className="wt">I keep working after you close the app.</div>
          <div className="cap">Watch a price, chase a refund, a daily brief.</div>
        </button>
      )}
      <div className="g2">
        {photo ? (
          <button className="card ph tile" onClick={() => onOpen(photo.chat)}>
            <img src={photo.src} alt="" referrerPolicy="no-referrer" />
            <span className="in"><b>{photo.title}</b><small>{photo.sub}</small></span>
          </button>
        ) : (
          <button className="card tilec plain" onClick={() => onAsk("Biryani for 4 tonight")}>
            <span className="mono">Try</span>
            <div><div className="tt">Dinner for 4 tonight?</div><div className="cap">I'll find places that are open</div></div>
          </button>
        )}
        <div className="stack">
          <button className={"card o tilec sm" + (pending.gmail === "pending" ? " wait" : "")} onClick={() => (mail ? onAsk("Anything important in my inbox today?") : onConnect("gmail"))}>
            <span className="mono">Inbox</span><div className="tt">{mail ? "Catch me up" : pending.gmail === "pending" ? "Finishing…" : "Connect Gmail"}</div>
          </button>
          <button className="card l tilec sm" onClick={() => (cal ? onAsk("What's my day look like?") : onConnect("googlecalendar"))}>
            <span className="mono">Today</span><div className="tt">{cal ? "Plan my day" : pending.googlecalendar === "pending" ? "Finishing…" : "Connect Calendar"}</div>
          </button>
        </div>
      </div>
      {hasChats ? (
        <>
          <div className="sh"><b>Recent</b><button className="mono" onClick={onAll}>See all</button></div>
          <RecentRows chats={chats} onOpen={onOpen} />
        </>
      ) : (
        <>
          <div className="sh"><b>Try</b></div>
          <div className="chips">{IDEAS.slice(0, 5).map((x) => <button key={x.t} className="chip" onClick={() => onAsk(x.t)}>{x.t}</button>)}</div>
        </>
      )}
    </motion.div>
  );
}

function Skeleton() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 6 }}>
      <div className="shimmer" style={{ height: 22, width: "92%" }} />
      <div className="shimmer" style={{ height: 22, width: "84%" }} />
      <div className="shimmer" style={{ height: 22, width: "61%" }} />
      <div className="shimmer" style={{ height: 16, width: "40%", marginTop: 26 }} />
      <div className="shimmer" style={{ height: 180, borderRadius: 24, marginTop: 6 }} />
    </div>
  );
}

function Composer({ onClose, onSend }: { onClose: () => void; onSend: (q: string) => void }) {
  const [v, setV] = useState("");
  return (
    <>
      <motion.div className="scrim" style={{ background: "transparent", backdropFilter: "none" }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.div className="composer" initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", damping: 32, stiffness: 320 }}>
        <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSend(v.trim()); }}>
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="Ask Jack anything" enterKeyHint="send" />
          <button className="send" aria-label="Send">{I.send}</button>
        </form>
      </motion.div>
    </>
  );
}

function Detail({ item, onAsk }: { item: any; onAsk: (q: string) => void }) {
  return (
    <div>
      <div className="hero" style={{ background: tint(item.emoji) }}>
        {item.image ? <img className="photo" src={item.image} alt="" referrerPolicy="no-referrer" /> : <Emoji e={item.emoji} size={120} />}
      </div>
      {(item.meta || item.sub) && <div className="mono" style={{ marginBottom: 8 }}>{item.meta || item.sub}</div>}
      <h2>{item.title}</h2>
      {item.tags?.length > 0 && <div className="tags" style={{ marginTop: 10 }}>{item.tags.map((t: string, i: number) => <span key={i}>{t}</span>)}</div>}
      {(item.detail || item.desc) && <p className="d">{item.detail || item.desc}</p>}
      {item.phone && <div className="card" style={{ padding: "12px 16px", marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}><span className="mono">Phone</span><span style={{ fontWeight: 550, userSelect: "all" }}>{item.phone}</span></div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn dark" onClick={() => onAsk(`Help me book or contact ${item.title}`)}>Handle it for me</button>
        <button className="btn ghost" onClick={() => onAsk(`Tell me more about ${item.title}`)}>More</button>
      </div>
      {item.url && <a href={item.url} target="_blank" rel="noreferrer" className="small" style={{ display: "block", textAlign: "center", marginTop: 14, color: "var(--ink-2)" }}>Open source page</a>}
    </div>
  );
}

function Apps({ apps, state, onConnect }: { apps: string[]; state: Record<string, string>; onConnect: (a: string) => void }) {
  const [custom, setCustom] = useState("");
  return (
    <div className="set">
      <h2>Your apps</h2>
      <p className="small" style={{ margin: "-8px 0 14px" }}>Jack reads only when you ask, and never sends anything without your tap.</p>
      <div className="card rows applist">
        {APPS.map((a) => {
          const on = apps.includes(a.app), st = state[a.app];
          return (
            <div className="row" key={a.app}>
              <Emoji e={a.emoji} size={30} />
              <div style={{ flex: 1 }}><b>{a.name}</b><span>{on ? "Connected" : st === "pending" ? "Finish in the new tab" : "Not connected"}</span></div>
              {on ? <span className="mono" style={{ color: "var(--good)" }}>On</span>
                : <button className="btn dark" style={{ flex: "none", height: 38, padding: "0 16px", fontSize: 13.5 }} onClick={() => onConnect(a.app)}>{st === "pending" ? <span className="thinkdot" /> : "Connect"}</button>}
            </div>
          );
        })}
      </div>
      <form style={{ display: "flex", gap: 8, marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); const v = custom.trim().toLowerCase().replace(/\s+/g, ""); if (v) onConnect(v); }}>
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Any other app (linear, hubspot…)" style={{ flex: 1, height: 46, borderRadius: 99, border: 0, background: "var(--paper-2)", padding: "0 18px", fontSize: 15, outline: "none" }} />
        <button className="send" style={{ width: 46, height: 46 }} aria-label="Connect">{I.send}</button>
      </form>
    </div>
  );
}

// Voice speed: the last answer's timeline (when text arrived vs when you heard it) and a test of this phone's voice.
function VoiceSpeed({ timing, voice, ready }: { timing: Timing | null; voice: string; ready: boolean }) {
  const [test, setTest] = useState<{ line: string; first: number; total: number; secs: number }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const s = (ms?: number) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
  async function run() {
    if (busy) return;
    setBusy(true); unlockAudio();
    const out: { line: string; first: number; total: number; secs: number }[] = [];
    for (const line of ["ठीक है, देखता हूँ।", "आज हैदराबाद में सोने का भाव थोड़ा कम हुआ है, 24 कैरेट करीब 12,025 रुपये प्रति ग्राम है।"]) {
      const t0 = performance.now(); let first = 0, n = 0;
      try { await synthStream(line, voice, (a) => { if (!first) first = performance.now() - t0; n += a.length; }); } catch { /* shown as dash */ }
      out.push({ line, first: Math.round(first), total: Math.round(performance.now() - t0), secs: n / 24000 });
      setTest([...out]);
    }
    setBusy(false);
  }
  const rows: [string, number | undefined, string][] = timing ? [
    ["Quick 'on it' text arrived", timing.ackText, ""], ["You heard it", timing.ackSound, timing.ackText != null && timing.ackSound != null ? `+${s(timing.ackSound - timing.ackText)}` : ""],
    ["Answer text arrived", timing.sayText, ""], ["You heard the answer", timing.saySound, timing.sayText != null && timing.saySound != null ? `+${s(timing.saySound - timing.sayText)}` : ""],
    ["Page finished", timing.done, ""],
  ] : [];
  const max = Math.max(1, ...rows.map((r) => r[1] || 0));
  return (
    <div className="field">
      <span className="mono">Voice speed</span>
      {timing ? (
        <div className="vs">
          <span className="small">Last answer: "{timing.q.slice(0, 40)}"</span>
          {rows.map(([label, ms, lag]) => (
            <div key={label} className="vs-row"><span>{label}</span><i style={{ width: `${((ms || 0) / max) * 100}%` }} className={/heard/.test(label) ? "snd" : ""} /><b>{s(ms)}</b>{lag && <em className={(parseFloat(lag.slice(1)) || 0) > 1 ? "late" : ""}>{lag}</em>}</div>
          ))}
        </div>
      ) : <span className="small">Ask Jack something with the voice on; the timeline shows up here.</span>}
      <button className="btn ghost" style={{ marginTop: 10 }} disabled={!ready || busy} onClick={run}>{busy ? "Testing…" : "Test this phone's voice"}</button>
      {test && <div className="vs">{test.map((t) => (
        <div key={t.line} className="vs-row"><span>{t.line.length > 22 ? `${t.secs.toFixed(1)} s sentence` : "Short line"}</span><b>first sound {s(t.first)}</b><em>{t.secs && t.total ? `${(t.secs / (t.total / 1000)).toFixed(1)}× real time` : ""}</em></div>
      ))}<span className="small">{navigator.hardwareConcurrency || "?"} cores · first sound is what you wait for; above 1× real time it never falls behind.</span></div>}
    </div>
  );
}

function Settings({ timing, profile, voice, apps, onChange, onApps, onReset }: { timing: Timing | null; profile: Profile; voice: VoiceState; apps: string[]; onChange: (p: Profile) => void; onApps: () => void; onReset: () => void }) {
  const pct = voice.total ? Math.round((voice.done / voice.total) * 100) : 0;
  return (
    <div className="set">
      <h2>You</h2>
      <div className="field"><span className="mono">Name</span><input value={profile.name} onChange={(e) => onChange({ ...profile, name: e.target.value })} /></div>
      <div className="field"><span className="mono">City</span><input value={profile.city} onChange={(e) => onChange({ ...profile, city: e.target.value })} /></div>
      <div className="field">
        <span className="mono">Jack's voice</span>
        <div className="chips">
          {VOICES.map((v) => <button key={v} className={profile.voice === v ? "on" : ""} onClick={() => { onChange({ ...profile, voice: v }); unlockAudio(); say("हाय, ये मेरी आवाज़ है। कैसी लगी?", v).catch(() => {}); }}>{v}</button>)}
        </div>
        {voice.phase !== "ready" && <span className="small">{voice.phase === "downloading" ? `Getting the voice ready, ${pct}%` : voice.phase === "error" ? "Voice isn't available in this browser." : ""}</span>}
      </div>
      <div className="field">
        <span className="mono">Speak answers</span>
        <div className="chips">
          <button className={profile.speak ? "on" : ""} onClick={() => onChange({ ...profile, speak: true })}>On</button>
          <button className={!profile.speak ? "on" : ""} onClick={() => { stopSpeaking(); onChange({ ...profile, speak: false }); }}>Off</button>
        </div>
      </div>
      <div className="field">
        <span className="mono">I mostly speak</span>
        <div className="chips">
          {[["unknown", "Mixed"], ["hi-IN", "Hindi"], ["en-IN", "English"], ["te-IN", "Telugu"]].map(([k, n]) => (
            <button key={k} className={profile.lang === k ? "on" : ""} onClick={() => onChange({ ...profile, lang: k })}>{n}</button>
          ))}
        </div>
      </div>
      <button className="card" style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", marginBottom: 12 }} onClick={onApps}>
        <Emoji e="🔌" size={28} /><span style={{ flex: 1, textAlign: "left", fontWeight: 550 }}>Connected apps</span><span className="mono">{apps.length}</span><Arrow />
      </button>
      <TelegramLink user={profile.id} />
      <button className="btn ghost" style={{ width: "100%", color: "var(--bad)" }} onClick={onReset}>Reset Jack on this phone</button>
    </div>
  );
}

function TelegramLink({ user }: { user: string }) {
  const [state, setState] = useState<"idle" | "busy" | "none">("idle");
  useEffect(() => { get("/health").then((h) => { if (!h.telegram) setState("none"); }).catch(() => setState("none")); }, []);
  if (state === "none") return null;
  return (
    <button className="card" style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", marginBottom: 12 }}
      onClick={async () => {
        setState("busy");
        const tab = window.open("about:blank", "_blank");
        try { const j = await post("/telegram/link", { user }); if (j.url) { if (tab) tab.location.href = j.url; else location.href = j.url; } else tab?.close(); } catch { tab?.close(); }
        setState("idle");
      }}>
      <Emoji e="✈️" size={28} /><span style={{ flex: 1, textAlign: "left", fontWeight: 550 }}>Text Jack on Telegram</span>{state === "busy" ? <span className="thinkdot" /> : <Arrow />}
    </button>
  );
}

function Onboarding({ voice, apps, pending, onDone, onGoogle }: { voice: VoiceState; apps: string[]; pending: Record<string, string>; onDone: (name: string, city: string) => void; onGoogle: (app: string) => void }) {
  const mail = apps.includes("gmail"), cal = apps.includes("googlecalendar");
  const gstate = (on: boolean, app: string) => on ? <span className="conn on">{I.check}Connected</span> : pending[app] === "pending" ? <span className="conn wait"><span className="thinkdot" />Finish in the other tab</span> : null;
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const pct = voice.total ? voice.done / voice.total : voice.phase === "ready" ? 1 : 0;
  return (
    <>
      <div className="aura"><div className="orb a" /><div className="orb b" /><div className="orb c" /><div className="orb d" /></div>
      <div className="grain" />
      <div className="app">
        <header className="top"><span /><span className="wordmark">jack<i /></span><span style={{ width: 40 }} /></header>
        <div className="scroller" style={{ paddingBottom: 30 }}>
          <motion.div className="onb" key={step} initial={{ opacity: 0, y: 14, filter: "blur(8px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}>
            {step === 0 && (<>
              <span className="mono">Your always-on assistant</span>
              <h1>Hey, I'm <b>Jack</b>. I get things off your plate.</h1>
              <p>Bookings, follow-ups, emails, the boring calls. Tell me once, I keep going. What should I call you?</p>
              <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) setStep(1); }}>
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Your first name" autoComplete="given-name" />
                <button className="send" aria-label="Next">{I.send}</button>
              </form>
            </>)}
            {step === 1 && (<>
              <span className="mono">Nice to meet you</span>
              <h1>Where are you, <b>{name.trim()}</b>?</h1>
              <p>So prices, places and timings are actually near you.</p>
              <form onSubmit={(e) => { e.preventDefault(); if (city.trim()) setStep(2); }}>
                <input autoFocus value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" autoComplete="address-level2" />
                <button className="send" aria-label="Next">{I.send}</button>
              </form>
            </>)}
            {step === 2 && (<>
              <span className="mono">Optional · one tap</span>
              <h1>Let me <b>handle</b> your inbox too.</h1>
              <p>Connect Google and I can read what matters, draft replies and plan your day. Nothing goes out without your tap.</p>
              {!mail && !cal && pending.gmail !== "pending"
                ? <button className="gbtn light" onClick={() => onGoogle("gmail")}><span style={{ width: 20, height: 20, display: "inline-flex" }}>{I.google}</span>Continue with Google</button>
                : <div className="glinks">
                    <button className="glink" disabled={mail} onClick={() => onGoogle("gmail")}><Emoji e="✉️" size={26} /><b>Gmail</b>{gstate(mail, "gmail") || <span className="conn">Connect</span>}</button>
                    <button className="glink" disabled={cal} onClick={() => onGoogle("googlecalendar")}><Emoji e="📅" size={26} /><b>Google Calendar</b>{gstate(cal, "googlecalendar") || <span className="conn add">Connect</span>}</button>
                  </div>}
              <button className={mail ? "gbtn dark" : "gbtn"} onClick={() => onDone(name.trim(), city.trim())}>{mail || cal ? "Done, start using Jack" : "Start using Jack"}</button>
            </>)}
            {voice.phase !== "error" && (
              <div style={{ marginTop: 22 }}>
                <div className="progress"><i style={{ width: `${Math.round(pct * 100)}%` }} /></div>
                <p className="small" style={{ marginTop: 8 }}>{pct >= 1 ? "My voice is ready. It runs right here on your phone." : "Getting Jack ready on your phone"}</p>
              </div>
            )}
          </motion.div>
        </div>
      </div>
    </>
  );
}
