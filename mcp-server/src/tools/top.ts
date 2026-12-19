/**
 * td_top — today's top cards, in the order the board shows them.
 *
 * Built for the iPhone widget (hypothesis 1c35fbb3): a few short rows, one
 * call, read-only, so the widget can load it without a tap.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sbSelect } from "../_shared/supabase.js";
import { todayIso } from "../_shared/format.js";
import { IsoDateSchema } from "../schemas.js";
import { toolResult } from "../util/result.js";
import { topForDay, type BoardTask } from "../util/board-order.js";

const COLUMNS = "id,title,status,priority,due_date,created_at,sort_order,is_next,snoozed_until";

const InputSchema = {
  date: IsoDateSchema.optional().describe("The day, YYYY-MM-DD, in Michael's time zone. Default: today on the server."),
  limit: z.number().int().min(1).max(10).default(3).optional().describe("How many cards. Default 3."),
};

export function registerTopTool(server: McpServer): void {
  server.registerTool(
    "td_top",
    {
      title: "Today's top tasks",
      description:
        `Today's top open tasks, in the order the board's Today column shows them: the next card first, ` +
        `then the order Michael dragged them into, then priority, oldest first. Snoozed cards are skipped. ` +
        `If today has fewer than \`limit\`, overdue cards fill the rest (overdue: true).\n\n` +
        `Args:\n` +
        `  - date (optional YYYY-MM-DD): the day. Pass the device's local date.\n` +
        `  - limit (optional 1-10): default 3.\n\n` +
        `Returns: { date, tasks: [{ id, title, priority, due_date, is_next, overdue }] }.`,
      inputSchema: InputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const date = args.date ?? todayIso();
      const rows = await sbSelect<BoardTask>(
        "tasks",
        `status=eq.open&due_date=lte.${date}&limit=500`,
        "due_date.desc",
        COLUMNS,
      );
      return toolResult({ date, tasks: topForDay(rows, date, new Date(), args.limit ?? 3) });
    },
  );
}
