/**
 * idea_add and idea_list: Michael's loose ideas, from any Claude chat.
 *
 * Adding goes through the edge function save-idea, the only writer of public.ideas, so the rules for an idea
 * (no empty text, the same words once) live in one place. Its token can add and nothing else.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sbSelect } from "../_shared/supabase.js";
import { toolResult } from "../util/result.js";

interface Idea {
  id: string;
  description: string;
  title: string | null;
  theme: string | null;
  tags: string[];
  maturity: string | null;
  created_at: string;
  source: string;
}

/** Saves one idea, or throws with the endpoint's own words, so a chat never says "saved" when it wasn't. */
export async function saveIdea(text: string, fetcher: typeof fetch = fetch): Promise<void> {
  const base = process.env.SUPABASE_URL?.trim();
  const token = process.env.IDEAS_TOKEN?.trim();
  if (!base || !token) throw new Error("Not saved: SUPABASE_URL or IDEAS_TOKEN is missing on the server");
  const res = await fetcher(`${base}/functions/v1/save-idea`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-idea-token": token },
    body: JSON.stringify({ text, source: "claude" }),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = (await res.text()).trim();
  if (!res.ok || answer !== "Saved") throw new Error(answer.slice(0, 200) || `Not saved: HTTP ${res.status}`);
}

export function registerIdeaListTool(server: McpServer): void {
  server.registerTool(
    "idea_list",
    {
      title: "List ideas",
      description:
        `Michael's loose ideas, newest first. Use when he asks what ideas he has saved.\n\n` +
        `Ideas are not to-dos: don't act on them or turn one into a task unless he asks.\n\n` +
        `Returns: { ideas: [{ id, description (his words), title, theme, tags, maturity (raw, shaping or ready), created_at (UTC), source }] }. A daily job fills in title to maturity, so a new idea has none yet.`,
      inputSchema: { limit: z.number().int().min(1).max(200).default(20).optional().describe("How many. Default 20.") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const ideas = await sbSelect<Idea>("ideas", `status=eq.active&limit=${args.limit ?? 20}`, "created_at.desc", "id,description,title,theme,tags,maturity,created_at,source");
      return toolResult({ ideas });
    },
  );
}

export function registerIdeaAddTool(server: McpServer): void {
  server.registerTool(
    "idea_add",
    {
      title: "Save an idea",
      description:
        `Save a loose idea to Michael's ideas list. Use it whenever he says "add this idea: ...", "save this idea", ` +
        `"new idea", "note this idea", "tilføj denne idé", "gem den her idé" or anything close, also in the middle of a talk ` +
        `about something else. Save at once, without asking first, then confirm in a few words.\n\n` +
        `An idea is not a to-do. For a task, reminder or something with a date, use td_add instead.\n\n` +
        `Keep his own words and language. Drop only the opening ("add this idea"). If he points at something said earlier ` +
        `("save that as an idea"), write it so it makes sense on its own later. One call per idea.\n\n` +
        `The same words twice are saved once. An error means it was not saved: tell him.\n\n` +
        `Returns: { saved: true, text }.`,
      inputSchema: {
        text: z.string().trim().min(1).max(20_000).describe("The idea, in his words."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      await saveIdea(args.text);
      return toolResult({ saved: true, text: args.text });
    },
  );
}
