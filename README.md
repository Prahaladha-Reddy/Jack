# Jack

An always-on personal agent for India. You ask by voice or text. Jack answers with a generated visual page,
keeps working after you close the app, reads and drafts across your apps, and talks back in Hindi from a voice
model that runs inside your phone's browser.

- **Generated pages, not chat bubbles.** Every answer is a small page (headline, big numbers, tables, charts, place
  cards, steps, follow-ups) streamed block by block while the model is still writing.
- **Always on.** Each person gets their own cloud computer (an E2B sandbox) that keeps tasks running: price watches,
  follow-ups, daily briefs.
- **Decision models first.** Small, fast decision models route every request, triage the inbox, run routine task
  checks and gate everything outgoing. The big model is woken only when it is needed.
- **Your voice stays on your phone.** Hindi speech is generated in the browser by
  [Hima](https://github.com/Prahaladha-Reddy/hima-tts-cpp) (WebAssembly), streamed chunk by chunk.
- **Nothing leaves without your tap.** Emails, calendar events and app actions are drafts you approve.

## How it fits together

```
 Phone browser (Vercel)                     Control plane (Vercel fn)          Your computer (E2B sandbox, one per person)
 ┌─────────────────────────────┐  /api/box  ┌────────────────────────┐ create/ ┌───────────────────────────────────────────┐
 │ generated page, streamed    │──────────▶ │ find box by metadata   │ resume  │ Jack server (Node)                        │
 │ Hima Hindi voice (WASM,     │            │ resume from snapshot   │───────▶ │  ├ DeepSeek Harness (stdio JSON-RPC):     │
 │   streamed), phone voice    │◀────────── │ or create + send keys  │         │  │   sessions, scheduler, terminal        │
 │   for English               │            └────────────────────────┘         │  │   + jack-tools, jack-stream plugins    │
 │ mic → Sarvam speech-to-text │◀─────────────── ask / live (SSE) ──────────── │  ├ page scanner: tokens → blocks + voice  │
 │ History: chats, watches,    │                                               │  ├ decision models: router, triage,       │
 │   decisions, memory         │                                               │  │   task checks, safety gate             │
 └─────────────────────────────┘                                               │  ├ Composio: web search, Gmail, Calendar, │
                                                                               │  │   500+ apps                            │
                        Turso (hosted SQLite) ◀────── every turn, tool call,   │  ├ approvals, tasks, memory, live feed    │
                        one shared database          decision, card, chat ──── │  └ Telegram bridge                        │
                                                                               └───────────────────────────────────────────┘
```

- **Harness:** [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/dsh) runs the agent loop, persisted
  sessions (one per chat, reopened after restarts), the scheduler and a real terminal. Jack adds two plugins:
  `jack-tools` (thin shims to the box server) and `jack-stream` (forwards the live token stream).
- **Model:** Sarvam `sarvam-105b` through a small local relay that switches hidden reasoning off; a free OpenRouter
  model is the fallback.
- **Generated UI:** the model writes JSON Lines (`lede`, `say`, `section`, `stats`, `table`, `chart`, `cards`,
  `tiles`, `list`, `steps`, `callout`, `next`). A streaming scanner emits each block the moment it closes and repairs
  glued or unclosed objects.
- **Languages:** the screen is English by default and the voice is Hindi by default; each switches only when the
  person asks, and the model decides from the conversation.
- **Decision models** ([vLLM Semantic Router](https://vllm-sr.ai)): every decision (question, answer, confidence,
  what happened next) is logged and written into the next turn's context, so the big model knows what was decided.
- **Memory:** per-person facts, chat threads and decisions live on the box and in Turso; a new box restores a
  person from the database.

## Measured (26 Nov 2026)

| | |
|---|---|
| New person's computer ready (from snapshot, keys loaded) | 1.7 s |
| Waking a paused computer | 0.44 s |
| Spoken "on it" after a question | about 0.9 s |
| A web question, page complete (median of 7 test requests) | 4.3 s |
| Hindi voice, first sound for a 6.9 s sentence (laptop, 3 threads) | 0.10 s streamed (0.64 s whole sentence) |
| Price watch run by the decision model alone | big model not woken when nothing changed |

## Run it

You need accounts and keys for E2B, Composio, Sarvam, vLLM Semantic Router and Turso (OpenRouter and a Telegram
bot are optional). Put them in `.env` (never committed):

```
E2B_API_KEY=            COMPOSIO_API_KEY=       SARVAM_API_KEY=        VLLM_SR_API_KEY=
TURSO_URL=              TURSO_TOKEN=            OPENROUTER_API_KEY=    TELEGRAM_BOT_TOKEN=
JACK_SECRET=            # signs per-person tokens (control plane only)
```

```
npm install
node box/template.mjs        # build the jack-box snapshot on E2B (server pre-started inside it)
vercel deploy --prod         # app + /api/box control plane; set the same keys as Vercel env vars
node eval/run.mjs mytag      # 7 real requests against a live box: format, language, blocks, timings
node eval/parser_test.mjs    # the streaming page scanner on real broken model output
```

`db/setup.mjs` creates the Turso database; `db/q.mjs "select ..."` queries it.

## Layout

```
src/            the app (React + motion): pages, History, Settings, voice (hima.ts), mic
public/hima/    Hima browser engine (WASM) and its worker
api/box.mjs     control plane: find, resume or create a person's box, send its keys
box/remote/     the box: server.mjs, JACK.md (persona and page format), harness config
box/plugins/    jack-tools and jack-stream harness plugins
box/*.mjs       snapshot build, deploy, upgrade and inspection scripts
db/             Turso setup and query helpers
eval/           end-to-end tests and benchmarks
```
