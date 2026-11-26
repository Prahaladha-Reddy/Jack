// History: everything Jack has done for you, organised. Answers (saved on this phone, grouped by day),
// what it is watching, what it did or is waiting to do (from the box), and what it remembers about you.
import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Emoji } from "./emoji";
import type { Block } from "./blocks";

export type Page = { id: string; q: string; at: number; blocks: Block[]; done: boolean };
export type Chat = { id: string; at: number; pages: Page[] };
const lastAt = (c: Chat) => c.pages[c.pages.length - 1]?.at || c.at;
// a chat is named by its first answer's headline; the row shows how far it went
export function chatSummary(c: Chat) {
  const first = summary(c.pages[0]), latest = c.pages[c.pages.length - 1];
  const n = c.pages.length;
  return { title: first.title, e: first.e, sub: n > 1 ? `${n} questions · last: ${latest.q}` : first.q !== first.title ? first.q : "" };
}
export type Held = { memory: string[]; cards: any[]; tasks: any[]; decisions?: any[] };

const plain = (s: string) => String(s || "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
const clock = (t: number) => new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

// what one answer was about, for its row: the headline Jack wrote, and an emoji for its kind
export function summary(p: Page) {
  const lede = p.blocks.find((b) => b.type === "lede")?.text;
  const has = (t: string) => p.blocks.some((b) => b.type === t || b.kind === t);
  const e = has("email") ? "✉️" : has("event") ? "📅" : has("task") ? "⏰" : has("cards") ? "📍" : has("chart") ? "📈" : has("table") || has("stats") ? "📊" : has("steps") ? "🧭" : "💬";
  return { title: plain(lede || p.q), q: p.q, e };
}

function dayLabel(t: number) {
  const d = new Date(t), now = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 864e5);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString("en-IN", { weekday: "long" });
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long" });
}

const STATUS: Record<string, { t: string; c: string }> = {
  draft: { t: "Waiting for your OK", c: "wait" },
  running: { t: "Sending", c: "wait" },
  done: { t: "Done", c: "on" },
  sent: { t: "Sent", c: "on" },
  failed: { t: "Didn't go through", c: "bad" },
  blocked: { t: "Blocked for safety", c: "bad" },
  dismissed: { t: "You said no", c: "off" },
};
function cardLine(c: any) {
  if (c.kind === "email") return { e: "✉️", t: c.subject || "Email", s: `To ${c.to || "someone"}` };
  if (c.kind === "event") return { e: "📅", t: c.title || "Calendar event", s: c.start ? new Date(c.start).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Calendar" };
  return { e: "🔌", t: c.label || c.tool || "App action", s: c.app ? c.app[0].toUpperCase() + c.app.slice(1) : "App" };
}

type Tab = "answers" | "watching" | "done" | "decisions" | "memory";
const DKIND: Record<string, string> = { router: "🧭", "safety gate": "🛡️", "task check": "⏱️", "inbox triage": "📥" };

export function History({ chats, held, onOpen, onDelete, onForget, onAsk, onRefresh }: {
  chats: Chat[]; held: Held | null; onOpen: (c: Chat) => void; onDelete: (id: string) => void; onForget: (i: number) => void; onAsk: (q: string) => void; onRefresh: () => void;
}) {
  const [tab, setTab] = useState<Tab>("answers");
  const [q, setQ] = useState("");
  useEffect(() => { onRefresh(); }, []);

  const [armed, setArmed] = useState<string | null>(null);   // two taps to delete a chat
  const answers = useMemo(() => {
    const k = q.trim().toLowerCase();
    return chats.filter((c) => c.pages.length).sort((a, b) => lastAt(b) - lastAt(a))
      .filter((c) => !k || c.pages.some((p) => summary(p).title.toLowerCase().includes(k) || p.q.toLowerCase().includes(k)));
  }, [chats, q]);
  const groups = useMemo(() => {
    const g: { day: string; items: Chat[] }[] = [];
    for (const c of answers) { const d = dayLabel(lastAt(c)); if (g[g.length - 1]?.day !== d) g.push({ day: d, items: [] }); g[g.length - 1].items.push(c); }
    return g;
  }, [answers]);
  const tasks = held?.tasks || [], cards = held?.cards || [], memory = held?.memory || [], decisions = held?.decisions || [];
  const tabs: { k: Tab; t: string; n: number }[] = [
    { k: "answers", t: "Chats", n: chats.length },
    { k: "watching", t: "Watching", n: tasks.filter((t) => t.status !== "done").length },
    { k: "done", t: "Done", n: cards.length },
    { k: "decisions", t: "Decisions", n: decisions.length },
    { k: "memory", t: "Memory", n: memory.length },
  ];

  return (
    <motion.div className="hist" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}>
      <p className="hello" style={{ margin: "4px 0 12px" }}>Log</p>
      <div className="tabs" role="tablist">
        {tabs.map((x) => (
          <button key={x.k} role="tab" aria-selected={tab === x.k} className={tab === x.k ? "on" : ""} onClick={() => setTab(x.k)}>
            {x.t}{x.n ? ` ${x.n}` : ""}
          </button>
        ))}
      </div>
      {tab === "answers" && (
        <div className="g2" style={{ marginTop: 0, marginBottom: 8 }}>
          <div className="card k statc"><span className="mono">Decisions today</span><div className="num">{decisions.filter((d: any) => new Date(d.at).toDateString() === new Date().toDateString()).length}</div><div className="cap">made by the quick models</div></div>
          <div className="card statc"><span className="mono">Chats</span><div className="num">{chats.filter((c) => c.pages.length).length}</div><div className="cap">{tasks.filter((t) => t.status !== "done").length} watch{tasks.filter((t) => t.status !== "done").length === 1 ? "" : "es"} running</div></div>
        </div>
      )}

      {tab === "answers" && (<>
        <input className="hist-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" enterKeyHint="search" />
        {groups.length === 0 && <Empty e="💬" t={q ? "Nothing matches that." : "Every chat lands here, sorted by day. Open one to carry on where you left off."} />}
        {groups.map((g) => (
          <section key={g.day} className="hist-group">
            <div className="hist-day mono">{g.day}</div>
            <div className="ul">
              {g.items.map((c) => (
                <ChatRow key={c.id} c={c} onOpen={onOpen} armed={armed === c.id}
                  onDelete={() => { if (armed === c.id) { onDelete(c.id); setArmed(null); } else { setArmed(c.id); setTimeout(() => setArmed((a) => (a === c.id ? null : a)), 2500); } }} />
              ))}
            </div>
          </section>
        ))}
      </>)}

      {tab === "watching" && (
        tasks.length === 0 ? <Empty e="⏰" t="Nothing yet. Try: watch the gold price every morning." ask="Every morning at 8, tell me the gold rate in Hyderabad" onAsk={onAsk} />
        : <div className="hist-list">{tasks.map((t) => {
            const last = (t.log || []).slice(-1)[0];
            return (
              <div key={t.id} className="hrow static">
                <span className="hrow-e"><Emoji e="⏰" size={26} /></span>
                <span className="hrow-m"><b>{plain(t.title)}</b><small>{last ? `${last.when} · ${plain(last.text)}` : "Starts soon"}</small>{t.check && <small className="dline">⚡ {t.runs || 0} quick checks · big model woken {t.woke || 0}×</small>}</span>
                <span className={"conn " + (t.status === "done" ? "off" : "on")}>{t.status === "done" ? "Finished" : "Live"}</span>
              </div>
            );
          })}</div>
      )}

      {tab === "done" && (
        cards.length === 0 ? <Empty e="✅" t="Emails, events and app actions I prepare show up here, with whether they went out." />
        : <div className="hist-list">{cards.map((c) => {
            const l = cardLine(c), st = STATUS[c.status] || { t: c.status, c: "off" };
            return (
              <div key={c.id} className="hrow static">
                <span className="hrow-e"><Emoji e={l.e} size={26} /></span>
                <span className="hrow-m"><b>{plain(l.t)}</b><small>{l.s} · {dayLabel(c.created)}, {clock(c.created)}</small></span>
                <span className={"conn " + st.c}>{st.t}</span>
              </div>
            );
          })}</div>
      )}

      {tab === "decisions" && (
        decisions.length === 0 ? <Empty e="🧭" t="Every call the quick decision models make for you shows up here: routing, safety checks, task checks, inbox triage." />
        : <div className="hist-list">{decisions.map((d, i) => (
            <div key={i + "" + d.at} className="hrow static dec">
              <span className="hrow-e"><Emoji e={DKIND[d.kind] || "🧭"} size={26} /></span>
              <span className="hrow-m">
                <small className="dkind">{d.kind}{d.subject ? ` · ${d.subject}` : ""} · {clock(d.at)}</small>
                <b>{d.choice}</b>
                {d.confidence != null && <span className="dbar"><i style={{ width: `${d.confidence}%` }} /><em>{d.confidence}% sure</em></span>}
                <small>{d.question}</small>
                {d.outcome && <small className="dout">→ {d.outcome}</small>}
              </span>
            </div>
          ))}</div>
      )}

      {tab === "memory" && (
        memory.length === 0 ? <Empty e="🧠" t="Tell me things worth keeping, like your mom's birthday or your usual order." ask="Remember that I prefer window seats on flights" onAsk={onAsk} />
        : <div className="hist-list">{memory.map((m, i) => (
            <div key={i + m} className="hrow static">
              <span className="hrow-e"><Emoji e="🧠" size={26} /></span>
              <span className="hrow-m"><b>{plain(m)}</b></span>
              <button className="forget" onClick={() => onForget(i)}>Forget</button>
            </div>
          ))}</div>
      )}
    </motion.div>
  );
}

function Empty({ e, t, ask, onAsk }: { e: string; t: string; ask?: string; onAsk?: (q: string) => void }) {
  return (
    <div className="hist-empty">
      <Emoji e={e} size={44} />
      <p>{t}</p>
      {ask && onAsk && <button className="idea" onClick={() => onAsk(ask)}>{ask}</button>}
    </div>
  );
}

// the first real photo in a chat's answers (a card the box found a photo for); null when there is none
function chatPhoto(c: Chat): string | null {
  for (let k = c.pages.length - 1; k >= 0; k--) for (const b of c.pages[k].blocks) if (b.type === "cards") for (const it of b.items || []) if (it.image) return it.image;
  return null;
}
export function lastPhoto(chats: Chat[]) {
  for (const c of [...chats].sort((a, b) => lastAt(b) - lastAt(a))) {
    const src = chatPhoto(c);
    if (src) { const s = chatSummary(c); return { src, chat: c, title: s.title.split(/[,:.]/)[0].slice(0, 40), sub: c.pages[c.pages.length - 1].q.slice(0, 40) }; }
  }
  return null;
}
const ICON: Record<string, string> = { "✉️": "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM4 7l8 6 8-6", "📍": "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z", "📈": "M5 19V11M12 19V5M19 19v-6", "📊": "M5 19V11M12 19V5M19 19v-6", "📅": "M4 9h16M8 3v4M16 3v4M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "⏰": "M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z", "🧭": "M5 12h14M13 6l6 6-6 6", "💬": "M5 5h14v10H9l-4 4z" };
function kindTile(e: string) {
  const tone = e === "✉️" ? "k" : e === "📍" ? "l" : e === "📈" || e === "📊" ? "o" : "";
  return <span className={"th " + tone}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={ICON[e] || ICON["💬"]} /></svg></span>;
}
function ChatRow({ c, onOpen, armed, onDelete }: { c: Chat; onOpen: (c: Chat) => void; armed?: boolean; onDelete?: () => void }) {
  const s = chatSummary(c), at = new Date(lastAt(c)), img = chatPhoto(c);
  const sent = c.pages.some((p) => p.blocks.some((b) => b.type === "action" && b.status === "done"));
  return (
    <div className="ur row4">
      <button className="d" onClick={() => onOpen(c)}><span>{at.toLocaleDateString("en-IN", { month: "short" })}</span><b>{at.getDate()}</b></button>
      <button className="rowmain" onClick={() => onOpen(c)}>
        {img ? <span className="th"><img src={img} alt="" referrerPolicy="no-referrer" /></span> : kindTile(s.e)}
        <span><b className="t">{s.title}</b><small>{c.pages.length > 1 ? `${c.pages.length} questions · ` : ""}{clock(lastAt(c))}</small></span>
      </button>
      {onDelete ? <button className={"st" + (armed ? " del" : sent ? " ok" : "")} aria-label="Delete chat" onClick={onDelete}>{armed ? "×" : sent ? <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M5 12.5l4.5 4.5L19 7" /></svg> : <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14M13 6l6 6-6 6" /></svg>}</button>
        : <span className={"st" + (sent ? " ok" : "")}>{sent ? <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M5 12.5l4.5 4.5L19 7" /></svg> : <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14M13 6l6 6-6 6" /></svg>}</span>}
    </div>
  );
}
export function RecentRows({ chats, onOpen }: { chats: Chat[]; onOpen: (c: Chat) => void }) {
  const list = chats.filter((c) => c.pages.length).sort((a, b) => lastAt(b) - lastAt(a)).slice(0, 3);
  return <div className="ul">{list.map((c) => <ChatRow key={c.id} c={c} onOpen={onOpen} />)}</div>;
}

// three most recent answers, for the home screen
export function Recent({ chats, onOpen, onAll }: { chats: Chat[]; onOpen: (c: Chat) => void; onAll: () => void }) {
  const list = chats.filter((c) => c.pages.length).sort((a, b) => lastAt(b) - lastAt(a)).slice(0, 3);
  if (!list.length) return null;
  return (
    <div style={{ marginTop: 26 }}>
      <div className="ideas-h"><span className="mono">Recent</span><button className="mono linkish" onClick={onAll}>See all</button></div>
      <div className="hist-list">
        {list.map((c) => { const s = chatSummary(c); return (
          <button key={c.id} className="hrow" onClick={() => onOpen(c)}>
            <span className="hrow-e"><Emoji e={s.e} size={26} />{c.pages.length > 1 && <i className="hrow-n">{c.pages.length}</i>}</span>
            <span className="hrow-m"><b>{s.title}</b><small>{dayLabel(lastAt(c))}, {clock(lastAt(c))}{c.pages.length > 1 ? ` · ${c.pages.length} questions` : ""}</small></span>
          </button>
        ); })}
      </div>
    </div>
  );
}
