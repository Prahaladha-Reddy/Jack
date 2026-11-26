// 3D emoji art (Microsoft Fluent Emoji 3D, MIT licence) fetched by codepoint from a pinned CDN package.
import { useState } from "react";

const BASE = "https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/";

function code(e: string, keepFe0f: boolean) {
  const cps: string[] = [];
  for (const ch of e) {
    const c = ch.codePointAt(0)!;
    if (!keepFe0f && c === 0xfe0f) continue;
    cps.push(c.toString(16));
  }
  return cps.join("-");
}

// soft pastel tint picked from the emoji so each card gets its own colour
const TINTS = ["#f1ecff", "#ffefe8", "#e8f7f0", "#e8f1ff", "#fff6e0", "#fdeef5", "#eef6e6"];
export function tint(e: string) {
  let h = 0;
  for (const ch of e || "?") h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return TINTS[h % TINTS.length];
}

export function Emoji({ e, size, className }: { e?: string; size?: number; className?: string }) {
  const glyph = (e || "✨").trim();
  const [step, setStep] = useState(0);
  const urls = [BASE + code(glyph, false) + ".webp", BASE + code(glyph, true) + ".webp"];
  if (step >= urls.length) {
    return <span className={className} style={{ fontSize: (size || 32) * 0.8, lineHeight: 1, width: size, height: size, display: "inline-grid", placeItems: "center" }}>{glyph}</span>;
  }
  return <img className={className} src={urls[step]} width={size} height={size} alt="" loading="lazy" decoding="async" onError={() => setStep(step + 1)} />;
}
