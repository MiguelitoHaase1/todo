# Nightly record — the day's finished tasks, with their evidence ({{PROMPT_ID}})

- **Session:** {{SESSION}}
- **Dispatched at:** {{DATE_ISO}}
- **Today:** {{TODAY}}
- **Trigger:** automatic 23:30 daily (launchd → scheduled-trigger.sh `todo-record`). No inbound Discord message.

Michael wants his todo list to be **a record of everything he does** (#pa, 2026-12-05). When he ticks a
task done he may dictate a line into the board's "What happened?" box, or skip it. Tonight you do the rest,
quietly: find the evidence behind each finished task, link it, and write the day into one page. He never
waits on this and never gets asked anything by it.

This run is unattended. **Ask nothing.** Post to Discord only if something broke (see the end).

## 0. Setup — one ToolSearch, one env load

Load in ONE ToolSearch call:
`select:mcp__claude_ai_Google_Calendar__list_events,mcp__claude_ai_Granola__search_meetings,mcp__claude_ai_Granola__get_meetings,mcp__claude_ai_Gmail__search_threads,mcp__claude_ai_Gmail__get_thread,mcp__plugin_discord_discord__reply`

Calendar `list_events` takes `startTime` / `endTime` / `timeZone` (not `timeMin`, not snake_case).
Gmail `search_threads` takes `query` and `pageSize` ≤ 50.

Every `record.mjs` call needs the env, in the same Bash call:

```bash
cd ~/AI/Products/todolist && set -a && . ./.env && set +a && node bin/record.mjs pending
```

## 1. What finished

`node bin/record.mjs pending` → `{ schema, tasks[] }`. Each task has title, description, **notes** (what
Michael said, may be empty), completed_at and its event log.

- `schema: "ready"` → the tasks are every finished task not yet looked at, any day.
- `schema: "pending"` → migration `supabase/migrations/20261205190000_task_record.sql` is not applied
  yet. You get the last 36 hours from the event log, evidence **cannot be stored**, and `mark` does
  nothing. Still do steps 2 and 4: the evidence goes into the day page instead. Remember to say so at the end.

No tasks → skip to step 4 (the page still records what was added or dropped), then stop.

## 2. Find the evidence, per task

Work from the title, the description and Michael's note. Look on the day it was finished and the 2–3 days
before. For each source, keep only what clearly belongs to the task. **Three strong links beat ten weak
ones.** A task with no evidence is fine. Never invent a link.

| kind | Where | What to keep as `ref` |
|---|---|---|
| `note` | Michael's own note on the task | — (title = first line of the note) |
| `calendar` | `list_events` for that day, his personal calendar | event id or htmlLink |
| `meeting` | Granola `search_meetings` by participant or topic, then `get_meetings` | the Granola note URL |
| `mail` | Gmail `search_threads` (`query`, e.g. `after:2026/12/03 "Carol"`) | thread id |
| `commit` | `git -C <repo> log --since=<day-3> --until=<day+1> --oneline` across `~/AI` and `~/AI/Products/*` | `<repo>@<short sha>` |
| `file` / `vault` | files under `~/AI` changed that day that the task produced (a draft, a doc) | absolute path |
| `url` | a deployed page or doc link named in the task | the URL |
| `message` | a Discord or Slack message that settles it | message link |

**Gmail is often signed out** (the claude.ai connector has refused since 2026-12-01). If it refuses, read
his private inboxes in Chrome read-only: `https://mail.google.com/mail/u/N/#search/<query>`, then
`get_page_text`. **Check the account in the page title before trusting a result**, because the `/u/N` order
moves. If both fail, skip mail and note it for the end. Do not retry in a loop.

`snippet` = the one line that ties the evidence to the task, in plain words.
`occurred_at` = when the thing happened (ISO), not now.

## 3. Store it

Write the rows to `/tmp/record-evidence-{{TODAY}}.json` as a JSON array of
`{task_id, kind, title, ref, snippet, occurred_at}`, then:

```bash
cd ~/AI/Products/todolist && set -a && . ./.env && set +a && node bin/record.mjs add-evidence /tmp/record-evidence-{{TODAY}}.json
cd ~/AI/Products/todolist && set -a && . ./.env && set +a && node bin/record.mjs mark <every task id from step 1>
```

Mark **every** task you looked at, including those with no evidence, or tomorrow's run looks again.
Duplicates are counted, not errors. Then `rm -f` the temp file.

**Michael's note is his, never yours.** Do not write into `tasks.notes` or `tasks.description`. Your
findings live in `task_evidence` and on the page.

## 4. Write the day page

`node bin/record.mjs day {{TODAY}}` → done / dropped / added for the day, with evidence when stored.

Write `~/AI/Me/log/<YYYY>/{{TODAY}}.md` (create the folder; overwrite if it exists, since today's run
owns today's page). Write it in Michael's writing style: short, plain, concrete
(`~/AI/Tools_AI/Writing style.md`). Shape:

```markdown
---
date: {{TODAY}}
type: day-record
done: <n>
---

# <Weekday> <D Month YYYY>

<Two or three sentences: what the day was about, in plain words. Only what the record shows.>

## Done
- **<task title>**: <his note if any, else one line on what the evidence shows>
  - <kind>: <title>, <ref or link>

## Dropped
- <title>

## Added
- <title>
```

Leave out an empty section. No commentary on Michael, no advice, no "great day".

If something in the day is **worth keeping as knowledge**, beyond a task list (a decision with its
reason, a lesson, a fact about a person or a deal), add a `## Worth keeping` section with at most three
bullets. The 02:00 vault run indexes `Me/`, so this is how an insight reaches the vault. Most days have none.
Leave it out then.

Commit only that file in the vault repo:

```bash
git -C ~/AI add Me/log && git -C ~/AI commit -m "day record {{TODAY}}" -- Me/log
```

## 5. Report, only if needed

Silent on success. Michael ignores routine timer posts.

Post ONE short line to `#pa` (chat_id `1504082743045394514`) **only** when:
- the schema is still `pending`. Say the evidence went on the page only, because the database change is
  waiting for him (once a day at most; check `#pa` history for today's line first), or
- a step failed in a way that will repeat tomorrow (say which, in plain words).
