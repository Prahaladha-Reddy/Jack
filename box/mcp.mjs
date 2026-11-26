// Tiny client for Composio's MCP endpoint (stateless streamable HTTP, JSON-RPC over SSE replies).
let seq = 0;
export function composio(key) {
  async function rpc(method, params) {
    const r = await fetch("https://connect.composio.dev/mcp", {
      method: "POST",
      headers: { "x-consumer-api-key": key, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }),
    });
    const text = await r.text();
    const m = [...text.matchAll(/^data: (.*)$/gm)].map((x) => x[1]);
    const d = JSON.parse(m.length ? m[m.length - 1] : text);
    if (d.error) throw new Error(d.error.message || JSON.stringify(d.error));
    return d.result;
  }
  async function tool(name, args) {
    const res = await rpc("tools/call", { name, arguments: args });
    const txt = (res.content || []).map((c) => c.text || "").join("\n");
    try { return JSON.parse(txt); } catch { return txt; }
  }
  return { rpc, tool };
}
