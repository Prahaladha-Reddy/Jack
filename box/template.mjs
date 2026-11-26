// Builds the "jack-box" image in E2B's cloud: Node 24 + DeepSeek Harness + Jack's code, with the Jack server
// already running when the snapshot is taken. A new box therefore resumes a live, warm server. No secrets inside:
// the control plane writes env.json after boot and pings /internal/reload.
import { Template, defaultBuildLogger, waitForPort } from "e2b";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(new URL("../.env", import.meta.url), "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
process.env.E2B_API_KEY = env.E2B_API_KEY;
const t = Template({ fileContextPath: new URL(".", import.meta.url).pathname })
  .fromNodeImage("24")
  .runCmd("apt-get update && apt-get install -y --no-install-recommends bubblewrap git ripgrep curl ca-certificates python3 && rm -rf /var/lib/apt/lists/*", { user: "root" })
  .runCmd("mkdir -p /home/user/jack && cd /home/user/jack && npm init -y >/dev/null && npm install --no-audit --no-fund @deepseek-ai/dsh@0.2.2-rc.5 @deepseek-ai/dsh-sdk-client@0.2.2-rc.5 @deepseek-ai/dsh-tools@0.2.2-rc.5 @deepseek-ai/cordis 2>&1 | tail -3", { user: "user" })
  .copy(["remote/server.mjs", "remote/JACK.md", "remote/jack.cordis.yml", "remote/inspect.mjs"], "/home/user/jack/", { user: "user" })
  .copy(["plugins/jack-stream.ts", "plugins/jack-tools.ts"], "/home/user/jack/plugins/", { user: "user" })
  .runCmd("cd /home/user/jack && npm pkg set type=module && mkdir -p data && ls -la . plugins", { user: "user" })
  .setStartCmd("cd /home/user/jack && node server.mjs >> /home/user/jack/server.log 2>&1", waitForPort(8787));
const t0 = Date.now();
const info = await Template.build(t, "jack-box", { cpuCount: 4, memoryMB: 4096, onBuildLogs: defaultBuildLogger({ minLevel: "info" }) });
console.log("BUILT", JSON.stringify(info), Math.round((Date.now() - t0) / 1000) + "s");
process.exit(0);
