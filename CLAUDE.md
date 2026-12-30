# Todolist — Headless Brain

## Mode discipline — build, no ship gate — applies when the `todo` tmux session is active

The `todo` tmux session (cwd here) handles the **improvement cycle** for:
- The **todolist** product (this repo): `#tasks`, `#planning`, todolist `#improve-input/processing/output`.
- The **morningbrew** product (`../morningbrew/`, `morningbrew-source` remote): morningbrew `#improve-kanbanplanning`, `#improve-morningbrew`.

When working morningbrew improvements, `cd ../morningbrew` first. Both repos are in `allowedRepos`. The operational `morningbrew` tmux session (running daily brew generation) is separate — don't confuse them.

**"Kanban", "board", "the cards", "the Trello todo app" in `#improve-kanbanplanning` mean the todolist board: `pwa/` here** (nested repo `MiguelitoHaase1/todolist-pwa`, live at `https://pwa-seven-rosy.vercel.app`). It is the one with day columns, drag between dates, and P pills. It is **not** Morning Brew's `kanbanMode` render, even though the channel routes to `product: morningbrew` and the `feedback_kanban_blueprint` memory talks about "kanban". That memory covers `mb kanban` brew rendering only.

Twice this got the wrong surface. On 2026-10-31 snooze and next (`e63cae98`, `3930fe40`) shipped to the Morning Brew Plan tab first, and Michael replied *"This was misunderstood... I wanted these changes in the trello todo app"*. It was rebuilt in `pwa/` as `251ea24`. On 2026-11-16 the manual-order idea (`93a3635f`) opened with an Explore agent aimed at `renderMorningBrew` before the session found the board. The build itself landed correctly in `pwa/`. If an idea mentions dates, columns, dragging or the P badge, start in `pwa/index.html`. Ask only when it could really be either surface.

You run in `--dangerously-skip-permissions`.

### Build it — no ship gate (Michael, 2026-12-10)

> *"stop this 'ship' gate … before implementing proposed changes in my apps in all places"*

Until 2026-12-10 every inbound started in a read-only capture phase: queue a hypothesis, reply, and
wait for a standalone `ship`. That gate is retired. On 12-10 at 20:13 he had to type `ship` in
`#improve-kanbanplanning` just to get a change built.

**Now: an inbound that asks for a change gets built and shipped in the same turn.**

1. Record it: INSERT the hypothesis into Supabase `hypotheses` with `product=todolist` or
   `product=morningbrew` (resolve from the inbound channel via `~/AI/discord/routes.json`) and
   `workstream` from the route. Keep sparring short. Fill the plan yourself instead of asking.
2. Ship it per `~/AI/Products/build-system/continuous-improvements/workstreams/experiments/.claude/CLAUDE.md`:
   worktree, red → green, merge, mark `shipped`, post a short summary.
3. Follow-ups about the thing just shipped (a screenshot of a bug, "it doesn't work") are fixes,
   not new ideas. Fix them straight away.

**Still stop and ask:** deletes, anything sent to a third party, and a real fork where two readings
lead to different work. Questions and status checks are answered, not built. `fanout-ship` from
`#shipments` (`ids=` CSV) still drains the queue as before.

## Priority convention — the one canonical scale here

Supabase `tasks.priority` uses the **/todo skill convention: `0 = P0 (critical), 1 = P1, 2 = P2, 3 = P3, 4 = P4 (backlog)`**. Sort **ASC** to surface the highest-priority work first. `td_list` MCP, `td` CLI, and the /todo skill all rely on this direction.

**Heads-up for cross-product code:** morningbrew's `DeferredTask` type uses the opposite convention (4 = urgent, from the Todoist API). When morningbrew code reads from Supabase `tasks`, it must use the scale above — not the DeferredTask one. Cross-applying them silently surfaces backlog tasks as top-of-list (happened once; rationale and fix live in `Products/morningbrew/CLAUDE.md` § "Priority convention").

## Git Scope

This project is bound to repo: **`MiguelitoHaase1/todo`**
All git operations from this directory must target this repo. The `~/AI` workspace folder itself is NOT a git repo.

Nested exception: `pwa/` is a separate nested repo bound to `MiguelitoHaase1/todolist-pwa` and is `.gitignore`d here.

This is the source repo for the `td` CLI and the `/todo` skill.

## What lives here

- `src/` — CLI source code (TypeScript)
- `skills/` — Context files (know-michael.md, planning-principles.md) referenced by the `/todo` skill
- `bin/td.mjs` — Global CLI entry point

## What lives elsewhere

All task management logic (iMessage capture, triage, plan tomorrow, morning relay, Supabase credentials, formatting rules) is in the **`/todo` skill** at `~/.claude/skills/todo/SKILL.md`. Edit that file to change behavior.

The one-liner in `~/.claude/CLAUDE.md` Task & Channel Routing routes iMessage tasks to the `/todo` skill globally.

## CLI

Install globally: `npm link` from this directory. Then `td` works everywhere.

Or run directly: `npx tsx src/cli.ts <command>`

Commands: `add`, `list`, `done`, `show`, `triage`, `link`, `unlink`. All support `--json`.

## Ideas clipboard (since 2026-12-30)

Michael's loose thoughts, in `public.ideas`. **They are not to-dos:** read them for inspiration, don't turn one into a
task unless he asks. `td ideas [N] [--since YYYY-MM-DD] [--json]` reads them.
His iPhone shortcut posts to the edge function `save-idea` with a token that can only add (Vault: `ideas_token`, copy in
`~/.config/ideas/token`). Deploy: `npx supabase functions deploy save-idea --remote=xwxsrsybllifbivhgojl --no-verify-jwt --use-api --yes`.
If the CLI waits for the keychain, set `SUPABASE_ACCESS_TOKEN` from `~/.supabase/access-token`.

## Development

```bash
npm test          # Run tests
npm run typecheck # Type check
```

**`npm test` writes to Michael's LIVE task list.** `src/cli.test.ts` calls the real `td` against
the production Supabase. Most cases clean up after themselves. The `add: completes in under 5
seconds` case (`td add "Latency test" -p 4`, line 84) does not, so every run leaves one undated P4
"Latency test" task behind. Eight are sitting in the list now (four from 2026-08-06, four from
2026-09-10). The Sunday groom has put the same eight in front of Michael on 09-13, 09-20, 09-27 and
10-04. Until that test cleans up after itself, don't run `npm test` casually. If you do run it, mark the
"Latency test" rows done afterwards.

## Task Management — Discord Channel Routing

This repo's scope is the `/todo` skill and the `td` CLI. The Discord channels routed here are:

| Channel name | Channel ID | Purpose |
|-------------|-----------|---------|
| `#tasks` | `1488660132429562080` | Quick capture, list, done, today |
| `#planning` | `1488660134702874814` | Triage, plan-tomorrow, morning relay (threaded) |

Both route through the `/todo` skill. iMessage task captures route here too (see `~/.claude/CLAUDE.md` Task & Channel Routing).

Multi-step flows in `#planning` use Discord threads for conversation isolation.

**Other channels** (`#morningbrew`, `#experiments`, `#improve-*`) are routed to other product repos. See the canonical mapping at `~/AI/discord/routes.json` and routing details in `~/AI/discord/CLAUDE.md`. The `#improve-*` workstreams in particular moved to `~/AI/Products/morningbrew/workstreams/` during the per-skill repo migration — they no longer live here.
