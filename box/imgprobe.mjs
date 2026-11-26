import fs from "node:fs";
import { composio } from "./mcp.mjs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const c = composio(env.COMPOSIO_API_KEY);
const r = await c.tool("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "PARALLEL_IMAGE_SEARCH", arguments: { search_queries: ["Biryani Hills restaurant Banjara Hills Hyderabad"], mode: "fast" } }], thought: "probe" });
const res = r?.data?.results?.[0];
const d = res?.response?.data ?? res?.data ?? res;
console.log(JSON.stringify(d, null, 1).slice(0, 2500));
