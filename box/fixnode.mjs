import { Sandbox } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const id = fs.readFileSync(new URL("./sandbox_id.txt", import.meta.url), "utf8").trim();
const sbx = await Sandbox.connect(id, { timeoutMs: 30 * 60_000 });
const run = async (cmd, t = 900_000) => {
  const r = await sbx.commands.run(cmd, { timeoutMs: t }).catch(e => e);
  console.log(`$ ${cmd}\n${(r.stdout || "").slice(-2500)}${(r.stderr || "").slice(-2500)}rc=${r.exitCode}\n`);
  return r;
};
await run("which -a node npm npx; ls -la /usr/local/bin | head; tail -30 $(ls -t ~/.npm/_logs/*.log | head -1)");
// clean install of Node 24 into its own folder, put it first on PATH
await run("mkdir -p ~/node24 && tar -xJf /tmp/n.tar.xz -C ~/node24 --strip-components=1 && ~/node24/bin/node -v && ~/node24/bin/npm -v");
await run("export PATH=$HOME/node24/bin:$PATH; cd ~/dsh && npm install --no-audit --no-fund @deepseek-ai/dsh@0.2.2-rc.5 > install.log 2>&1; echo rc=$?; tail -15 install.log; ls node_modules | wc -l");
await run("export PATH=$HOME/node24/bin:$PATH; cd ~/dsh && npx dsh --help 2>&1 | head -80");
