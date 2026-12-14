/**
 * td act / suggest / work / takeback / inbox: what agents do on the board.
 * Michael sees every one of these in the board's inbox and can undo it there.
 */

import { parseArgs } from "node:util";
import { act, inbox, logWork, takeBack, type WorkLink } from "../agent.ts";

export const AGENT_USAGE = `  td act <id> --say "…" --why "…" [--due DATE] [-p 0-4] [--status done|dropped|open] [--title …] [-d …]
                                                 Change a task yourself. Shows in his inbox with Undo
  td suggest [<id>] --say "…" --why "…" [same]   Ask first. Without an id it suggests a new task
  td work [<id>] --say "…" [--link "Label=URL"] [--ready]
                                                 Show work in progress, or ready, on a card
  td takeback <action-id> [--why "…"]            Undo or reject an action, when he says so
  td inbox                                       His inbox, and what he has said no to`;

/** "Draft=https://…" or a bare URL. */
export function parseLink(raw: string): WorkLink {
  const at = /^https?:/i.test(raw) ? -1 : raw.search(/=https?:\/\//i);
  return at > 0 ? { label: raw.slice(0, at), url: raw.slice(at + 1) } : { label: "", url: raw };
}

/** Flags to a task patch. "" clears a date or description, as in td edit. */
export function parseChanges(v: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (v.due !== undefined) {
    if (v.due !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(String(v.due))) throw new Error(`Invalid date: ${v.due}`);
    out.due_date = v.due || null;
  }
  if (v.priority !== undefined) {
    if (!/^[0-4]$/.test(String(v.priority))) throw new Error(`Invalid priority: ${v.priority}`);
    out.priority = Number(v.priority);
  }
  if (v.status !== undefined) out.status = v.status;
  if (v.title !== undefined) out.title = v.title;
  if (v.description !== undefined) out.description = v.description || null;
  if (v.notes !== undefined) out.notes = v.notes;
  return out;
}

export async function cmdAgent(command: string, args: string[]): Promise<void> {
  const { values: v, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      say: { type: "string" },
      why: { type: "string" },
      agent: { type: "string", default: "Claude" },
      due: { type: "string" },
      priority: { type: "string", short: "p" },
      status: { type: "string" },
      title: { type: "string" },
      description: { type: "string", short: "d" },
      notes: { type: "string" },
      link: { type: "string", multiple: true, default: [] },
      ready: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });
  const id = positionals[0];
  const print = (x: unknown) => console.log(JSON.stringify(x, null, 2));

  if (command === "inbox") return print(await inbox());
  if (command === "takeback") {
    if (!id) throw new Error('Usage: td takeback <action-id> [--why "…"]');
    return print(await takeBack(id, v.why));
  }
  if (!v.say) throw new Error(`--say is missing: one line on what you did.\n${AGENT_USAGE}`);
  const links = v.link.map(parseLink);
  if (command === "work") return print(await logWork({ agent: v.agent, title: v.say, task: id, links, ready: v.ready }));
  if (command === "act" && !id) throw new Error("td act needs a task id. For a new task use td suggest.");
  if (!v.why) throw new Error("--why is missing: one line on the reason. It is what Michael reads.");
  print(await act({ agent: v.agent, title: v.say, why: v.why, changes: parseChanges(v), task: id, links, suggest: command === "suggest" }));
}
