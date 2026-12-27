/**
 * Agents acting on the board (hypothesis 84430bc4). Thin calls to the database
 * functions in supabase/migrations/20261214140000_agent_actions.sql, shared by
 * the `td` CLI and the MCP server. The rules (new tasks are suggestions, a kind
 * of change he keeps undoing turns into a suggestion) live in the database.
 */

import { sketchInfo } from "./sketch.ts";
import { resolveTaskOrThrow, sbInsert, sbRpc, sbSelect } from "./supabase.ts";

export interface WorkLink {
  label: string;
  url: string;
}

export interface AgentAction {
  id: string;
  created_at: string;
  agent: string;
  kind: "did" | "suggest" | "work";
  action: string;
  task_id: string | null;
  title: string;
  why: string | null;
  links: WorkLink[];
  status: "applied" | "pending" | "accepted" | "rejected" | "undone" | "working" | "ready";
  feedback: string | null;
  decided_at: string | null;
  thread: string | null;
  thread_from: string | null;
  needs: string | null;
  needs_met_at: string | null; // he tapped "I did it"
  good_at: string | null; // "Used it"
  not_quite_at: string | null;
  not_quite: string | null; // one of the four reasons
}

/** Which strand of the card's yarn a row belongs to (9ef54b09). */
export interface Strand {
  thread?: string;
  from?: string;
  needs?: string;
}

export interface ActResult {
  outcome: "done" | "waiting for Michael";
  asked_because: string | null;
  row: AgentAction;
  noes: unknown[];
}

/** Only web links. A `javascript:` link would run on the board he is signed in to. */
export function checkLinks(links: WorkLink[] = []): WorkLink[] {
  return links.map(({ label, url }) => {
    if (!/^https?:\/\//i.test(url)) throw new Error(`link must start with http(s)://, got "${url}"`);
    return { label: label.trim() || new URL(url).hostname, url };
  });
}

/** What an agent may change, as a task patch. "" clears a date or description, as in td edit. */
export function toChanges(input: {
  title?: string;
  description?: string;
  priority?: number;
  due_date?: string;
  status?: string;
}): Record<string, unknown> {
  const { title, description, priority, due_date, status } = input;
  return Object.fromEntries(Object.entries({
    title,
    description: description === "" ? null : description,
    priority,
    due_date: due_date === "" ? null : due_date,
    status,
  }).filter(([, v]) => v !== undefined));
}

/** Arguments for agent_thread, or null when nothing was said: then the database picks the thread. */
export function toStrand({ thread, from, needs }: Strand): { p_thread: string | null; p_from: string | null; p_needs: string | null } | null {
  const [p_thread, p_from, p_needs] = [thread, from, needs].map((x) => x?.trim() || null) as (string | null)[];
  if ((p_thread?.length ?? 0) > 40) throw new Error("A thread's name is 40 characters at most, two or three words.");
  if ((p_needs?.length ?? 0) > 300) throw new Error("needs is 300 characters at most: the one thing he has to do.");
  return p_thread || p_from || p_needs ? { p_thread, p_from, p_needs } : null;
}

/**
 * The change on the card is saved before this. So a problem here is a warning on the row and never an
 * error: an agent that tries again would do the same change twice.
 */
export async function onStrand(row: AgentAction, strand: ReturnType<typeof toStrand>, rpc: typeof sbRpc = sbRpc): Promise<AgentAction & { warning?: string }> {
  if (!strand) return row;
  const say = (err: unknown) => (err instanceof Error ? err.message : String(err));
  try {
    return await rpc<AgentAction>("agent_thread", { p_id: row.id, ...strand });
  } catch (err) {
    const warning = `Your work is saved, don't do it again. About its thread: ${say(err)}`;
    if (!strand.p_from) return { ...row, warning };
    try {
      return { ...await rpc<AgentAction>("agent_thread", { p_id: row.id, ...strand, p_from: null }), warning };
    } catch (again) {
      return { ...row, warning: `Your work is saved, don't do it again. About its thread: ${say(again)}` };
    }
  }
}

/** Threads live on a card. Checked before anything is saved. */
function strandFor(input: Strand & { task?: string }): ReturnType<typeof toStrand> {
  const strand = toStrand(input);
  if (strand && !input.task) throw new Error("A thread belongs to a card, so give the task's id, or leave out thread, from and needs.");
  return strand;
}

/** What he said about earlier results, and the lessons that stand. Handed over with a card (c3e49aae). */
export interface Learned {
  lessons: string[];
  his_answers: { he_said: string; his_words?: string; result: string; agent: string; on_this_card: boolean; when: string }[];
}

/** Never in the way of the work: without it the agent only knows less, and is told so. */
export async function learnedFor(taskId: string | null, agent: string | null, rpc: typeof sbRpc = sbRpc): Promise<Learned | { warning: string }> {
  try {
    return await rpc<Learned>("agent_learned", { p_task_id: taskId, p_agent: agent });
  } catch (err) {
    return { warning: `Couldn't read what he said about earlier work: ${err instanceof Error ? err.message : String(err)}` };
  }
}

interface Lesson {
  lesson: string;
  status: string;
}

export function checkLesson(lesson: string, evidence: string, known: Lesson[]): { lesson: string; evidence: string } {
  const row = { lesson: lesson.trim(), evidence: evidence.trim() };
  if (!row.lesson || row.lesson.length > 200) throw new Error("A lesson is one plain sentence, 200 characters at most.");
  if (!row.evidence || row.evidence.length > 400) throw new Error("A lesson needs evidence, 400 characters at most: his own words, and where he said them.");
  const same = known.find((k) => k.lesson.trim().toLowerCase() === row.lesson.toLowerCase());
  if (same) throw new Error(same.status === "dropped" ? "He dropped that lesson. Don't bring it back." : "That lesson is there already.");
  return row;
}

/** A rule he said himself ("always", "never"). It counts at once, and he can drop it on the Agenda. */
export async function addLesson(lesson: string, evidence: string): Promise<{ saved: unknown; he_dropped: string[] }> {
  const known = await sbSelect<Lesson>("agent_lessons", "scope=eq.board", "created_at.desc", "lesson,status");
  const saved = await sbInsert("agent_lessons", { ...checkLesson(lesson, evidence, known), scope: "board" });
  return { saved, he_dropped: known.filter((k) => k.status === "dropped").map((k) => k.lesson) };
}

/** Kinds of work an agent may offer. What reaches someone else (send, book, pay) is not among them. */
export const JOBS = ["research", "comparison", "draft", "check", "plan"] as const;

export function checkJob(job?: string): string {
  const name = job?.trim().toLowerCase() ?? "";
  if (!(JOBS as readonly string[]).includes(name)) throw new Error("--job is one of research, comparison, draft, check or plan.");
  return name;
}

/** Work he didn't ask for (f82141de). "go ahead" means start now, anything else means wait for his yes. */
export async function offer(input: { agent: string; title: string; why: string; task: string; job?: string; scheduled?: boolean } & Strand):
  Promise<{ outcome: "go ahead" | "waiting for Michael"; row: AgentAction; learned?: unknown }> {
  const job = checkJob(input.job);
  const strand = strandFor(input);
  const taskId = await fullId(input.task);
  const result = await sbRpc<{ outcome: "go ahead" | "waiting for Michael"; row: AgentAction }>("agent_offer", {
    p_agent: input.agent, p_title: input.title, p_why: input.why, p_task_id: taskId, p_job: job, p_scheduled: input.scheduled ?? false,
  });
  const placed = { ...result, row: await onStrand(result.row, strand) };
  return result.outcome === "go ahead" ? { ...placed, learned: await learnedFor(taskId, input.agent) } : placed;
}

async function fullId(id?: string): Promise<string | null> {
  return id ? (await resolveTaskOrThrow(id)).id : null;
}

export async function act(input: {
  agent: string;
  title: string;
  why: string;
  changes: Record<string, unknown>;
  task?: string;
  links?: WorkLink[];
  suggest?: boolean;
} & Strand): Promise<ActResult> {
  const strand = strandFor(input); // before the change, so a wrong name changes nothing
  const result = await sbRpc<ActResult>("agent_act", {
    p_agent: input.agent,
    p_title: input.title,
    p_why: input.why,
    p_changes: input.changes,
    p_task_id: await fullId(input.task),
    p_links: checkLinks(input.links),
    p_suggest: input.suggest ?? false,
  });
  return { ...result, row: await onStrand(result.row, strand) };
}

export async function logWork(input: {
  agent: string;
  title: string;
  task?: string;
  links?: WorkLink[];
  ready?: boolean;
} & Strand): Promise<AgentAction & { learned?: Learned | { warning: string }; sketch?: Awaited<ReturnType<typeof sketchInfo>> }> {
  const strand = strandFor(input);
  const taskId = await fullId(input.task);
  const row = await sbRpc<AgentAction>("agent_log_work", {
    p_agent: input.agent,
    p_title: input.title,
    p_task_id: taskId,
    p_links: checkLinks(input.links),
    p_ready: input.ready ?? false,
  });
  const placed = await onStrand(row, strand);
  // At the start of the work it still helps. When it's ready it's too late.
  if (input.ready) return placed;
  const [learned, sketch] = await Promise.all([learnedFor(taskId, input.agent), sketchInfo(taskId)]);
  return { ...placed, learned, ...(sketch && { sketch }) };
}

/** Undo or reject on Michael's word. Accepting is his alone, on the board. */
export async function takeBack(id: string, feedback?: string): Promise<{ row: AgentAction; kept_his_change: string[] }> {
  const [row] = await sbSelect<AgentAction>("agent_actions", `id=eq.${encodeURIComponent(id)}`);
  if (!row) throw new Error(`No action found: ${id}`);
  return sbRpc("agent_decide", {
    p_id: id,
    p_decision: row.status === "pending" ? "reject" : "undo",
    p_feedback: feedback ?? null,
  });
}

// Not the old and new field values: one edited description would fill the agent's context.
const INBOX_COLUMNS = "id,created_at,agent,kind,action,task_id,title,why,links,status,feedback,decided_at,thread,thread_from,needs,needs_met_at,good_at,not_quite_at,not_quite";

/** What agents did on one card, newest first, with his answers. */
export async function cardActions(taskId: string, limit = 10): Promise<AgentAction[]> {
  return sbSelect<AgentAction>("agent_actions", `task_id=eq.${taskId}&limit=${limit}`, "created_at.desc", INBOX_COLUMNS);
}

/** What is in his inbox, and what he has said no to. Read this before acting. */
export async function inbox(limit = 20): Promise<{ actions: AgentAction[]; feedback: unknown }> {
  const [actions, feedback] = await Promise.all([
    sbSelect<AgentAction>("agent_actions", `limit=${limit}`, "created_at.desc", INBOX_COLUMNS),
    sbRpc<unknown>("agent_feedback", {}),
  ]);
  return { actions, feedback };
}
