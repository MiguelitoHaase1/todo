/**
 * day_view: one day as the iPhone day widget shows it (card 17d9b101). Read-only, one call.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { sbSelect } from "../_shared/supabase.js";
import { dayForWidget } from "../_shared/day-widget.js";
import type { BrewBrief, BrewEvent } from "../_shared/brew.js";
import { IsoDateSchema } from "../schemas.js";
import { toolResult } from "../util/result.js";

export function registerDayTool(server: McpServer): void {
  server.registerTool(
    "day_view",
    {
      title: "The day at a glance",
      description:
        `One day from Michael's plan: a headline, one small line on what fills the time around the meetings, and the ` +
        `timed events from his calendar. No to-dos: td_top has those.\n\n` +
        `The plan is made at 06:30. The events follow his calendar, every half hour in the day.\n\n` +
        `Args:\n  - date (optional YYYY-MM-DD): default today in Copenhagen.\n\n` +
        `Returns: { date, headline, line, events: [{ title, short, start, end, place, link, routine }] }. Times are ISO moments. ` +
        `\`link\` is a video call on Google Meet, zoom.us or Teams, else null. \`routine\` is his own habit. ` +
        `\`headline\` is null when the day has no plan yet.`,
      inputSchema: { date: IsoDateSchema.optional().describe("The day, YYYY-MM-DD, in Michael's time zone.") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const date = args.date ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" });
      const [row] = await sbSelect<{ brief: BrewBrief | null; events: BrewEvent[] | null }>("brew_days", `date=eq.${date}`, undefined, "brief,events");
      return toolResult(dayForWidget(row ?? null, date));
    },
  );
}
