// Upload local files into the box: node box/push.mjs local:remote ...
import { Sandbox } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const sbx = await Sandbox.connect(fs.readFileSync(new URL("./sandbox_id.txt", import.meta.url), "utf8").trim());
for (const pair of process.argv.slice(2)) {
  const [l, r] = pair.split(":");
  await sbx.files.write(r, fs.readFileSync(l));
  console.log("pushed", l, "->", r);
}
