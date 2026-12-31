/**
 * The connector's own way to change an idea. No imports, so the tests run it as it is.
 *
 * The board key can't change Michael's words, on purpose: the daily job holds it. IDEAS_EDIT_TOKEN can, and only
 * through the two database functions idea_edit and idea_continue, which hold the rules.
 */

export interface ShownIdea {
  id: string;
  description: string;
  title: string | null;
  theme: string | null;
  tags: string[];
  maturity: string | null;
  /** The first idea of the thread this one is a further idea in. */
  continues: string | null;
}

async function ideaRpc<T>(fn: string, args: Record<string, unknown>, fetcher: typeof fetch): Promise<T> {
  const url = process.env.SUPABASE_URL?.trim(), key = process.env.SUPABASE_KEY?.trim(), token = process.env.IDEAS_EDIT_TOKEN?.trim();
  if (!url || !key || !token) throw new Error("Not saved: SUPABASE_URL, SUPABASE_KEY or IDEAS_EDIT_TOKEN is missing on the server");
  const res = await fetcher(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "x-idea-edit-token": token, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await res.json().catch(() => null);
  if (res.ok && answer) return answer as T;
  // P0001 is one of our own sentences. Anything else may hold schema detail.
  throw new Error(answer?.code === "P0001" ? `Not saved: ${answer.message}` : `Not saved: HTTP ${res.status}`);
}

export const continueIdea = (idea: string, text: string, fetcher: typeof fetch = fetch) =>
  ideaRpc<ShownIdea>("idea_continue", { p_idea: idea, p_text: text }, fetcher);

export interface IdeaChange {
  description?: string;
  add_text?: string;
  title?: string;
  theme?: string;
  tags?: string[];
  maturity?: "raw" | "shaping" | "ready";
  /** null takes it out of its thread. */
  continues?: string | null;
}

export async function editIdea(idea: string, change: IdeaChange, fetcher: typeof fetch = fetch) {
  const named = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined));
  if (!Object.keys(named).length) throw new Error("Not saved: say what to change");
  return ideaRpc<{ before: ShownIdea; after: ShownIdea }>("idea_edit", { p_idea: idea, p_change: named }, fetcher);
}

/** Every word somewhere in the idea. */
export function searchIdeas<T extends { description: string; title: string | null; theme: string | null; tags: string[] }>(ideas: T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return ideas.filter((i) => {
    const all = [i.title, i.theme, ...i.tags, i.description].join(" ").toLowerCase();
    return words.every((w) => all.includes(w));
  });
}
