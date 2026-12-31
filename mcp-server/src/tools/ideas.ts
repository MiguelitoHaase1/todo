/**
 * idea_list, idea_add and idea_edit: Michael's loose ideas, from any Claude chat.
 *
 * A new idea goes through the edge function save-idea, like the phone's. Its token can add and nothing else.
 * Edits and further ideas in a thread go through ../util/idea-write.ts, with a key only this server has.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sbSelect } from "../_shared/supabase.js";
import { continueIdea, editIdea, searchIdeas } from "../util/idea-write.js";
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
  continues: string | null;
}

const IdeaId = z.string().trim().regex(/^[0-9a-fA-F-]{6,36}$/).describe("The idea's id from idea_list, whole or its first 8 characters.");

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
        `Michael's loose ideas, newest first. Use when he asks what ideas he has saved, and to find the id of one he wants to change or build on.\n\n` +
        `Ideas are not to-dos: don't act on them or turn one into a task unless he asks.\n\n` +
        `Returns: { ideas: [{ id, description (his words), title, theme, tags, maturity (raw, shaping or ready), created_at (UTC), source, continues }] }. ` +
        `"continues" is the id of the first idea in its thread: ideas with the same one belong together, and null means it stands alone or is the first. A daily job fills in title to maturity, so a new idea has none yet.`,
      inputSchema: { limit: z.number().int().min(1).max(200).default(20).optional().describe("How many. Default 20."),
        search: z.string().trim().max(200).optional().describe("Only ideas with all these words, in the text, title, theme or tags. Use 1-3 words.") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const limit = args.limit ?? 20;
      const rows = await sbSelect<Idea>("ideas", `status=eq.active&limit=${args.search ? 1000 : limit}`, "created_at.desc", "id,description,title,theme,tags,maturity,created_at,source,continues:parent_id");
      return toolResult({ ideas: args.search ? searchIdeas(rows, args.search).slice(0, limit) : rows });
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
        `When he says it builds on an idea he already has ("a further idea on ...", "continue my idea about ...", "add to that thread"), ` +
        `find that idea with idea_list and pass its id in continues, so the two show as one thread. If you only suspect a link, save it without and say which idea it may belong to. ` +
        `To change an idea he has, use idea_edit.\n\n` +
        `The same words twice are saved once. An error means it was not saved: tell him.\n\n` +
        `Returns: { saved: true, text }, and the new idea itself when continues was given.`,
      inputSchema: {
        text: z.string().trim().min(1).max(20_000).describe("The idea, in his words."),
        continues: IdeaId.optional().describe("Id of the idea this one is a further idea on."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      if (args.continues) return toolResult({ saved: true, text: args.text, idea: await continueIdea(args.continues, args.text) });
      await saveIdea(args.text);
      return toolResult({ saved: true, text: args.text });
    },
  );
}

export function registerIdeaEditTool(server: McpServer): void {
  server.registerTool(
    "idea_edit",
    {
      title: "Edit an idea",
      description:
        `Change one of Michael's ideas: its words, title, theme, tags or maturity, or which thread it is in. Use it when he asks to edit, ` +
        `fix, rename, extend or connect an idea. Find the id with idea_list first. Only what you send changes.\n\n` +
        `Words: add_text puts new words under the ones he has, and is the safe choice for "add this to it". description replaces ALL his words, ` +
        `so send the whole new text and keep everything he didn't ask to change, in his language.\n\n` +
        `Threads: continues connects it to the idea it builds on, null takes it out of its thread. For a new further idea use idea_add with continues.\n\n` +
        `Do what he asked at once, then tell him in a few words what changed. Don't edit an idea he didn't ask about. An error means nothing was saved: tell him.\n\n` +
        `Returns: { before, after }. To undo, send the values from before.`,
      inputSchema: {
        id: IdeaId,
        add_text: z.string().trim().min(1).max(20_000).optional().describe("Words to put under the ones he has."),
        description: z.string().trim().min(1).max(20_000).optional().describe("The whole new text. Replaces the old. Not together with add_text."),
        title: z.string().trim().min(1).max(200).optional(),
        theme: z.string().trim().min(1).max(60).optional().describe("The branch on his map. Reuse one from idea_list when it fits."),
        tags: z.array(z.string().trim().min(1).max(40)).max(12).optional().describe("The whole new list of tags."),
        maturity: z.enum(["raw", "shaping", "ready"]).optional(),
        continues: IdeaId.nullable().optional().describe("Id of the idea it builds on, or null to take it out of its thread."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ id, ...change }) => toolResult(await editIdea(id, change)),
  );
}
