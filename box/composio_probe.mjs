import { Composio } from "@composio/core";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const composio = new Composio({ apiKey: env.COMPOSIO_API_KEY });
const session = await composio.create("noor-probe-1");
console.log("session keys:", Object.keys(session));
console.log("mcp:", session.mcp ? { url: session.mcp.url, headers: Object.keys(session.mcp.headers || {}) } : null);
const tools = await session.tools();
console.log("tools type:", typeof tools, Array.isArray(tools) ? tools.length : Object.keys(tools).length);
const names = Array.isArray(tools) ? tools.map(t => t.name || t.function?.name) : Object.keys(tools);
console.log(names.slice(0, 40));
try { const a = await session.authorize("gmail"); console.log("authorize gmail:", Object.keys(a), (a.redirectUrl || a.redirect_url || "").slice(0, 80)); } catch (e) { console.log("authorize err", e.message); }
