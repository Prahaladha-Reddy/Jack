// Renders Jack's generated page, block by block, as the blocks stream in.
import { useState } from "react";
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
  const pts: { x: string; y: number }[] = (b.points || []).filter((p: any) => Number.isFinite(Number(p.y))).map((p: any) => ({ x: String(p.x), y: Number(p.y) })).slice(0, 16);
  if (pts.length < 2) return null;
  const W = 320, H = 150, padB = 22, padT = 10;
  const ys = pts.map((p) => p.y), min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const x = (i: number) => (i / (pts.length - 1)) * (W - 16) + 8;
  const y = (v: number) => padT + (1 - (v - min) / span) * (H - padB - padT);
  const last = pts[pts.length - 1], first = pts[0];
  const up = last.y >= first.y;
  if (b.kind === "bar") {
    const bw = (W - 16) / pts.length - 6;
    return (
      <div className="card chart">
        <div className="head"><b>{b.title}</b><span className="mono">{b.unit || ""}</span></div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {pts.map((p, i) => {
            const h = Math.max(3, ((p.y - Math.min(0, min)) / (max - Math.min(0, min) || 1)) * (H - padB - padT));
            return <g key={i}>
              <rect x={8 + i * (bw + 6)} y={H - padB - h} width={bw} height={h} rx={6} fill={i === pts.length - 1 ? "var(--ink)" : "var(--ground-2)"} />
              <text x={8 + i * (bw + 6) + bw / 2} y={H - 6} textAnchor="middle" fontFamily="var(--mono)" fontSize="9" fill="var(--ink-3)">{p.x.slice(0, 6)}</text>
            </g>;
          })}
        </svg>
      </div>
    );
  }
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
  const area = `${d} L${x(pts.length - 1)},${H - padB} L${x(0)},${H - padB} Z`;
  return (
    <div className="card chart">
      <div className="head"><b>{b.title}</b><span className="mono">{b.unit || ""} {last.y.toLocaleString("en-IN")}</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="cg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--ink)" stopOpacity="0.07" />
            <stop offset="1" stopColor="var(--ink)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#cg)" />
        <motion.path d={d} fill="none" stroke="var(--ink)" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"
          initial={{ pathLength: 0 } as any} animate={{ pathLength: 1 } as any} transition={{ duration: 1.1, ease: [0.2, 0.8, 0.2, 1] }} vectorEffect="non-scaling-stroke" />
        <circle cx={x(pts.length - 1)} cy={y(last.y)} r="4" fill="var(--signal)" />
        {pts.map((p, i) => (i % Math.ceil(pts.length / 6) === 0 || i === pts.length - 1) && (
          <text key={i} x={x(i)} y={H - 4} textAnchor="middle" fontFamily="var(--mono)" fontSize="9" fill="var(--ink-3)">{p.x.slice(0, 6)}</text>
        ))}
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
    case "stats":
      return (
        <motion.div className="stats" {...enter}>
          {(b.items || []).slice(0, 3).map((s: any, i: number) => (
            <motion.div className="card stat" key={i} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 * i, duration: 0.5 }}>
              <span className="v" style={{ fontSize: String(s.value).length > 9 ? 26 : String(s.value).length > 7 ? 31 : undefined }}>{s.value}</span>
              <div>
                <div className="l">{s.label}</div>
                {s.delta && <span className={"delta " + (trend(s.delta) || "flat")} style={{ marginTop: 8, display: "inline-block" }}>{s.delta}</span>}
              </div>
            </motion.div>
          ))}
        </motion.div>
      );
    case "table": {
      const cols: string[] = b.columns || [];
      return (
        <motion.div className="card tbl" {...enter}>
          <div className="scrollx">
            <table>
              <thead><tr>{cols.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
              <tbody>
                {(b.rows || []).slice(0, 12).map((r: any[], i: number) => (
                  <tr key={i}>{(r || []).map((v, j) => <td key={j} className={b.trend === j ? trend(v) : ""}>{String(v)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      );
    }
    case "chart":
      return <motion.div {...enter}><Chart b={b} /></motion.div>;
    case "cards":
      return (
        <motion.div className="rail" {...enter}>
          {(b.items || []).slice(0, 6).map((c: any, i: number) => <PhotoCard key={i} c={c} i={i} onOpen={() => h.open(c)} />)}
        </motion.div>
      );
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
        <motion.div className="card rows" {...enter}>
          {(b.items || []).slice(0, 10).map((r: any, i: number) => (
            <div className="row" key={i}>
              {r.emoji && r.emoji !== "•" ? <span style={{ width: 36, height: 36, borderRadius: 12, background: "var(--paper-2)", display: "grid", placeItems: "center", flex: "none" }}><Emoji e={r.emoji} size={22} /></span> : <span style={{ width: 6, height: 6, borderRadius: 9, background: "var(--ink-3)", marginTop: 8, flex: "none" }} />}
              <div><b>{r.title}</b>{r.desc && <span>{r.desc}</span>}</div>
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
          <div className="mono" style={{ marginBottom: 10 }}>What next</div>
          <div className="card">
            {(b.items || []).slice(0, 4).map((q: string, i: number) => (
              <button key={i} onClick={() => h.ask(q)}><span>{q}</span><Arrow /></button>
            ))}
          </div>
        </motion.div>
      );
    case "action":
    case "task":
      return <motion.div {...enter}>{h.renderLive(b)}</motion.div>;
    default:
      return null;
  }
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
