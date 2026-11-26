// Renders Jack's generated page, block by block, as the blocks stream in.
import { useState, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { Emoji, tint } from "./emoji";

export type Block = { type: string; [k: string]: any };

const enter = {
  initial: { opacity: 0, y: 8, filter: "blur(3px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  transition: { duration: 0.42, ease: [0.2, 0.8, 0.2, 1] as any },
};

export const Arrow = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" style={{ flex: "none" }} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
);

// **word** -> <b>word</b>, everything else stays in the lighter tone
export function TwoTone({ text }: { text: string }) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : <span key={i}>{p}</span>))}</>;
}

function trend(v: unknown) {
  const t = String(v ?? "").trim();
  if (/^\+|↑|▲/.test(t)) return "up";
  if (/^[-−]|↓|▼/.test(t)) return "down";
  return "";
}

function Chart({ b }: { b: Block }) {
  const pts: { x: string; y: number }[] = (b.points || []).filter((p: any) => Number.isFinite(Number(p.y))).map((p: any) => ({ x: String(p.x), y: Number(p.y) })).slice(0, 14);
  if (pts.length < 2) return null;
  const W = 320, H = 150, padB = 22, padT = 18;
  const ys = pts.map((p) => p.y), min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const last = pts[pts.length - 1], first = pts[0];
  const change = first.y ? ((last.y - first.y) / Math.abs(first.y)) * 100 : 0;
  const head = (
    <div className="head"><span className="mono">{b.title}{b.unit ? ` · ${b.unit}` : ""}</span>{Math.abs(change) >= 0.1 && <span className="pill">{change > 0 ? "+" : ""}{change.toFixed(1)}%</span>}</div>
  );
  const fmt = (v: number) => (Math.abs(v) >= 10000 ? `${(v / 1000).toFixed(1)}k` : v.toLocaleString("en-IN"));
  const label = (i: number) => i % Math.ceil(pts.length / 7) === 0 || i === pts.length - 1;
  if (b.kind === "bar") {
    const lo = Math.min(0, min) === 0 && min > 0 ? min - span * 0.6 : Math.min(0, min);
    const bw = (W - 8) / pts.length - 8, Y = (v: number) => padT + (1 - (v - lo) / (max - lo || 1)) * (H - padB - padT);
    return (
      <div className="card chart">{head}
        <svg viewBox={`0 0 ${W} ${H}`}>
          <defs><pattern id="hz" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--ink)" strokeWidth="1.6" strokeOpacity=".28" /></pattern>
            <linearGradient id="ob" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ff9a5c" /><stop offset="1" stopColor="#f26a2e" /></linearGradient></defs>
          {pts.map((p, i) => {
            const x = 4 + i * (bw + 8), y = Y(p.y), on = i === pts.length - 1;
            return <g key={i}>
              <rect x={x} y={y} width={bw} height={Math.max(3, H - padB - y)} rx={6} fill={on ? "url(#ob)" : "url(#hz)"} stroke={on ? "none" : "var(--ink)"} strokeOpacity=".1" />
              {on && <text x={x + bw / 2} y={y - 6} textAnchor="middle" fontFamily="var(--mono)" fontSize="9.5" fill="#f26a2e">{fmt(p.y)}</text>}
              {label(i) && <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontFamily="var(--mono)" fontSize="9" fill="var(--ink-3)">{p.x.slice(0, 6)}</text>}
            </g>;
          })}
        </svg>
      </div>
    );
  }
  const x = (i: number) => (i / (pts.length - 1)) * (W - 24) + 12, y = (v: number) => padT + (1 - (v - min) / span) * (H - padB - padT);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
  return (
    <div className="card chart">{head}
      <svg viewBox={`0 0 ${W} ${H}`}>
        <defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f26a2e" stopOpacity="0.18" /><stop offset="1" stopColor="#f26a2e" stopOpacity="0" /></linearGradient></defs>
        <path d={`${d} L${x(pts.length - 1)},${H - padB} L${x(0)},${H - padB} Z`} fill="url(#cg)" />
        <motion.path d={d} fill="none" stroke="var(--ink)" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" initial={{ pathLength: 0 } as any} animate={{ pathLength: 1 } as any} transition={{ duration: 1, ease: [0.2, 0.8, 0.2, 1] }} />
        <circle cx={x(pts.length - 1)} cy={y(last.y)} r="4.5" fill="#fff" stroke="#f26a2e" strokeWidth="2.4" />
        <text x={x(pts.length - 1)} y={y(last.y) - 10} textAnchor="end" fontFamily="var(--mono)" fontSize="9.5" fill="#f26a2e">{fmt(last.y)}</text>
        {pts.map((p, i) => label(i) && <text key={i} x={x(i)} y={H - 4} textAnchor="middle" fontFamily="var(--mono)" fontSize="9" fill="var(--ink-3)">{p.x.slice(0, 6)}</text>)}
      </svg>
    </div>
  );
}

function Photo({ src, onFail }: { src?: string; onFail?: () => void }) {
  const [on, setOn] = useState(false);
  if (!src) return null;
  return <img className={"photo" + (on ? " on" : "")} src={src} alt="" referrerPolicy="no-referrer" onLoad={() => setOn(true)} onError={onFail} />;
}

export type Handlers = {
  ask: (q: string) => void;
  open: (item: any) => void;
  renderLive: (b: Block) => React.ReactNode;
};

export function BlockView({ b, h }: { b: Block; h: Handlers }) {
  switch (b.type) {
    case "lede":
      return <motion.p className="lede" {...enter}><TwoTone text={b.text} /></motion.p>;
    case "section":
      return (
        <motion.div className="sec" {...enter}>
          <h3>{b.title}</h3>
          {b.sub && <p>{b.sub}</p>}
        </motion.div>
      );
    case "stats": {
      const items = (b.items || []).slice(0, 3);
      const short = (v: any) => String(v ?? "").length <= 9 && /\d/.test(String(v ?? ""));
      // Tiles only for short numbers. A phone number, a long value or text becomes a label/value list, so nothing overflows.
      if (!items.length) return null;
      if (!items.every((s: any) => short(s.value))) {
        return (
          <motion.div className="card facts" {...enter}>
            {items.map((s: any, i: number) => (
              <div className="fr" key={i}><span className="mono">{s.label}</span><b>{s.value}</b></div>
            ))}
          </motion.div>
        );
      }
      return (
        <motion.div className="stats" {...enter}>
          {items.map((s: any, i: number) => (
            <motion.div className={"card stat" + (i === 0 ? " o" : i === 1 ? " k" : "")} key={i} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 * i, duration: 0.5 }}>
              <span className="l mono">{s.label}</span>
              <div>
                <span className="v" style={{ fontSize: String(s.value).length > 7 ? 21 : String(s.value).length > 5 ? 25 : 30 }}>{s.value}</span>
                {/[1-9]/.test(String(s.delta || "")) && <span className={"delta " + (trend(s.delta) || "flat")}>{s.delta}</span>}
              </div>
            </motion.div>
          ))}
        </motion.div>
      );
    }
    case "table": {
      const cols: string[] = b.columns || [];
      const rows: any[][] = (b.rows || []).slice(0, 12);
      const num = (v: any) => /^[\s₹$+\-−]*[\d.,]+\s*(%|k|K|L|cr|\/g|\/kg|★)?\s*$/.test(String(v)) || /^[\d.]+★$/.test(String(v));
      const long = rows.some((r) => (r || []).some((v) => String(v).length > 16));
      // A phone fits about 3 short columns. Wider tables become ONE card of lines: the name with its details under it,
      // and the key number on the right. Never a sideways scroll, never a pile of separate blocks.
      if (cols.length > 3 || long) {
        const key = cols.findIndex((c, j) => j > 0 && rows.every((r) => r?.[j] == null || num(r[j])));
        return (
          <motion.div className="card lt" {...enter}>
            {rows.map((r, i) => (
              <div className="ln" key={i}>
                <span><b>{String(r?.[0] ?? "")}</b><small>{cols.map((c, j) => (j > 0 && j !== key && r?.[j] != null && String(r[j]).trim() ? `${c}: ${r[j]}` : null)).filter(Boolean).join(" · ")}</small></span>
                {key > 0 && <span className="v">{String(r?.[key] ?? "")}</span>}
              </div>
            ))}
          </motion.div>
        );
      }
      return (
        <motion.div className="card tbl" {...enter}>
          <table>
            <thead><tr>{cols.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>
              {rows.map((r: any[], i: number) => (
                <tr key={i}>{(r || []).map((v, j) => { const t = j > 0 && /^[+\-−]\s?[\d₹]/.test(String(v).trim()) ? trend(v) : ""; return <td key={j} className={(t || "") + (j > 0 && num(v) ? " n" : "")}>{t ? <span>{String(v)}</span> : String(v)}</td>; })}</tr>
              ))}
            </tbody>
          </table>
        </motion.div>
      );
    }
    case "chart":
      return <motion.div {...enter}><Chart b={b} /></motion.div>;
    case "cards":
      return <Places items={(b.items || []).slice(0, 6)} open={h.open} />;
    case "tiles":
      return (
        <motion.div className="tiles" {...enter}>
          {(b.items || []).slice(0, 6).map((t: any, i: number) => (
            <motion.button key={i} className="card tl" onClick={() => h.open(t)}
              initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.05 * i, duration: 0.45 }}>
              <Emoji e={t.emoji} size={56} />
              <b>{t.title}</b>
              {t.sub && <span>{t.sub}</span>}
            </motion.button>
          ))}
        </motion.div>
      );
    case "list":
      return (
        <motion.div className="ul" {...enter}>
          {(b.items || []).slice(0, 10).map((r: any, i: number) => (
            <div className="ur" key={i}>
              <span className="th">{r.emoji && r.emoji !== "•" ? <Emoji e={r.emoji} size={24} /> : <i className="dot" />}</span>
              <span><b className="t">{r.title}</b>{r.desc && <small>{r.desc}</small>}</span>
            </div>
          ))}
        </motion.div>
      );
    case "steps":
      return (
        <motion.div className="steps" {...enter}>
          {(b.items || []).slice(0, 6).map((s: any, i: number) => (
            <div className="card step" key={i}>
              <span className="mono">{String(i + 1).padStart(2, "0")}</span>
              <b>{s.title}</b>
              {s.desc && <span>{s.desc}</span>}
            </div>
          ))}
        </motion.div>
      );
    case "callout": {
      const tone = ["good", "warn", "info"].includes(b.tone) ? b.tone : "info";
      const dot = tone === "good" ? "var(--good)" : tone === "warn" ? "var(--signal)" : "var(--ink-3)";
      return <motion.div className={"callout " + tone} {...enter}><span className="dotc" style={{ background: dot }} /><span><TwoTone text={b.text} /></span></motion.div>;
    }
    case "next":
      return (
        <motion.div className="next" {...enter}>
          <div className="mono" style={{ margin: "0 2px 8px" }}>What next</div>
          <div className="ul">
            {(b.items || []).slice(0, 4).map((q: string, i: number) => (
              <button className="ur nx" key={i} onClick={() => h.ask(q)}><span><b className="t">{q}</b></span><span className="st"><Arrow /></span></button>
            ))}
          </div>
        </motion.div>
      );
    case "images":
      return <Gallery b={b} />;
    case "buttons":
      return (
        <motion.div className="btns" {...enter}>
          {(b.items || []).slice(0, 3).map((x: any, i: number) => x.url
            ? <a key={i} className={"btn" + (i ? "" : " pri")} href={x.url} target="_blank" rel="noopener noreferrer">{x.label}<Out /></a>
            : <button key={i} className={"btn" + (i ? "" : " pri")} onClick={() => h.ask(x.ask || x.label)}>{x.label}</button>)}
        </motion.div>
      );
    case "links":
      return (
        <motion.div className="ul lk" {...enter}>
          {(b.items || []).slice(0, 5).map((x: any, i: number) => (
            <a key={i} className="ur nx" href={x.url} target="_blank" rel="noopener noreferrer">
              <span><b className="t">{x.title || host(x.url)}</b><small>{x.source || host(x.url)}</small></span><span className="st"><Out /></span>
            </a>
          ))}
        </motion.div>
      );
    case "action":
    case "task":
      return <motion.div {...enter}>{h.renderLive(b)}</motion.div>;
    default:
      return null;
  }
}

// meta like "Road 12 · 4.5★ · ₹1,200 for two · open till 10:30" -> rating, price and the rest as small chips
function Chips({ meta }: { meta: string }) {
  const parts = String(meta).split(/\s*[·|•]\s*/).map((x) => x.trim()).filter(Boolean).slice(0, 4);
  if (!parts.length) return null;
  return (
    <span className="mchips">
      {parts.map((p, i) => {
        const star = /([\d.]+)\s*★|★\s*([\d.]+)/.exec(p), money = /₹/.test(p);
        return <i key={i} className={star ? "r" : money ? "m" : ""}>{star ? `★ ${star[1] || star[2]}` : p}</i>;
      })}
    </span>
  );
}

// Places: the first item with a real photo leads as a photo card; everything else is a clean row.
// An item without a real photo never gets stand-in art: a wrong or fake picture is worse than none.
function Places({ items, open }: { items: any[]; open: (item: any) => void }) {
  const [bad, setBad] = useState<Record<number, boolean>>({});
  const lead = items.findIndex((c, i) => c.image && !bad[i]);
  return (
    <motion.div {...enter} style={{ margin: "12px 0" }}>
      {lead >= 0 && (
        <button className="card ph lead" onClick={() => open(items[lead])}>
          <img src={items[lead].image} alt="" referrerPolicy="no-referrer" onError={() => setBad((b) => ({ ...b, [lead]: true }))} />
          {items[lead].tags?.[0] && <span className="tl pill w">{items[lead].tags[0]}</span>}
          <span className="in"><b>{items[lead].title}</b>{items[lead].meta && <small>{items[lead].meta}</small>}</span>
        </button>
      )}
      <div className="ul" style={{ marginTop: lead >= 0 ? 8 : 0 }}>
        {items.map((c, i) => i === lead ? null : (
          <button className="ur place" key={i} onClick={() => open(c)}>
            {c.image && !bad[i] ? <span className="th"><img src={c.image} alt="" referrerPolicy="no-referrer" onError={() => setBad((b) => ({ ...b, [i]: true }))} /></span> : <span className="rank">{String(i + 1).padStart(2, "0")}</span>}
            <span className="pm"><b className="t">{c.title}</b><Chips meta={c.meta || ""} />{c.desc && <small>{c.desc}</small>}</span>
            <span className="st"><Arrow /></span>
          </button>
        ))}
      </div>
    </motion.div>
  );
}

function PhotoCard({ c, i, onOpen }: { c: any; i: number; onOpen: () => void }) {
  const [failed, setFailed] = useState(false);
  const hasPhoto = !!c.image && !failed;
  return (
    <motion.button className="card pc" onClick={onOpen}
      initial={{ opacity: 0, x: 28 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.07 * i, duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }}>
      <div className="art" style={{ background: tint(c.emoji) }}>
        <span className="em3d" style={{ opacity: hasPhoto ? 0 : 1 }}><Emoji e={c.emoji} size={86} /></span>
        {hasPhoto && <Photo src={c.image} onFail={() => setFailed(true)} />}
      </div>
      <div className="body">
        {c.meta && <span className="meta">{c.meta}</span>}
        <b>{c.title}</b>
        {c.desc && <p>{c.desc}</p>}
      </div>
    </motion.button>
  );
}

const Out = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" style={{ flex: "none" }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M9 7h8v8" /></svg>
);
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

// Photo gallery, Pinterest-style: two equal columns, each photo goes into the shorter column, and its box is
// reserved from the real width/height before it loads, so nothing jumps. A photo that fails to load drops out.
function Gallery({ b }: { b: Block }) {
  const [bad, setBad] = useState<Record<number, boolean>>({});
  const [on, setOn] = useState<Record<number, boolean>>({});
  const items: any[] = (b.items || []).filter((x: any) => x?.src);
  // a photo that has not arrived in 10 s drops out rather than sitting as an empty box
  useEffect(() => { const t = setTimeout(() => setBad((o) => { const n = { ...o }; items.forEach((_, i) => { if (!onRef.current[i]) n[i] = true; }); return n; }), 10000); return () => clearTimeout(t); }, [items.length]);
  const onRef = useRef<Record<number, boolean>>({}); onRef.current = on;
  const cols: { it: any; i: number }[][] = [[], []], hgt = [0, 0];
  items.forEach((it, i) => {
    if (bad[i]) return;
    const r = it.w && it.h ? it.h / it.w : 0.75, c = hgt[0] <= hgt[1] ? 0 : 1;
    cols[c].push({ it, i }); hgt[c] += r;
  });
  if (!items.length) return null;
  return (
    <motion.div className="gal" {...enter}>
      {b.title && <div className="mono" style={{ margin: "0 2px 8px" }}>{b.title}</div>}
      <div className="galc">
        {cols.map((col, k) => (
          <div key={k} className="gcol">
            {col.map(({ it, i }) => (
              <a key={i} className="gtile" href={it.link || it.full || it.src} target="_blank" rel="noopener noreferrer"
                style={{ aspectRatio: `${it.w || 4} / ${it.h || 3}`, transitionDelay: `${(i % 6) * 60}ms` }}>
                <img src={it.src} alt="" loading="lazy" referrerPolicy="no-referrer" className={on[i] ? "on" : ""}
                  onLoad={() => setOn((o) => ({ ...o, [i]: true }))} onError={() => setBad((o) => ({ ...o, [i]: true }))} />
                {it.site && <span className="gsite">{it.site}</span>}
              </a>
            ))}
          </div>
        ))}
      </div>
    </motion.div>
  );
}
