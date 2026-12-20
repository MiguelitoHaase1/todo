/**
 * sessions_status — what every Claude session on Michael's mini is doing.
 *
 * Built for the iPhone sessions widget: one row, written every minute by
 * Products/sessions-app/agent on the mini. Read-only, and it never carries
 * text from a session: a name, a state, a time and a Discord link.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { sbSelect } from "../_shared/supabase.js";
import { toolResult } from "../util/result.js";

interface StatusRow {
  updated_at: string;
  data: {
    logged_in: boolean;
    router_up: boolean;
    sessions: { name: string; url: string; state: string; since: number; until?: number }[];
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
        `Returns: { updated_at, logged_in, router_up, sessions: [{ name, url, state, since, until? }] }. Times in sessions are Unix seconds.`,
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const [row] = await sbSelect<StatusRow>("session_status", "id=eq.mini", undefined, "updated_at,data");
      if (!row) throw new Error("The mini has not reported yet");
      return toolResult({ updated_at: row.updated_at, ...row.data });
    },
  );
}
