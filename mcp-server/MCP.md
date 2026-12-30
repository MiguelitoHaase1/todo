# Todo MCP — reference

Michael's personal todo list, served as a remote MCP server. Any MCP client can use it:
claude.ai, Claude Code, or a Lovable connector. The data lives in Supabase, the same tables the
`td` CLI reads.

## Connect

| | |
|---|---|
| **MCP URL** | `https://todolist-mcp-server.vercel.app/api/mcp` |
| **Transport** | Streamable HTTP, `POST` only, stateless (no session id) |
| **Auth** | A fixed API key as `Authorization: Bearer <key>`, or OAuth 2.1 with PKCE and dynamic client registration |
| **Scope** | `mcp` |

The bare `/mcp` path returns 404. Use `/api/mcp`.

### The fixed API key

The simplest way in. Send `Authorization: Bearer <key>` on every request. The key is the
`MCP_API_KEY` env var on Vercel (production). The local copy is in `~/.config/todolist-mcp/api-key`,
mode 600, never in git. A key shorter than 32 characters is ignored. Use it for clients with no
OAuth flow: a Lovable "Bearer token" connector, or an app backend.

To rotate it, write a new key to that file, run `vercel env rm MCP_API_KEY production`, then
`vercel env add MCP_API_KEY production < ~/.config/todolist-mcp/api-key`, and redeploy. Every
client using the old key stops working at once.

### The lock

Since 2026-12-14 the task tables open only for two kinds of visitor. The database decides, in
`public.board_access()`:

- **`owner`**: Michael, signed in on the board with Google. Only his address counts, and only when
  Google vouched for it. The address is in `private.board_owner`.
- **`agent`**: a request with the header `x-board-key`. Only the hash is stored, in
  `private.board_keys`. A wrong key gives an error, not an empty list.

Anyone else gets `none` and sees no rows. Until Michael has signed in for the first time it says
`open`, and everything works as before.

**A client of this connector needs none of this.** The connector carries the board key itself, as
`TODO_BOARD_KEY` on Vercel. On Michael's machine the key is in `~/.config/todolist/board-header`,
mode 600, as a ready header line. `td` reads it. A script passes it with
`curl -H "@$HOME/.config/todolist/board-header"`.

To rotate it: write a new line to that file, update the hash in `private.board_keys`, then replace
`TODO_BOARD_KEY` on Vercel and redeploy.

### How OAuth sign-in works

1. The client calls `/api/mcp` without a token and gets `401` with a `WWW-Authenticate` header.
   That header points at `/.well-known/oauth-protected-resource`.
2. The client reads `/.well-known/oauth-authorization-server` and registers itself at
   `/api/register`. Any valid redirect URI is accepted.
3. A consent page opens at `/api/authorize`. It asks for one passphrase:
   `OAUTH_CONSENT_PASSWORD`. Only Michael has it. This is a single-user server.
4. The client swaps the code at `/api/token`. It gets a 1-hour access token (JWT) and a 30-day
   refresh token.

When the refresh token runs out, the client has to sign in again.

## The data

A task looks like this:

```json
{
  "id": "uuid",
  "title": "string",
  "description": "string | null",
  "priority": 0,
  "status": "open | done | dropped",
  "due_date": "YYYY-MM-DD | null",
  "deferral_count": 0,
  "created_at": "timestamp",
  "updated_at": "timestamp"
}
```

**Priority** runs 0 to 4. 0 is critical, 1 matters this week, 2 is normal, 3 is low (the default),
4 is backlog. Lower number means more urgent.

**Task ids.** Every tool that takes an `id` accepts the full UUID or a short prefix of at least 4
characters, as long as the prefix matches one task.

**Nothing is ever deleted.** Dropping a task sets its status to `dropped`.

**Every change is logged.** Each write adds a row to `task_events` with `source: "mcp"`. That keeps
changes made through MCP apart from changes made in the CLI.

## Tools

17 tool names. 6 read, 11 write. `td_update` and `td_edit` are the same tool under two names.

### Read

#### `td_list`
List tasks. Open tasks by default, sorted by priority, then due date.

| Arg | Type | Default | Notes |
|---|---|---|---|
| `status` | `open` · `done` · `dropped` · `all` | `open` | |
| `today` | boolean | false | Only tasks due today. Overrides `due_date`. |
| `due_date` | `YYYY-MM-DD` | | Only tasks due on this exact date. |
| `limit` | 1–200 | 50 | |

Returns `{ count, tasks }`.

#### `td_show`
One task with its labels and links.

| Arg | Type | Notes |
|---|---|---|
| `id` | string | Required. |

Returns the task plus `labels: string[]` and `links: { id, title, linkType, direction }[]`.
`sketch` is null, or says that he drew on the card: read it with `td_sketch` before you start.

#### `td_sketch`
The drawing on a card: the picture, and `text` with each item's id, words, what it is inside of and what arrows
connect. Handwriting is only readable in the picture. A drawing can have tabs: `tab` picks one. If a suggestion of
yours is open, the text says so. When his browser's picture is missing or older than the drawing, the server draws one.

#### `td_sketch_propose`
To continue, finish or improve his drawing: put the suggestion in it, not in a separate document. It lies on top in
violet until he accepts or rejects it, whole or part by part. `say` is one line for him, `shapes` a list of simple
shapes: `box`, `diamond`, `circle`, `text`, `arrow` (`["from","to"]`), `line`, `pen`, and `change` or `remove` with the
id of one of his items. Place them with `below`, `right_of`, `above`, `left_of` or `inside` a name or id. `tab` for an
existing tab, `new_tab` to suggest one. First `try_only: true`: nothing is saved and you get the picture. A new
suggestion on the same tab takes the place of the open one; what he already accepted stays.

#### `td_sketch_proposal`
What he did with it: each part accepted, rejected or open, and what he wants different in his own words.
On the CLI: `td sketch propose <id> shapes.json --try`, `td sketch proposal <id>`; `td sketch help` lists every shape.

#### `td_sketch_note`
Pins a violet, signed note on it: `say`, `kind` (`note` or `question`), and `near` an item or `x`,`y`. With `change` it
moves or rewords an agent's note. The database (`sketch_save`) refuses any change to what Michael drew, wrote in or
removed. On the CLI: `td sketch <id>`, `td sketch add`, `td sketch change`.

#### `td_triage_list`
Open tasks that need a decision: overdue, due tomorrow, or stale. Stale means P3 or P4, no due
date, and no recent update. Items are numbered from 1. No arguments.

Returns `{ count, items: [{ index, task, reason }] }`. `reason` is `overdue`, `due tomorrow` or
`stale, no date`.

#### `td_morning_context`
Everything needed to plan a day: tasks due that day, overdue tasks, tasks deferred 2 or more times,
and groups of linked tasks at the same priority. It returns data only. The client does the planning.

| Arg | Type | Default |
|---|---|---|
| `date` | `YYYY-MM-DD` | today |

Returns `{ date, today_tasks, overdue_tasks, escalations, batches }`.

#### `td_plan_tomorrow_context`
Everything needed to plan tomorrow: a recap of today (done, deferred, dropped, still open),
tomorrow's tasks, the top of the backlog, escalations and batches. Data only.

| Arg | Type | Default |
|---|---|---|
| `date` | `YYYY-MM-DD` | today + 1 |
| `backlog_limit` | 1–100 | 20 |

Returns `{ today, tomorrow, today_recap, tomorrow_tasks, backlog, escalations, batches }`.

#### `sessions_status`

What every Claude session on the mini is doing, for the iPhone sessions widget. No arguments. The mini reports every
minute. `agents` is how many sub-agents a session runs right now, always there, 0 when none. `state` ignores them, so a
session that waits for its sub-agents says idle with `agents` above 0. `restart` is the last "restart all" and how it went.
`clears` is the last clear of each session in the past two hours and how it went.

### Write

#### `td_add`
Create a task.

| Arg | Type | Default | Notes |
|---|---|---|---|
| `title` | string, 1–500 chars | | Required. |
| `description` | string, up to 20,000 chars | | Markdown is fine. |
| `priority` | 0–4 | 3 | |
| `due_date` | `YYYY-MM-DD` | | |

Returns the new task.

#### `td_done`
Mark a task done. Calling it twice is safe: a task that is already done comes back unchanged.

| Arg | Type |
|---|---|
| `id` | string |

#### `td_drop`
Drop a task. The task stays in the database with status `dropped`. Calling it twice is safe.

| Arg | Type |
|---|---|
| `id` | string |

#### `td_update` (also `td_edit`)
Change a task in place. Only the fields you pass change.

| Arg | Type | Notes |
|---|---|---|
| `id` | string | Required. |
| `title` | string, 1–500 chars | |
| `description` | string | An empty string clears it. |
| `priority` | 0–4 | |
| `due_date` | `YYYY-MM-DD` or `""` | An empty string clears it. |
| `notes` | string, up to 2,000 chars | Added to the end of the description as `Note YYYY-MM-DD: …`. Keeps what is there. |

One event row is written per field that actually changed. Returns the updated task.

#### `td_link`
Link two tasks.

| Arg | Type | Default | Notes |
|---|---|---|---|
| `source_id` | string | | Required. |
| `target_id` | string | | Required. |
| `link_type` | `related` · `parent` | `related` | `related` works both ways. `parent` makes the source the parent of the target. |

Fails if the two tasks are already linked. Returns `{ source_id, target_id, link_type, created_at }`.

#### `td_unlink`
Remove every link between two tasks.

| Arg | Type |
|---|---|
| `source_id` | string |
| `target_id` | string |

#### `td_triage_execute`
Apply a triage reply to the triage list.

| Arg | Type | Example |
|---|---|---|
| `reply` | string | `"drop 1 3, defer 2, keep 4"`, `"drop all"`, `"keep all"` |

- **drop** sets the task to `dropped`.
- **defer** moves the due date one week out and adds 1 to `deferral_count`.
- **keep** changes nothing.

**Call `td_triage_list` right before this one.** The tool rebuilds the list itself and matches your
numbers against that fresh list. Numbers from an older list can hit the wrong task.

Returns `{ summary, actions, items_count }`.

#### `day_recap_save`
The end of his evening talk: how the day was, and his goals for tomorrow, onto the Recap tab. `recap` (up to 4,000
characters), and optional `tomorrow` (up to 1,000), `date` (today or yesterday) and `replace`. When something is
written already it changes nothing and returns `already_there`; put the two together and call again with `replace: true`.

#### `sessions_restart_all`

The widget's Restart all button. No arguments. It restarts every Claude session on the mini that isn't working, the
Discord router last, at most once every 10 minutes. It only leaves a row in `session_commands`;
`Products/sessions-app/agent/restart.py` on the mini does the work. Only when Michael asks for it himself.

#### `sessions_clear`

The widget's Clear button beside a session. One argument, `name`, as `sessions_status` gives it. It leaves a row in
`session_commands`; the mini looks every 5 minutes, checks the name against its own lists and types `/clear`. A session
that is busy, has a question open or unsent text, or was used after the call stays as it is. Never the router.

### Acting on your own

The board has an inbox behind the bell. It shows what agents did, with Undo, and what they suggest,
with Accept and Reject. These four tools fill it.

#### `td_inbox`
The latest agent actions, and `feedback`: `noes` (what he undid or rejected, with his reason), `record` (how often each kind was kept, called good, undone) and
`ask_first` (kinds of change that are suggestions only right now). Read it before you act.

#### `td_act`
Change a task on your own initiative. It happens at once and lands in the inbox with Undo.

| Arg | Type | Notes |
|---|---|---|
| `id` | string | Leave it out to suggest a new task. |
| `say` | string, up to 200 chars | Required. What he reads: "Moved the Jansen call to Thursday". |
| `why` | string, up to 600 chars | Required. |
| `title`, `description`, `priority`, `due_date`, `status` | | Only the fields you change. |
| `links` | `[{ label, url }]`, up to 6 | |
| `agent` | string | Default `Claude`. |
| `suggest` | boolean | Ask first. |
| `thread` | string, up to 40 chars | The topic on the card, two or three words. Same topic, same name. |
| `from` | string | Only for a new thread: the one it grew out of. It must exist on the card. |
| `needs` | string, up to 300 chars | What only Michael can do next. Yellow on the card until he taps "I did it". |

Returns `outcome` (`done` or `waiting for Michael`), `asked_because`, `row` and `noes`.

Two rules are built in. A new task is always a suggestion. And a kind of change with three noes
among its last five becomes a suggestion, until he has accepted enough of them again.

#### `td_work`
Put your work on a card, with links. `say`, `id`, `links`, `agent`, and `ready: true` when it can be
opened. Until then the card says the agent is working. Also `thread`, `from` and `needs`, as above.

#### `td_offer`
Before you prepare something he didn't ask for: `id`, `job` (research, comparison, draft, check or plan), `say`, `why`.
`go ahead` means do it and end with `td_work`, `ready: true`. `waiting for Michael` means stop: his yes on the board
sends the job to the channel that offered it. A kind of job may start by itself after five yeses, and three noes among
the last five take that away. At most two offers wait at a time. The rules are in `agent_offer` and `agent_jobs`.

#### `td_takeback`
Undo an action or reject a suggestion when he says so. If a newer change to the same field sits on
top, undo that one first. `action_id` from `td_inbox`, and `reason` in
his words. Only he accepts, on the board.

#### `td_lesson`
Save a rule he stated himself ("always", "never"): `lesson` in one sentence, `evidence` in his own words. Every
agent gets it from then on. He can drop it on the Agenda, and a dropped one can't be saved again.

#### What agents are handed: `learned`
`td_show` and the first `td_work` return `learned`: the lessons that stand, and up to eight of his answers from the
last 90 days ("not quite: too long", with his words), this card's first. The database function is `agent_learned`.
His taps are "Used it" (`agent_good`) and "Not quite" (`agent_not_quite`), and only his own sign-in can make them.

### Do it now, from a card

He can type a prompt inside a card. `ask_pa()` stores it in `task_asks`, and only his own sign-in gets past it: the
agents' key can read the rows and mark them posted, nothing more. `my-crm/bin/ask-poller.mjs` on the Mac mini (launchd
`com.haase.crm-ask-poller`, shared with the CRM) posts each row to `#pa` once, and the `pa` session does the work. How it
answers on the card is in `~/AI/pa/bin/dispatch-prompt.template.md`. It signs its work `--agent PA`, because the board
looks for that name to know that the prompt was picked up.

`td show <id> --json` gives the whole card, with `files` (links that work for an hour) and `agent_actions`.
`td act <id> --append "…"` adds to the description and leaves his own text alone.

## Rules for an agent using it

- **Did he tell you to change it?** Use `td_update`, `td_done` or `td_add`. **Was it your idea, or
  a result of your work?** Use `td_act`, so he can see it and undo it.
- Work you do for a task belongs on its card. Use `td_work` with a link, not only a chat message.
- Never use a task change to send, pay, buy or book. Put the draft on the card instead.

- Only add a task when Michael asked for it, or when he said out loud that he would do it. Every
  task needs a due date and a priority.
- Prefer `td_drop` to anything that looks like a delete. Nothing here deletes.
- The two `_context` tools return data. Don't treat their output as a plan.
- A task deferred 3 times or more needs a decision: do it today or drop it. Don't defer it again
  without asking.

## Source

Code: `~/AI/Products/todolist/mcp-server/` (GitHub `MiguelitoHaase1/todo`). Tools are in
`src/tools/`, one file each. Deployed on Vercel with `npx vercel deploy --prod --yes`.

Run `npm run typecheck` in this folder right before a deploy, in the product folder and not in a
worktree. It copies the shared code into `src/_shared/`, which git ignores. Without it the deploy
fails, or goes out with old code (both happened on 2026-12-14).
