// Runs inside the box: one harness turn, print every notification shape.
import { DeepSeekHarness } from "@deepseek-ai/dsh-sdk-client";
const h = new DeepSeekHarness({
  profile: "sdk",
  dshHome: "/home/user/.dsh",
  provider: process.env.PROVIDER || "openrouter",
  model: process.env.MODEL || "nvidia/nemotron-3-ultra-550b-a55b:free",
  initializeTimeoutMs: 60000,
  patches: ["/home/user/jack/jack.cordis.yml"],
});
const seen = {};
const t0 = Date.now();
try {
  const r = await h.run("Write three short sentences about Hyderabad biryani.", {
    onNotification: (n) => {
      const key = n.method + ":" + (n.params?.event?.type || n.params?.status || "");
      seen[key] = (seen[key] || 0) + 1;
      if (seen[key] <= 2) console.log("N", Date.now() - t0, "ms", key, JSON.stringify(n.params).slice(0, 400));
    },
  });
  console.log("FINAL", Date.now() - t0, "ms", JSON.stringify(r.finalResponse), r.finishReason);
} catch (e) {
  console.log("ERR", e.constructor?.name, String(e.message || e).slice(0, 2000));
}
console.log("COUNTS", JSON.stringify(seen));
await h.close();
