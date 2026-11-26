// Where do photos get lost? search -> host filter -> size filter -> decision model, with counts at each stage.
import fs from "node:fs";
import { composio } from "./mcp.mjs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const q = process.argv[2] || "Gandikota fort";
const c = composio(env.COMPOSIO_API_KEY);
const r = await c.tool("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "PARALLEL_IMAGE_SEARCH", arguments: { search_queries: [q], mode: "fast" } }], thought: "probe" });
const res = r?.data?.results?.[0]; const d = res?.response?.data ?? res?.data ?? res;
const all = (d?.results || []).map((x) => ({ src: x.image_url || x.url }));
console.log("search returned", all.length);
const BAD = /shutterstock|alamy|dreamstime|istockphoto|gettyimages|123rf|depositphotos|ftcdn|adobestock|vectorstock|freepik|pngtree|clipart|logo|icon|sprite|favicon|avatar/i;
const ok = all.filter((x) => x.src && /^https:\/\//.test(x.src) && !BAD.test(x.src));
console.log("after host filter", ok.length);
for (const x of ok) {
  try { const m = await (await fetch(`https://wsrv.nl/?url=${encodeURIComponent(x.src)}&output=json`, { signal: AbortSignal.timeout(6000) })).json(); x.w = m.width; x.h = m.height; } catch (e) { x.err = e.message; }
  console.log(x.w ? `${x.w}x${x.h}` : "FAIL " + (x.err || ""), x.src.slice(0, 90));
}
