/**
 * Agents on the board: act first, Michael undoes (hypothesis 84430bc4).
 * td_act, td_work, td_offer, td_takeback, td_lesson, td_inbox. The rules live in the database
 * functions, see supabase/migrations/20261214140000_agent_actions.sql.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { JOBS, act, addLesson, inbox, logWork, offer, takeBack, toChanges } from "../_shared/agent.js";
import { IsoDateSchema, PrioritySchema, TaskIdSchema } from "../schemas.js";
import { toolResult } from "../util/result.js";

const agent = z.string().min(1).max(60).default("Claude").describe("Who is acting, as Michael knows you: Claude, Grokbot, PA.");
const title = z.string().min(1).max(200).describe("One plain line for his inbox: what you did or suggest. E.g. 'Moved the Jansen call to Thursday'.");
const links = z
  .array(z.object({ label: z.string().max(60), url: z.string().url().max(2000) }))
  .max(6)
  .optional()
  .describe("Links to the work: a Claude artifact, a draft, a session. They show on the card.");

const strand = {
  thread: z.string().max(40).optional().describe("The topic this belongs to on the card, two or three plain words: 'Prices'. Same topic, same name. Each topic is one strand of yarn on his board."),
  from: z.string().max(40).optional().describe("Only for a new thread that came out of another one on the card: that thread's name."),
  needs: z.string().max(300).optional().describe("The one thing only Michael can do next: 'Pick one of the three'. Leave it out when nothing waits for him."),
};

const annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

export function registerAgentTools(server: McpServer): void {
  server.registerTool(
    "td_inbox",
    {
      title: "Read Michael's agent inbox and what he has said no to",
      description:
        "Read this before you act on his tasks on your own initiative. Returns the latest agent actions and `feedback`: " +
        "`noes` are changes he undid or rejected and work he called not quite right, with his reason, `lessons` are rules that always hold, and `ask_first` lists the kinds of change that are suggestions only right now.",
      inputSchema: { limit: z.number().int().min(1).max(100).default(20).optional() },
      annotations: { ...annotations, readOnlyHint: true, idempotentHint: true },
    },
    async ({ limit }) => toolResult(await inbox(limit)),
  );

  server.registerTool(
    "td_act",
    {
      title: "Change a task on your own initiative, with undo",
      description:
        "Use this when the change is YOUR idea or comes out of your work. It happens at once and shows in his inbox on the board with Undo. " +
        "When he tells you what to change, use td_update, td_done or td_add instead.\n\n" +
        "Without `id` it suggests a new task. New tasks always wait for his yes. Suggest one only if he committed to it himself.\n" +
        "Set `suggest: true` when you're unsure. A kind of change he keeps undoing becomes a suggestion by itself.\n" +
        "Mark something done only with proof, and link it. Never use this to send, pay, buy or book anything.\n\n" +
        "Returns `outcome` ('done' or 'waiting for Michael') and `noes`: his latest undos of this kind. Read them.",
      inputSchema: {
        id: TaskIdSchema.optional(),
        say: title,
        why: z.string().min(1).max(600).describe("The reason, in one line he can judge it by."),
        agent,
        title: z.string().min(1).max(500).optional(),
        description: z.string().max(20000).optional().describe("Replaces the description. Keep what he wrote. Empty string clears."),
        priority: PrioritySchema.optional(),
        due_date: z.union([IsoDateSchema, z.literal("")]).optional().describe("YYYY-MM-DD, or empty string to clear."),
        status: z.enum(["open", "done", "dropped"]).optional(),
        links,
        ...strand,
        suggest: z.boolean().default(false).optional().describe("Ask first instead of acting."),
      },
      annotations,
    },
    async (a) =>
      toolResult(
        await act({ agent: a.agent, title: a.say, why: a.why, changes: toChanges(a), task: a.id, links: a.links, suggest: a.suggest, thread: a.thread, from: a.from, needs: a.needs }),
      ),
  );

  server.registerTool(
    "td_work",
    {
      title: "Show your work on a card",
      description:
        "Put work you are doing, or have finished, on the board with links, so Michael finds it on the card and not in a chat. " +
        "Call it when you start something that takes a while, and again with `ready: true` when it can be opened. " +
        "The first call returns `learned`: what he said about earlier work, and the lessons that stand. Follow them.",
      inputSchema: {
        id: TaskIdSchema.optional(),
        say: title,
        agent,
        links,
        ...strand,
        ready: z.boolean().default(false).optional().describe("true when the work can be opened and used."),
      },
      annotations,
    },
    async (a) => toolResult(await logWork({ agent: a.agent, title: a.say, task: a.id, links: a.links, ready: a.ready, thread: a.thread, from: a.from, needs: a.needs })),
  );

  server.registerTool(
    "td_offer",
    {
      title: "Offer work Michael didn't ask for",
      description:
        "Use this before you prepare something on a card on your own initiative. `outcome` is 'go ahead' when he has said yes to this kind of job often enough: " +
        "do it, then td_work with `ready: true`. 'waiting for Michael' means stop: his yes on the board starts the job.\n\n" +
        "At most two offers wait at a time, so offer only what clearly saves him work. Never for sending, booking, paying or deleting, and not for work he asked for.",
      inputSchema: {
        id: TaskIdSchema,
        job: z.enum(JOBS).describe("The kind of work."),
        say: title,
        why: z.string().min(1).max(600).describe("What it saves him, in one line."),
        agent,
        ...strand,
      },
      annotations,
    },
    async (a) => toolResult(await offer({ agent: a.agent, title: a.say, why: a.why, task: a.id, job: a.job, thread: a.thread, from: a.from, needs: a.needs })),
  );

  server.registerTool(
    "td_takeback",
    {
      title: "Undo or reject an agent action",
      description:
        "Undo something an agent did, or reject a suggestion, when Michael says so. Pass his reason in his own words: other agents read it before they act. " +
        "Only he accepts suggestions, on the board.",
      inputSchema: {
        action_id: z.string().uuid().describe("The action's id, from td_inbox."),
        reason: z.string().max(1000).optional(),
      },
      annotations,
    },
    async ({ action_id, reason }) => toolResult(await takeBack(action_id, reason)),
  );

  server.registerTool(
    "td_lesson",
    {
      title: "Save a rule Michael gave the agents",
      description:
        "Only when he said himself how agents should always or never work on his tasks. Every agent gets it with the next card, and he can drop it on the Agenda. " +
        "Not for your own conclusions, and not for something about one task.",
      inputSchema: {
        lesson: z.string().min(1).max(200).describe("One plain sentence: 'Mails to the bank: one page, in Danish.'"),
        evidence: z.string().min(1).max(400).describe("His own words, and where he said them."),
      },
      annotations,
    },
    async ({ lesson, evidence }) => toolResult(await addLesson(lesson, evidence)),
  );
}
