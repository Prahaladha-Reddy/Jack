// Saathi's own tools, loaded into DeepSeek Harness as a plugin.
// They talk to the box server on localhost, which owns the phone, the live cards and the person's approvals.
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'saathi-tools'
export const inject = ['tools']

const BOX = process.env.SAATHI_BOX_INTERNAL || 'http://127.0.0.1:8787'

async function call(path: string, body: unknown): Promise<string> {
  const r = await fetch(BOX + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const t = await r.text()
  if (!r.ok) return `failed: ${t.slice(0, 300)}`
  return t
}

export function apply(ctx: Context) {
  ctx.tools.register(defineTool({
    name: 'task_update',
    description: 'Report progress on a long-running task the person asked you to keep doing (a follow-up, a reminder, a watch). Call this in every scheduled run of that task. The update appears on the task card the person sees.',
    parameters: {
      task_id: { type: 'string', required: true, description: 'The task id written in the task prompt, like T-ab12cd' },
      text: { type: 'string', required: true, description: 'One short line: what happened or what you found, with real numbers' },
      status: { type: 'string', enum: ['active', 'done'], description: 'done when the goal is reached' },
      notify: { type: 'boolean', description: 'true only if the person must hear about this right now' },
    },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
    async execute(args) {
      return call('/internal/task', args)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'remember',
    description: 'Save a lasting fact about the person (family, preferences, addresses they gave, doctors, usual orders). Do not save one-off details.',
    parameters: {
      fact: { type: 'string', required: true, description: 'The fact in one sentence' },
    },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
    async execute(args) {
      return call('/internal/remember', args)
    },
  }))
}
