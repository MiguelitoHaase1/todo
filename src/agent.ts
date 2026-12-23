/**
 * Agents acting on the board (hypothesis 84430bc4). Thin calls to the database
 * functions in supabase/migrations/20261214140000_agent_actions.sql, shared by
 * the `td` CLI and the MCP server. The rules (new tasks are suggestions, a kind
 * of change he keeps undoing turns into a suggestion) live in the database.
 */

import { resolveTaskOrThrow, sbRpc, sbSelect } from "./supabase.ts";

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
} & Strand): Promise<AgentAction> {
  const strand = strandFor(input);
  const row = await sbRpc<AgentAction>("agent_log_work", {
    p_agent: input.agent,
    p_title: input.title,
    p_task_id: await fullId(input.task),
    p_links: checkLinks(input.links),
    p_ready: input.ready ?? false,
  });
  return onStrand(row, strand);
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
const INBOX_COLUMNS = "id,created_at,agent,kind,action,task_id,title,why,links,status,feedback,decided_at,thread,thread_from,needs,needs_met_at";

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
