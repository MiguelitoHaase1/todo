#!/usr/bin/env node
// Plumbing for the nightly "record" run (2026-12-05): the todo list as a record
// of everything Michael does. The judgement (which mail, meeting or commit
// belongs to which task) happens in the Claude session that runs
// bin/record-nightly.template.md. This script only reads and writes Supabase,
// so the session never hand-writes REST calls.
//
//   node bin/record.mjs pending [--since ISO]   tasks finished and not yet looked at
//   node bin/record.mjs add-evidence <file>     insert evidence rows (JSON array)
//   node bin/record.mjs mark <id> [<id>...]     stamp tasks as looked at
//   node bin/record.mjs day <YYYY-MM-DD>        everything that happened that day
//
// Env: SUPABASE_URL, SUPABASE_KEY. Source ~/AI/Products/todolist/.env first.
//
// Works before and after migration 20261205190000_task_record.sql. Before it,
// there is no enriched_at / completed_at / task_evidence, so "pending" falls back
// to the event log (done in the last 36 hours), "mark" is a no-op and evidence
// cannot be stored. Every output carries `schema: "ready" | "pending"`.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The agents' key to the board (2026-12-14), one ready-made header line. Same
// file as src/env.ts. Without it every read comes back empty, so throw instead.
export function boardKey(file = join(homedir(), ".config", "todolist", "board-header")) {
  const match = /^x-board-key:\s*(\S+)\s*$/.exec(readFileSync(file, "utf-8"));
  if (!match) throw new Error(`no x-board-key line in ${file}`);
  return match[1];
}

export function client(url, key, fetchFn = fetch, board = null) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (board) headers["x-board-key"] = board;
  async function call(method, path, body, extra = {}) {
    const res = await fetchFn(`${url}/rest/v1/${path}`, {
      method,
      headers: { ...headers, ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, data: text ? JSON.parse(text) : null };
  }
  return {
    get: (path) => call("GET", path),
    post: (path, body) => call("POST", path, body, { Prefer: "return=minimal" }),
    patch: (path, body) => call("PATCH", path, body, { Prefer: "return=minimal" }),
  };
}

export async function schemaReady(sb) {
  const r = await sb.get("tasks?select=enriched_at,completed_at&limit=1");
  if (r.ok) return true;
  if (r.status === 400) return false; // unknown column
  throw new Error(`schema check failed: HTTP ${r.status} ${JSON.stringify(r.data)}`);
}

const TASK_COLS = "id,title,description,notes,priority,due_date,created_at,updated_at,status";

function inList(ids) {
  return `(${ids.map((id) => `"${id}"`).join(",")})`;
}

async function eventsFor(sb, ids) {
  if (!ids.length) return [];
  const r = await sb.get(`task_events?select=task_id,event_type,previous_value,new_value,source,created_at&task_id=in.${inList(ids)}&order=created_at.asc`);
  if (!r.ok) throw new Error(`events: HTTP ${r.status}`);
  return r.data;
}

export async function pending(sb, { since, now = new Date() } = {}) {
  const ready = await schemaReady(sb);
  let tasks;
  if (ready) {
    const r = await sb.get(`tasks?select=${TASK_COLS},completed_at&status=eq.done&enriched_at=is.null&order=completed_at.asc&limit=200`);
    if (!r.ok) throw new Error(`pending: HTTP ${r.status}`);
    tasks = r.data;
  } else {
    const from = since ?? new Date(now.getTime() - 36 * 3600 * 1000).toISOString();
    const ev = await sb.get(`task_events?select=task_id,created_at&event_type=eq.status_changed&new_value=eq.done&created_at=gte.${encodeURIComponent(from)}&order=created_at.asc`);
    if (!ev.ok) throw new Error(`pending events: HTTP ${ev.status}`);
    const doneAt = new Map(ev.data.map((e) => [e.task_id, e.created_at]));
    const ids = [...doneAt.keys()];
    if (!ids.length) return { schema: "pending", tasks: [] };
    const r = await sb.get(`tasks?select=${TASK_COLS}&status=eq.done&id=in.${inList(ids)}`);
    if (!r.ok) throw new Error(`pending tasks: HTTP ${r.status}`);
    tasks = r.data.map((t) => ({ ...t, completed_at: doneAt.get(t.id) }));
  }
  const events = await eventsFor(sb, tasks.map((t) => t.id));
  for (const t of tasks) t.events = events.filter((e) => e.task_id === t.id).map(({ task_id, ...e }) => e);
  return { schema: ready ? "ready" : "pending", tasks };
}

const KINDS = new Set(["note", "mail", "calendar", "meeting", "commit", "file", "url", "vault", "message"]);

export function validateEvidence(rows) {
  if (!Array.isArray(rows)) throw new Error("evidence file must hold a JSON array");
  return rows.map((r, i) => {
    if (!r.task_id || !r.kind || !r.title) throw new Error(`row ${i}: task_id, kind and title are required`);
    if (!KINDS.has(r.kind)) throw new Error(`row ${i}: kind "${r.kind}" is not one of ${[...KINDS].join(", ")}`);
    return {
      task_id: r.task_id,
      kind: r.kind,
      title: String(r.title).slice(0, 300),
      ref: r.ref ?? null,
      snippet: r.snippet ? String(r.snippet).slice(0, 1000) : null,
      occurred_at: r.occurred_at ?? null,
      found_by: r.found_by ?? "claude-nightly",
    };
  });
}

export async function addEvidence(sb, rows) {
  if (!(await schemaReady(sb))) return { schema: "pending", inserted: 0, duplicates: 0, skipped: rows.length };
  let inserted = 0, duplicates = 0;
  for (const row of validateEvidence(rows)) {
    const r = await sb.post("task_evidence", row);
    if (r.ok) inserted++;
    else if (r.status === 409) duplicates++;
    else throw new Error(`evidence for ${row.task_id}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  }
  return { schema: "ready", inserted, duplicates };
}

export async function mark(sb, ids, now = new Date()) {
  if (!ids.length) return { schema: "unknown", marked: 0 };
  if (!(await schemaReady(sb))) return { schema: "pending", marked: 0 };
  const r = await sb.patch(`tasks?id=in.${inList(ids)}`, { enriched_at: now.toISOString() });
  if (!r.ok) throw new Error(`mark: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  return { schema: "ready", marked: ids.length };
}

// Copenhagen day bounds as UTC ISO strings.
export function dayBounds(date, tz = "Europe/Copenhagen") {
  // Offset of `tz` from UTC at noon that day, read from Intl parts so the
  // machine's own time zone never leaks in.
  const probe = new Date(`${date}T12:00:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(probe).map((x) => [x.type, x.value]));
  const offsetMs = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - probe.getTime();
  const start = new Date(new Date(`${date}T00:00:00Z`).getTime() - offsetMs);
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return { from: start.toISOString(), to: end.toISOString() };
}

export async function day(sb, date) {
  const { from, to } = dayBounds(date);
  const ready = await schemaReady(sb);
  const ev = await sb.get(`task_events?select=task_id,event_type,previous_value,new_value,source,created_at&created_at=gte.${encodeURIComponent(from)}&created_at=lt.${encodeURIComponent(to)}&order=created_at.asc`);
  if (!ev.ok) throw new Error(`day events: HTTP ${ev.status}`);
  const ids = [...new Set(ev.data.map((e) => e.task_id))];
  let tasks = [];
  if (ids.length) {
    const r = await sb.get(`tasks?select=${TASK_COLS}${ready ? ",completed_at" : ""}&id=in.${inList(ids)}`);
    if (!r.ok) throw new Error(`day tasks: HTTP ${r.status}`);
    tasks = r.data;
  }
  let evidence = [];
  if (ready && ids.length) {
    const r = await sb.get(`task_evidence?select=task_id,kind,title,ref,snippet,occurred_at&task_id=in.${inList(ids)}`);
    if (!r.ok) throw new Error(`day evidence: HTTP ${r.status}`);
    evidence = r.data;
  }
  const byStatus = (s) => ev.data.filter((e) => e.event_type === "status_changed" && e.new_value === s).map((e) => e.task_id);
  const pick = (list) => [...new Set(list)].map((id) => tasks.find((t) => t.id === id)).filter(Boolean)
    .map((t) => ({ ...t, evidence: evidence.filter((x) => x.task_id === t.id) }));
  return {
    schema: ready ? "ready" : "pending",
    date,
    done: pick(byStatus("done")).filter((t) => t.status === "done"),
    dropped: pick(byStatus("dropped")).filter((t) => t.status === "dropped"),
    added: pick(ev.data.filter((e) => e.event_type === "created").map((e) => e.task_id)),
    events: ev.data.length,
  };
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const { SUPABASE_URL: url, SUPABASE_KEY: key } = process.env;
  if (!url || !key) throw new Error("Missing SUPABASE_URL or SUPABASE_KEY: source ~/AI/Products/todolist/.env first");
  const sb = client(url, key, fetch, boardKey());
  let out;
  if (cmd === "pending") {
    const i = rest.indexOf("--since");
    out = await pending(sb, { since: i >= 0 ? rest[i + 1] : undefined });
  } else if (cmd === "add-evidence") {
    out = await addEvidence(sb, JSON.parse(readFileSync(rest[0], "utf-8")));
  } else if (cmd === "mark") {
    out = await mark(sb, rest);
  } else if (cmd === "day") {
    out = await day(sb, rest[0] ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" }));
  } else {
    throw new Error("usage: record.mjs pending [--since ISO] | add-evidence <file> | mark <id...> | day [YYYY-MM-DD]");
  }
  console.log(JSON.stringify(out, null, 2));
}

// argv[1] is undefined under `node -e` / `node --input-type`, so guard it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
