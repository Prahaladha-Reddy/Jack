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
    { k: "done", t: "Done for you", n: cards.length },
    { k: "decisions", t: "Decisions", n: decisions.length },
    { k: "memory", t: "Remembers", n: memory.length },
  ];

  return (
    <motion.div className="hist" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}>
      <span className="mono">Everything so far</span>
      <h1 className="hist-h">History</h1>
      <div className="seg" role="tablist">
        {tabs.map((x) => (
          <button key={x.k} role="tab" aria-selected={tab === x.k} className={tab === x.k ? "on" : ""} onClick={() => setTab(x.k)}>
            {x.t}<span>{x.n}</span>
          </button>
        ))}
      </div>

      {tab === "answers" && (<>
        <input className="hist-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your chats" enterKeyHint="search" />
        {groups.length === 0 && <Empty e="💬" t={q ? "Nothing matches that." : "Every chat lands here, sorted by day. Open one to carry on where you left off."} />}
        {groups.map((g) => (
          <section key={g.day} className="hist-group">
            <div className="hist-day mono">{g.day}<span>{g.items.length}</span></div>
            <div className="hist-list">
              {g.items.map((c) => { const s = chatSummary(c); return (
                <div key={c.id} className="hrow-wrap">
                  <button className="hrow" onClick={() => onOpen(c)}>
                    <span className="hrow-e"><Emoji e={s.e} size={26} />{c.pages.length > 1 && <i className="hrow-n">{c.pages.length}</i>}</span>
                    <span className="hrow-m"><b>{s.title}</b>{s.sub && <small>{s.sub}</small>}</span>
                    <span className="hrow-t mono">{clock(lastAt(c))}</span>
                  </button>
                  <button className={"hrow-x" + (armed === c.id ? " armed" : "")} aria-label="Delete chat"
                    onClick={() => { if (armed === c.id) { onDelete(c.id); setArmed(null); } else { setArmed(c.id); setTimeout(() => setArmed((a) => (a === c.id ? null : a)), 2500); } }}>
                    {armed === c.id ? "Delete" : "×"}
                  </button>
                </div>
              ); })}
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
