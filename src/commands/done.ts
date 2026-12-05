import { resolveTask, sbUpdate, emitTaskEvent, type Task } from "../supabase.ts";
import { mergeNote, shortId } from "../format.ts";

/**
 * td done <id> [--note "what happened"] [--json]
 *
 * --note (alias -n) records how the task ended in tasks.notes, the same field
 * the board's "What happened?" box writes. Optional: the nightly enrichment
 * run fills in evidence either way. A note on an already-done task is still
 * saved, so it can be added afterwards.
 */
export function parseDoneArgs(args: string[]): { id?: string; note?: string; json: boolean } {
  let id: string | undefined;
  let note: string | undefined;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") json = true;
    else if (a === "--note" || a === "-n") note = args[++i] ?? "";
    else if (a.startsWith("--note=")) note = a.slice("--note=".length);
    else if (!a.startsWith("-") && id === undefined) id = a;
  }
  return { id, note, json };
}

export async function cmdDone(args: string[]): Promise<void> {
  const { id, note, json: jsonMode } = parseDoneArgs(args);

  if (!id) {
    console.error('Usage: td done <id> [--note "what happened"]');
    process.exit(1);
  }

  const task = await resolveTask(id);
  const notes = mergeNote(task.notes, note);
  const noteChanged = notes !== (task.notes ?? null);

  if (task.status === "done" && !noteChanged) {
    console.log(`Already done: ${shortId(task.id)} ${task.title}`);
    return;
  }

  const patch: Record<string, unknown> = {};
  if (task.status !== "done") patch.status = "done";
  if (noteChanged) patch.notes = notes;

  const updated = await sbUpdate<Task>("tasks", `id=eq.${task.id}`, patch);

  if (patch.status) {
    await emitTaskEvent({
      task_id: task.id,
      event_type: "status_changed",
      previous_value: task.status,
      new_value: "done",
      source: "cli",
    });
  }
  if (noteChanged) {
    await emitTaskEvent({
      task_id: task.id,
      event_type: "note_added",
      previous_value: null,
      new_value: (note ?? "").trim().slice(0, 500),
      source: "cli",
    });
  }

  if (jsonMode) {
    console.log(JSON.stringify(updated, null, 2));
  } else {
    console.log(`Done: ${shortId(updated.id)} ${updated.title}${noteChanged ? " (note saved)" : ""}`);
  }
}
