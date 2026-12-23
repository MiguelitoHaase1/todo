/**
 * td act / suggest / work / offer / takeback / lesson / inbox: what agents do on the board.
 * Michael sees every one of these in the board's inbox and can undo it there.
 */

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { act, addLesson, inbox, offer, logWork, takeBack, toChanges, type WorkLink } from "../agent.ts";
import { mergeNote } from "../format.ts";
import { resolveTaskOrThrow, sbUpdate } from "../supabase.ts";

export const AGENT_USAGE = `  td act <id> --say "…" --why "…" [--due DATE] [-p 0-4] [--status done|dropped|open] [--title …] [-d …] [--append …]
                                                 Change a task yourself. Shows in his inbox with Undo.
                                                 --append adds to the description, -d replaces it
  td suggest [<id>] --say "…" --why "…" [same]   Ask first. Without an id it suggests a new task
  td work [<id>] --say "…" [--link "Label=URL"] [--ready]
                                                 Show work in progress, or ready, on a card
                                                 --listen script.txt (also on act): what he hears on the card
                                                 On act and work, the card's yarn:
                                                 --thread "Prices" the topic, two or three words. Same topic, same name
                                                 --from "The plan" the thread a new one grew out of
                                                 --needs "Pick one of the three" what only Michael can do next
  td offer <id> --job draft --say "…" --why "…"  Work he didn't ask for. "go ahead": start, then td work --ready.
                                                 "waiting for Michael": stop. His yes sends the job to you.
                                                 --job: research, comparison, draft, check or plan
                                                 --scheduled only in a run he set up himself
  td takeback <action-id> [--why "…"]            Undo or reject an action, when he says so
  td lesson --say "…" --why "…"                  A rule he said himself ("always", "never"), for every agent.
                                                 --why is his own words. He can drop it on the Agenda
  td inbox                                       His inbox, and what he has said no to`;

/** "Draft=https://…" or a bare URL. */
export function parseLink(raw: string): WorkLink {
  const at = /^https?:/i.test(raw) ? -1 : raw.search(/=https?:\/\//i);
  return at > 0 ? { label: raw.slice(0, at), url: raw.slice(at + 1) } : { label: "", url: raw };
}

/** Flags are text: check them, then make the task patch. */
export function parseChanges(v: {
  title?: string;
  description?: string;
  priority?: string;
  due?: string;
  status?: string;
}): Record<string, unknown> {
  if (v.due && !/^\d{4}-\d{2}-\d{2}$/.test(v.due)) throw new Error(`Invalid date: ${v.due}`);
  if (v.priority !== undefined && !/^[0-4]$/.test(v.priority)) throw new Error(`Invalid priority: ${v.priority}`);
  return toChanges({
    title: v.title,
    description: v.description,
    priority: v.priority === undefined ? undefined : Number(v.priority),
    due_date: v.due,
    status: v.status,
  });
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
      append: { type: "string" },
      link: { type: "string", multiple: true, default: [] },
      ready: { type: "boolean", default: false },
      job: { type: "string" },
      scheduled: { type: "boolean", default: false },
      listen: { type: "string" },
      thread: { type: "string" },
      from: { type: "string" },
      needs: { type: "string" },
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
  if (command === "lesson") return print(await addLesson(v.say, v.why ?? ""));
  const links = v.link.map(parseLink);
  const strand = { thread: v.thread, from: v.from, needs: v.needs };
  const listen = v.listen ? readFileSync(v.listen, "utf8").trim() : null;
  if (listen !== null && (!listen || listen.length > 8000)) throw new Error("--listen: the script is empty or over 8,000 characters.");
  // The job on the Mac mini (bin/card-audio.mjs) turns it into audio within a few minutes.
  const withListen = async <T,>(result: T, actionId: string): Promise<T> => {
    if (listen) await sbUpdate("agent_actions", `id=eq.${actionId}`, { listen_script: listen });
    return result;
  };
  if (command === "work") {
    const row = await logWork({ agent: v.agent, title: v.say, task: id, links, ready: v.ready, ...strand });
    return print(await withListen(row, row.id));
  }
  if (command === "act" && !id) throw new Error("td act needs a task id. For a new task use td suggest.");
  if (!v.why) throw new Error("--why is missing: one line on the reason. It is what Michael reads.");
  if (command === "offer") {
    if (!id) throw new Error("td offer needs a task id.");
    return print(await offer({ agent: v.agent, title: v.say, why: v.why, task: id, job: v.job, scheduled: v.scheduled, ...strand }));
  }
  if (v.append !== undefined) {
    if (!id) throw new Error("--append needs a task id.");
    if (v.description !== undefined) throw new Error("Use --append or -d, not both.");
    // A suggestion can wait for days, and accepting it would put back the text of today.
    if (command === "suggest") throw new Error("--append works with td act. He can undo it there.");
    if (!v.append.trim()) throw new Error("--append is empty.");
    v.description = mergeNote((await resolveTaskOrThrow(id)).description, v.append) ?? undefined;
  }
  const result = await act({ agent: v.agent, title: v.say, why: v.why, changes: parseChanges(v), task: id, links, suggest: command === "suggest", ...strand });
  print(await withListen(result, result.row.id));
}
