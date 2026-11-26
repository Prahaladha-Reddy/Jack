// One-time: create the "jack" Turso database (hosted SQLite) in Mumbai and a token for it. Keys never printed.
import fs from "node:fs";
const learn = fs.readFileSync("/Users/prahaladreddy/Developer/learn_voice/.env", "utf8");
const KEY = learn.match(/^\s*(?:export\s+)?Turso_API_KEY\s*=\s*(.*)$/mi)[1].trim().replace(/^["']|["']$/g, "");
const api = async (method, path, body) => {
  const r = await fetch("https://api.turso.tech/v1" + path, { method, headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 200) }; }
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
};
const orgs = await api("GET", "/organizations");
console.log("orgs:", orgs.map((o) => o.slug + " (" + o.type + ")").join(", "));
const org = orgs[0].slug;
const groups = (await api("GET", `/organizations/${org}/groups`)).groups || [];
console.log("groups:", groups.map((g) => g.name + "@" + (g.primary || g.locations)).join(", ") || "none");
let group = groups[0]?.name;
if (!group) { await api("POST", `/organizations/${org}/groups`, { name: "default", location: "aws-ap-south-1" }); group = "default"; console.log("created group default in Mumbai"); }
const dbs = (await api("GET", `/organizations/${org}/databases`)).databases || [];
let db = dbs.find((d) => d.Name === "jack" || d.name === "jack");
if (!db) { db = (await api("POST", `/organizations/${org}/databases`, { name: "jack", group })).database; console.log("created database jack"); }
const host = db.Hostname || db.hostname;
const tok = (await api("POST", `/organizations/${org}/databases/jack/auth/tokens?authorization=full-access`)).jwt;
// save to Jack's .env (gitignored), replacing old values
const p = "/Users/prahaladreddy/Developer/valo_demo/.env";
let env = fs.readFileSync(p, "utf8").replace(/^TURSO_(URL|TOKEN)=.*\n?/gm, "");
if (!env.endsWith("\n")) env += "\n";
env += `TURSO_URL=https://${host}\nTURSO_TOKEN=${tok}\n`;
fs.writeFileSync(p, env, { mode: 0o600 });
// prove it works with a real query
const q = await fetch(`https://${host}/v2/pipeline`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql: "select 1 + 1 as two, sqlite_version() as v" } }, { type: "close" }] }) });
const qj = await q.json();
console.log("host", host, "| query:", JSON.stringify(qj.results?.[0]?.response?.result?.rows));
