/**
 * day_view: one day as the iPhone day widget shows it (card 17d9b101). Read-only, one call.
 *
 * day_recap_save: the end of his evening talk with Claude. Michael, 2026-12-30: "use the MCP to actually write it
 * in ... just by saying it". The guide for that talk is TALK in pwa/day.js. The next morning's plan reads both texts.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sbSelect, sbUpsert } from "../_shared/supabase.js";
import { dayForWidget } from "../_shared/day-widget.js";
import type { BrewBrief, BrewEvent } from "../_shared/brew.js";
import { IsoDateSchema } from "../schemas.js";
import { toolResult } from "../util/result.js";

const DAY_MS = 86400_000;
const copenhagen = (at: number) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" });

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
      const date = args.date ?? copenhagen(Date.now());
      const [row] = await sbSelect<{ brief: BrewBrief | null; events: BrewEvent[] | null }>("brew_days", `date=eq.${date}`, undefined, "brief,events");
      return toolResult(dayForWidget(row ?? null, date));
    },
  );
}

export function registerDayRecapTool(server: McpServer): void {
  server.registerTool(
    "day_recap_save",
    {
      title: "Save the recap of the day",
      description:
        `Saves how Michael's day was, in his own words, on the Recap tab of his day page. The plan for the next morning reads it. ` +
        `Use it at the end of his evening talk, when he says "wrap up", "save my day" or "make the recap". Only for what he said himself.\n\n` +
        `Args:\n  - recap: what went well, what he is grateful for and what he learned.\n` +
        `  - tomorrow (optional): his goals for tomorrow. Leave it out if he named none; what is there stays.\n` +
        `  - date (optional YYYY-MM-DD): the day he talks about, today or yesterday. Default today in Copenhagen.\n` +
        `  - replace (optional): see below.\n\n` +
        `Returns: { saved: true, date }. When something is written for that day already: { saved: false, already_there: { recap, tomorrow } }, and nothing changed. ` +
        `Then put his earlier words and the new ones together and call again with replace true. To correct your own text from this talk, use replace true at once.`,
      inputSchema: {
        recap: z.string().trim().min(1).max(4000).describe("How the day was, in Michael's words."),
        tomorrow: z.string().trim().min(1).max(1000).optional().describe("What matters most tomorrow."),
        date: IsoDateSchema.optional().describe("Today or yesterday, YYYY-MM-DD."),
        replace: z.boolean().optional().describe("True: write over what is there."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ recap, tomorrow, date: asked, replace }) => {
      const today = copenhagen(Date.now()), date = asked ?? today;
      if (date !== today && date !== copenhagen(Date.now() - DAY_MS)) throw new Error("The recap is for today or yesterday");
      if (!replace) {
        const [row] = await sbSelect<{ recap_note: string | null; tomorrow_note: string | null }>("brew_days", `date=eq.${date}`, undefined, "recap_note,tomorrow_note");
        if (row?.recap_note || (tomorrow && row?.tomorrow_note)) {
          return toolResult({ saved: false, already_there: { recap: row.recap_note, tomorrow: row.tomorrow_note } });
        }
      }
      await sbUpsert("brew_days", "date", { date, recap_note: recap, ...(tomorrow && { tomorrow_note: tomorrow }) });
      return toolResult({ saved: true, date });
    },
  );
}
