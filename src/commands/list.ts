import { sbSelect, type Task } from "../supabase.ts";
import { formatTaskRow } from "../format.ts";

function flagValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

/** PostgREST filters for `td list`. `--since` = changed or finished on or after that day. */
export function listFilters(args: string[], today: string): string[] {
  const filters: string[] = [];
  const status = flagValue(args, "--status") ?? "open";
  if (status !== "all") filters.push(`status=eq.${status}`);

  const due = args.includes("--today") ? today : flagValue(args, "--due");
  if (due) filters.push(`due_date=eq.${due}`);

  if (args.includes("--since")) {
    const since = flagValue(args, "--since") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("--since must be YYYY-MM-DD");
    // Backlog jobs touch finished rows too, so only completed_at says when a task was done.
    filters.push(`${status === "done" ? "completed_at" : "updated_at"}=gte.${since}`);
  }
  return filters;
}

export async function cmdList(args: string[]): Promise<void> {
  const jsonMode = args.includes("--json");
  const todayOnly = args.includes("--today");
  const filters = listFilters(args, new Date().toISOString().slice(0, 10));

  const query = filters.join("&");
  const tasks = await sbSelect<Task>("tasks", query, "priority.asc,due_date.asc.nullslast");

  if (jsonMode) {
    console.log(JSON.stringify(tasks, null, 2));
    return;
  }

  if (tasks.length === 0) {
    console.log(todayOnly ? "No tasks due today." : "No tasks found.");
    return;
  }

  for (const task of tasks) {
    console.log(formatTaskRow(task));
  }

  console.log(`\n  ${tasks.length} task${tasks.length === 1 ? "" : "s"}`);
}
