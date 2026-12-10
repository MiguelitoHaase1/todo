# Improvement dispatch → todo session — {{PROMPT_ID}}

- **Session:** {{SESSION}}
- **Originating chat_id:** {{CHAT_ID}}
- **Originating message_id:** {{MESSAGE_ID}}
- **Today:** {{TODAY}}
- **Verb / trigger:** {{VERB}}
- **Inbound body:**

> {{MESSAGE_BODY}}

## How to handle this

Your CLAUDE.md (`Products/todolist/CLAUDE.md`) → "Build it — no ship gate" governs this. Short reminder:

- **If `{{VERB}}` is exactly `fanout-ship`**, `#shipments` is draining the queue. Enter ship phase immediately. The inbound body contains `ids=<csv>` — ship those Supabase rows sequentially per the workstream CLAUDE.md at `~/AI/Products/build-system/continuous-improvements/workstreams/experiments/.claude/CLAUDE.md`. Post a consolidated summary when done. ✅ react on `{{MESSAGE_ID}}`.
- **Otherwise**, if it asks for a change: record the hypothesis in Supabase `hypotheses` (`workstream` from `{{CHAT_ID}}` in `~/AI/discord/routes.json`; todolist's channels set `product=todolist`, morningbrew's set `product=morningbrew`, and you cd `../morningbrew` for morningbrew files), then build and ship it in this turn. No waiting for `ship` (Michael, 2026-12-10). Still stop for deletes, sends to third parties, or a real fork. Questions get answered, not built. Reply with what shipped, ✅.

## Discord responsiveness

Follow `~/AI/discord/CLAUDE.md` → "Discord Responsiveness Protocol" on `{{MESSAGE_ID}}` in `{{CHAT_ID}}` (⏳ → heartbeats → final reply → ✅ or ❌).
