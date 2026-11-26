// Forwards the harness's live assistant text (token chunks) to the Jack box server, so the app can draw and speak while the model writes.
import type { Context } from '@deepseek-ai/cordis'
import { appendFileSync } from 'node:fs'

export const name = 'jack-stream'

const BOX = process.env.JACK_BOX_INTERNAL || 'http://127.0.0.1:8787'
const DEBUG = process.env.JACK_STREAM_DEBUG

let queue: unknown[] = []
let flushing = false
async function flush() {
  if (flushing || queue.length === 0) return
  flushing = true
  const batch = queue
  queue = []
  try {
    await fetch(BOX + '/internal/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch) })
  } catch { /* box server not up yet: drop, the final message still arrives */ }
  flushing = false
  if (queue.length) void flush()
}

export function apply(ctx: Context) {
  if (DEBUG) appendFileSync(DEBUG, JSON.stringify({ loaded: true }) + '\n')
  ctx.on('agent/assistant-stream', ({ agent, frame }: any) => {
    const item = { session: agent?.session?.id, frame }
    if (DEBUG) appendFileSync(DEBUG, JSON.stringify(item) + '\n')
    queue.push(item)
    void flush()
  }, { global: true })
}
