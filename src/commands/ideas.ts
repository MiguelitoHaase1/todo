import { parseArgs } from "node:util";
import { sbSelect } from "../supabase.ts";

export const IDEAS_USAGE = `  td ideas [N] [--since YYYY-MM-DD] [--json]      Michael's loose ideas, newest first (default 20). Not to-dos: read, don't act`;

export interface Idea {
  id: string;
  description: string;
  title: string | null;
  theme: string | null;
  maturity: string | null;
  created_at: string;
  source: string;
}

export function ideasQuery(args: string[]): string {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: { since: { type: "string" }, json: { type: "boolean" } },
  });
  const day = values.since;
  if (day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("--since must be YYYY-MM-DD");
  const [n] = positionals;
  if (positionals.length > 1 || (n !== undefined && !/^[1-9]\d{0,2}$/.test(n))) {
    throw new Error("Usage: td ideas [N, 1-999] [--since YYYY-MM-DD] [--json]");
  }
  // A list "since" a day must not stop at 20 without saying so.
  return day ? `status=eq.active&limit=${n ?? 999}&created_at=gte.${copenhagenMidnight(day)}` : `status=eq.active&limit=${n ?? 20}`;
}

/** The day as he sees it: a bare date would mean midnight UTC and drop ideas from just after midnight. */
function copenhagenMidnight(day: string): string {
  const summer = new Date(`${day}T00:00:00+02:00`);
  if (Number.isNaN(summer.getTime())) throw new Error(`--since: ${day} is not a date`);
  return (when.format(summer).endsWith("00:00") ? summer : new Date(`${day}T00:00:00+01:00`)).toISOString();
}

const when = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export function formatIdea(i: Idea): string {
  return `${when.format(new Date(i.created_at))}  ${i.description.replace(/\n/g, "\n                  ")}`;
}

export async function cmdIdeas(args: string[]): Promise<void> {
  const ideas = await sbSelect<Idea>("ideas", ideasQuery(args), "created_at.desc");
  if (args.includes("--json")) console.log(JSON.stringify(ideas, null, 2));
  else console.log(ideas.length ? ideas.map(formatIdea).join("\n") : "No ideas found.");
}
