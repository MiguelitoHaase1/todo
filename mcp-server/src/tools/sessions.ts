/**
 * sessions_status — what every Claude session on Michael's mini is doing.
 *
 * Built for the iPhone sessions widget: one row, written every minute by
 * Products/sessions-app/agent on the mini. Read-only, and it never carries
 * text from a session: a name, a state, a time and a Discord link.
 *
 * sessions_restart_all — the widget's one button. It leaves a row in
 * `session_commands`; the mini picks it up within 30 seconds and runs one fixed
 * script. It takes no input, so there is nothing a caller could slip in.
 *
 * sessions_clear — the small Clear beside each session. The same road, with one
 * name in the row. The name has to be one the mini reported; the mini looks it up
 * once more in its own lists, and /clear is the only thing it ever types.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sbInsert, sbSelect } from "../_shared/supabase.js";
import { toolResult } from "../util/result.js";

interface StatusRow {
  updated_at: string;
  data: {
    logged_in: boolean;
    router_up: boolean;
    sessions: { name: string; url: string; state: string; since: number; until?: number; context?: number; agents: number }[];
  };
}

interface CommandRow {
  asked_at: string;
  started_at: string | null;
  finished_at: string | null;
  result: { restarted?: string[]; closed?: string[]; busy?: string[]; failed?: string[]; router?: string; stopped?: string; error?: string } | null;
}

interface ClearRow {
  session: string;
  asked_at: string;
  started_at: string | null;
  finished_at: string | null;
  result: { outcome?: string; why?: string } | null;
}

const RESTART_EVERY_MS = 10 * 60_000;
const CLEARS_SHOWN_MS = 2 * 3600_000;
/** After this the mini drops an order it never got to, so it's no longer under way (CLEAR_TOO_OLD in restart.py). */
const CLEAR_DROPPED_MS = 10 * 60_000;
const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/** The latest restart in the few facts the widget shows, or null if there never was one. */
async function lastRestart() {
  const [row] = await sbSelect<CommandRow>("session_commands", "action=eq.restart_idle&limit=1", "asked_at.desc", "asked_at,started_at,finished_at,result");
  if (!row) return null;
  const r = row.result ?? {};
  const state = !row.finished_at ? (row.started_at ? "running" : "asked") : r.error || r.stopped ? "not_done" : "done";
  return {
    state,
    at: secs(row.finished_at ?? row.asked_at),
    restarted: (r.restarted?.length ?? 0) + (r.closed?.length ?? 0),
    busy: r.busy?.length ?? 0,
    failed: r.failed?.length ?? 0,
    router: r.router ?? null,
    why: r.stopped ?? r.error ?? null,
    started_at: row.started_at,
  };
}

/** The last clear of each session in the past two hours. Without the `session` column (migration 20261229140000) there are none. */
async function lastClears() {
  const since = new Date(Date.now() - CLEARS_SHOWN_MS).toISOString();
  const rows = await sbSelect<ClearRow>(
    "session_commands", `action=eq.clear&asked_at=gte.${since}&limit=100`, "asked_at.desc", "session,asked_at,started_at,finished_at,result",
  ).catch(() => []);
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.session) && seen.add(r.session)).map((r) => ({
    name: r.session,
    state: r.finished_at ? r.result?.outcome ?? "not_done" : r.started_at ? "running" : "asked",
    at: secs(r.finished_at ?? r.asked_at),
    ...(r.result?.why ? { why: r.result.why } : {}),
  }));
}

export function registerSessionsTool(server: McpServer): void {
  server.registerTool(
    "sessions_status",
    {
      title: "Claude sessions on the mini",
      description:
        `What Michael's Claude sessions are doing right now, one for each Discord channel, the ones that need him first.\n\n` +
        `States: stuck (waits for an OK on the mini), limit (Claude's usage ran out; \`until\` says when it is back), ` +
        `asks (its last message asks him something), working, idle, off (starts by itself when he writes in the channel).\n\n` +
        `The mini reports every minute. An \`updated_at\` older than 5 minutes means the mini is not reporting.\n\n` +
        `Returns: { updated_at, logged_in, router_up, sessions: [{ name, url, state, since, until?, context?, agents }], restart, clears }. \`context\` is how full the context window is, in percent. ` +
        `\`agents\` is how many sub-agents the session runs right now, 0 when none. It doesn't change \`state\`: a session that waits for its sub-agents says idle with \`agents\` above 0. ` +
        `\`restart\` is the last "restart all": { state: asked | running | done | not_done, at, restarted, busy, failed, router, why }, or null. ` +
        `\`clears\` has the last clear of each session in the past 2 hours: { name, state: asked | running | cleared | busy | off | not_done, at, why? }. Times are Unix seconds.`,
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const [[row], last, clears] = await Promise.all([
        sbSelect<StatusRow>("session_status", "id=eq.mini", undefined, "updated_at,data"), lastRestart(), lastClears(),
      ]);
      if (!row) throw new Error("The mini has not reported yet");
      const { started_at: _, ...restart } = last ?? { started_at: null };
      return toolResult({ updated_at: row.updated_at, ...row.data, restart: last ? restart : null, clears });
    },
  );

  server.registerTool(
    "sessions_restart_all",
    {
      title: "Restart all Claude sessions",
      description:
        `Restarts every Claude session on Michael's mini that isn't working, the Discord router last. Only when Michael himself asks for it.\n\n` +
        `A session that is busy stays as it is. The others lose what they had in their context window, like after /clear. ` +
        `Runs at most once every 10 minutes. The mini starts within 30 seconds and posts the result in #pa.\n\n` +
        `Returns: { accepted, why? }. See how it went in \`restart\` of sessions_status.`,
      inputSchema: {},
      // Not marked destructive, on purpose: for that mark the iPhone asks by itself, and slowly. The widget has its own
      // Confirm, which shows at once (Michael, 2026-12-20). Busy sessions are never touched, and it runs once in 10 minutes.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async () => {
      const last = await lastRestart();
      if (last && (last.state === "asked" || last.state === "running")) {
        return toolResult({ accepted: false, why: "A restart is already under way" });
      }
      if (last?.started_at && Date.now() - Date.parse(last.started_at) < RESTART_EVERY_MS) {
        return toolResult({ accepted: false, why: "The last restart was less than 10 minutes ago" });
      }
      await sbInsert("session_commands", { action: "restart_idle" });
      return toolResult({ accepted: true });
    },
  );

  server.registerTool(
    "sessions_clear",
    {
      title: "Clear one Claude session",
      description:
        `Types /clear into one Claude session on Michael's mini, so it starts with an empty context window. Only when Michael himself asks for it.\n\n` +
        `The mini looks for orders every 5 minutes. It leaves the session alone when that is working, runs sub-agents or a background job, has a question open or unsent text in its prompt, ` +
        `or was used after this call. The old conversation stays in /resume. The router (\`discord\`) can't be cleared.\n\n` +
        `Returns: { accepted, why? }. See how it went in \`clears\` of sessions_status.`,
      inputSchema: { name: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).describe("The session's `name` in sessions_status.") },
      // Not marked destructive, for the same reason as sessions_restart_all: the widget asks by itself, at once.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ name }) => {
      const [[row], open] = await Promise.all([
        sbSelect<StatusRow>("session_status", "id=eq.mini", undefined, "updated_at,data"),
        sbSelect<ClearRow>("session_commands", `action=eq.clear&session=eq.${name}&finished_at=is.null&limit=1`, "asked_at.desc", "asked_at"),
      ]);
      const session = row?.data.sessions.find((s) => s.name === name);
      if (!session || name === "discord") return toolResult({ accepted: false, why: "There is no such session" });
      if (session.state === "off") return toolResult({ accepted: false, why: "That session is off, so it starts fresh anyway" });
      if (open[0]) {
        const old = Date.now() - Date.parse(open[0].asked_at) > CLEAR_DROPPED_MS;
        return toolResult({ accepted: false, why: old ? "The mini isn't picking up orders" : "A clear is already under way" });
      }
      await sbInsert("session_commands", { action: "clear", session: name });
      return toolResult({ accepted: true });
    },
  );
}
