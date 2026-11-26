import fs from "node:fs";
import { composio } from "./mcp.mjs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const c = composio(env.COMPOSIO_API_KEY);
const slugs = ["PARALLEL_SEARCH_WEB", "PARALLEL_IMAGE_SEARCH", "GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL", "GOOGLECALENDAR_EVENTS_LIST", "GOOGLECALENDAR_CREATE_EVENT"];
const r = await c.tool("COMPOSIO_GET_TOOL_SCHEMAS", { tool_slugs: slugs });
fs.writeFileSync(new URL("./schemas.json", import.meta.url), JSON.stringify(r, null, 1));
const tools = r?.data?.tool_schemas || r?.data || r;
for (const s of slugs) {
  const t = tools[s] || (Array.isArray(tools) ? tools.find(x => x.tool_slug === s) : null);
  if (!t) { console.log(s, "MISSING"); continue; }
  const p = t.input_schema?.properties || t.inputSchema?.properties || {};
  console.log("==", s, "required:", JSON.stringify(t.input_schema?.required || []));
  for (const [k, v] of Object.entries(p)) console.log("  ", k, ":", v.type, "-", String(v.description || "").slice(0, 110).replace(/\n/g, " "));
}
