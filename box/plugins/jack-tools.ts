// Jack's tools inside DeepSeek Harness. Each tool is a thin shim: it forwards the call to the Jack box server
// (localhost), which owns app connections (Composio), approvals, live cards, tasks and memory.
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'jack-tools'
export const inject = ['tools', 'schedule']

const BOX = process.env.JACK_BOX_INTERNAL || 'http://127.0.0.1:8787'

async function box(tool: string, args: unknown, exec: any): Promise<string> {
  const session = exec?.agent?.session?.id ?? null
  try {
    const r = await fetch(BOX + '/internal/tool', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool, args, session }),
      signal: exec?.signal,
    })
    const t = await r.text()
    return r.ok ? t : `Tool failed: ${t.slice(0, 400)}`
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e
    return `Tool failed: ${String(e?.message || e)}`
  }
}

const text = { schema: { type: 'string' as const }, render: (_a: unknown, v: string) => [{ type: 'text' as const, text: v }] }

type P = Record<string, any>
const TOOLS: { name: string; description: string; parameters: P }[] = [
  {
    name: 'search_web',
    description: 'Search the live web. Use for anything current or local: prices, places, phone numbers, timings, news, weather, reviews. Returns ranked results with excerpts and URLs.',
    parameters: {
      queries: { type: 'array', required: true, items: { type: 'string' }, description: '2 or 3 short keyword queries (3-6 words each), different angles on the same need' },
      objective: { type: 'string', required: true, description: 'One sentence: what you are trying to find out' },
    },
  },
  {
    name: 'find_images',
    description: 'Find real photos of something (a place, dish, product, landmark) and show them on screen as a gallery. A decision model checks every photo is a clear, real photo of the subject before it is shown. Use whenever they ask to see photos or pictures, or a page clearly needs them. The gallery appears by itself; do not list the photos in your page.',
    parameters: {
      query: { type: 'string', required: true, description: 'Image search query, e.g. "Gandikota fort canyon"' },
      subject: { type: 'string', required: true, description: 'What every photo must show, e.g. "Gandikota Fort in Kadapa"' },
      count: { type: 'integer', description: 'How many photos to show, 2 to 8 (default 6)' },
    },
  },
  {
    name: 'read_email',
    description: "Search the person's Gmail. Returns sender, subject, date and a snippet for each match. If Gmail is not connected you get a note; then call connect_app.",
    parameters: {
      query: { type: 'string', required: true, description: "Gmail search, e.g. 'is:unread newer_than:2d', 'from:amazon refund', 'subject:invoice'" },
      max: { type: 'integer', description: 'How many messages, 1-15 (default 8)' },
    },
  },
  {
    name: 'read_calendar',
    description: "Read the person's Google Calendar events in a time window. If Calendar is not connected you get a note; then call connect_app.",
    parameters: {
      from: { type: 'string', required: true, description: 'Start, ISO 8601 with +05:30 offset, e.g. 2026-11-26T00:00:00+05:30' },
      to: { type: 'string', required: true, description: 'End, ISO 8601 with +05:30 offset' },
      query: { type: 'string', description: 'Optional words to match' },
    },
  },
  {
    name: 'draft_email',
    description: 'Prepare an email for the person to approve. It is NOT sent: a draft card appears on their screen with a Send button. Use whenever they ask you to email, reply, follow up or complain by email.',
    parameters: {
      to: { type: 'string', required: true, description: 'Recipient email address (ask or look it up first; never invent one)' },
      subject: { type: 'string', required: true, description: 'Subject line' },
      body: { type: 'string', required: true, description: 'Plain-text body, warm and clear, signed with the person\'s name' },
    },
  },
  {
    name: 'draft_event',
    description: 'Prepare a calendar event for the person to approve. A card appears with an Add button; nothing is created until they tap it.',
    parameters: {
      title: { type: 'string', required: true, description: 'Event title' },
      start: { type: 'string', required: true, description: 'Start time, ISO 8601 with +05:30, e.g. 2026-11-27T19:30:00+05:30' },
      minutes: { type: 'integer', description: 'Duration in minutes (default 60)' },
      location: { type: 'string', description: 'Place, if any' },
      guests: { type: 'array', items: { type: 'string' }, description: 'Guest email addresses, if any' },
    },
  },
  {
    name: 'start_task',
    description: 'Start an always-on task that keeps running on a schedule even after this chat: follow-ups, price watches, reminders, daily briefs. A live task card appears. In every scheduled run you will receive the goal and must call task_update.',
    parameters: {
      title: { type: 'string', required: true, description: 'Short card title, e.g. "Amazon refund ₹2,340"' },
      goal: { type: 'string', required: true, description: 'Full instruction for each run: what to check, how, and when the task is done' },
      every_minutes: { type: 'integer', description: 'Repeat every N minutes (use for short demos or watches; min 2)' },
      daily_at: { type: 'string', description: 'Repeat every day at this India time, HH:MM 24h, e.g. "09:00"' },
      emoji: { type: 'string', description: 'One emoji for the card' },
      search_query: { type: 'string', description: 'For watches answerable from the web: the exact web search to repeat each run, e.g. "iPhone 17 128GB price Amazon India". With condition set, a fast decision model checks each run and wakes you only when it matters.' },
      condition: { type: 'string', description: 'The yes/no question each run answers from that search, e.g. "Is the iPhone 17 price on Amazon India below ₹70,000?"' },
    },
  },
  {
    name: 'task_update',
    description: 'Report progress on an always-on task. Call this in every scheduled run of a task. The line appears on the task card.',
    parameters: {
      task_id: { type: 'string', required: true, description: 'Task id from the task instruction, like T-ab12cd' },
      text: { type: 'string', required: true, description: 'One short line of what happened, with real numbers' },
      status: { type: 'string', enum: ['active', 'done'], description: 'done when the goal is reached' },
      notify: { type: 'boolean', description: 'true if the person should be pinged now (important change)' },
    },
  },
  {
    name: 'remember',
    description: 'Save a lasting fact about the person: family, addresses they give, preferences, doctors, usual orders. Not for one-off details.',
    parameters: {
      fact: { type: 'string', required: true, description: 'The fact in one sentence' },
    },
  },
  {
    name: 'connect_app',
    description: 'Ask the person to connect an app (Gmail, Google Calendar, Slack, Notion, GitHub, Spotify, any of 500+). Shows a Connect card on their screen. Use when a tool says the app is not connected, or when they ask to connect something.',
    parameters: {
      app: { type: 'string', required: true, description: 'App slug, lowercase: gmail, googlecalendar, slack, notion, github, spotify, googledrive, googlesheets, linkedin, twitter, outlook…' },
      why: { type: 'string', description: 'One short line on what you will do once connected' },
    },
  },
  {
    name: 'app_action',
    description: 'Use any other connected app (Slack, Notion, Drive, Sheets, GitHub, Spotify…). First describe the job; the box finds the right tool and runs it. Reading runs right away; anything that sends, posts, creates, edits or deletes becomes an approval card the person must tap.',
    parameters: {
      app: { type: 'string', required: true, description: 'App slug, e.g. slack, notion, googlesheets' },
      task: { type: 'string', required: true, description: 'What to do in plain English, with every detail needed (names, channel, text, ids)' },
    },
  },
  {
    name: 'app_run',
    description: 'Run one app tool found by app_action, with arguments matching its schema exactly. Reads return data; writes (send, create, post, edit, delete, play) become an approval card instead of running.',
    parameters: {
      tool: { type: 'string', required: true, description: 'Tool slug from app_action, e.g. SLACK_SEND_MESSAGE' },
      arguments: { type: 'object', required: true, additionalProperties: true, description: 'Arguments matching the schema' },
      label: { type: 'string', description: 'For writes: a short human label for the approval card, e.g. "Post in #general"' },
    },
  },
  {
    name: 'notify',
    description: 'Send the person a short ping on their phone (Telegram, if linked) and on their Jack screen. For task results and reminders, not for normal replies.',
    parameters: {
      text: { type: 'string', required: true, description: 'The message, one or two casual lines' },
    },
  },
]

export function apply(ctx: Context) {
  for (const t of TOOLS) {
    ctx.tools.register(defineTool({
      name: t.name,
      description: t.description,
      parameters: t.parameters as any,
      output: text as any,
      async execute(args: any, exec: any) {
        if (t.name === 'start_task') {
          // the box registers the card and returns the schedule spec; the harness scheduler owns the wake-ups
          const raw = await box(t.name, args, exec)
          let spec: any
          try { spec = JSON.parse(raw) } catch { return raw }
          if (!spec?.schedule) return raw
          try {
            await (ctx as any).schedule.create(spec.schedule)
          } catch (e: any) {
            await box('task_confirm', { task_id: spec.task_id, ok: false }, exec)
            return `The scheduler refused this task: ${String(e?.message || e)}. Tell them plainly.`
          }
          await box('task_confirm', { task_id: spec.task_id, ok: true }, exec)
          return spec.message
        }
        return box(t.name, args, exec)
      },
    }))
  }
}
