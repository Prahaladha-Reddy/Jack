// Smoke test: can an E2B box install and start DeepSeek Harness?
import { Sandbox } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const sbx = await Sandbox.create({ timeoutMs: 30 * 60_000 });
console.log("sandbox", sbx.sandboxId);
const run = async (cmd, t = 600_000) => {
  const r = await sbx.commands.run(cmd, { timeoutMs: t }).catch(e => e);
  console.log(`$ ${cmd}\n${(r.stdout || "").slice(-1500)}${(r.stderr || "").slice(-1500)}rc=${r.exitCode}\n`);
  return r;
};
await run("uname -m; cat /etc/os-release | head -2; node -v; nproc; free -g | head -2; df -h / | tail -1");
await run("curl -fsSL https://nodejs.org/dist/v24.11.1/node-v24.11.1-linux-x64.tar.xz -o /tmp/n.tar.xz && sudo tar -xJf /tmp/n.tar.xz -C /usr/local --strip-components=1 && node -v", 300_000);
await run("mkdir -p ~/dsh && cd ~/dsh && npm init -y >/dev/null && time npm install --no-audit --no-fund @deepseek-ai/dsh@0.2.2-rc.5 2>&1 | tail -5", 900_000);
await run("cd ~/dsh && npx dsh --help 2>&1 | head -80");
fs.writeFileSync(new URL("./sandbox_id.txt", import.meta.url), sbx.sandboxId);
console.log("kept alive:", sbx.sandboxId);
