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
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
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

const RESTART_EVERY_MS = 10 * 60_000;
const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/** The latest restart in the few facts the widget shows, or null if there never was one. */
async function lastRestart() {
  const [row] = await sbSelect<CommandRow>("session_commands", "limit=1", "asked_at.desc", "asked_at,started_at,finished_at,result");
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
        `Returns: { updated_at, logged_in, router_up, sessions: [{ name, url, state, since, until?, context?, agents }], restart }. \`context\` is how full the context window is, in percent. ` +
        `\`agents\` is how many sub-agents the session runs right now, 0 when none. It doesn't change \`state\`: a session that waits for its sub-agents says idle with \`agents\` above 0. ` +
        `\`restart\` is the last "restart all": { state: asked | running | done | not_done, at, restarted, busy, failed, router, why }, or null. Times in both are Unix seconds.`,
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const [row] = await sbSelect<StatusRow>("session_status", "id=eq.mini", undefined, "updated_at,data");
      if (!row) throw new Error("The mini has not reported yet");
      const last = await lastRestart();
      const { started_at: _, ...restart } = last ?? { started_at: null };
      return toolResult({ updated_at: row.updated_at, ...row.data, restart: last ? restart : null });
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
}
