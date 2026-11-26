import fs from "node:fs";
import { composio } from "./mcp.mjs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const c = composio(env.COMPOSIO_API_KEY);
const list = await c.tool("COMPOSIO_MANAGE_CONNECTIONS", { toolkits: [{ name: "gmail", action: "list" }, { name: "googlecalendar", action: "list" }, { name: "telegram", action: "list" }] });
console.log("LIST:", JSON.stringify(list).slice(0, 1500));
const t0 = Date.now();
const s = await c.tool("COMPOSIO_SEARCH_TOOLS", { queries: [{ use_case: "search the web for today's gold rate in Hyderabad" }] });
console.log("SEARCH (", Date.now() - t0, "ms):", JSON.stringify(s).slice(0, 2500));
