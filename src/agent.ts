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
}): Promise<ActResult> {
  return sbRpc<ActResult>("agent_act", {
    p_agent: input.agent,
    p_title: input.title,
    p_why: input.why,
    p_changes: input.changes,
    p_task_id: await fullId(input.task),
    p_links: checkLinks(input.links),
    p_suggest: input.suggest ?? false,
  });
}

export async function logWork(input: {
  agent: string;
  title: string;
  task?: string;
  links?: WorkLink[];
  ready?: boolean;
}): Promise<AgentAction> {
  return sbRpc<AgentAction>("agent_log_work", {
    p_agent: input.agent,
    p_title: input.title,
    p_task_id: await fullId(input.task),
    p_links: checkLinks(input.links),
    p_ready: input.ready ?? false,
  });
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
const INBOX_COLUMNS = "id,created_at,agent,kind,action,task_id,title,why,links,status,feedback,decided_at";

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
