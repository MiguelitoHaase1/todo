/**
 * td brew: the morning brew behind the board's lock.
 *   context   what the planning run reads: tasks, his answers, what he said about plans, lessons, yesterday's recap
 *   save      checks a plan and puts it on the page
 */
import { readFileSync } from "node:fs";
import { planProblems, score, withTasks, type Answer, type BrewPlan, type OpenTask } from "../brew.ts";
import { sbInsert, sbSelect, sbUpsert } from "../supabase.ts";

export const BREW_USAGE = `  td brew context [YYYY-MM-DD]                   What to read before planning a day
  td brew save <plan.json> [YYYY-MM-DD]          Check a plan and put it on the Day page`;

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" });
const daysBefore = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

const openTasks = (until: string) =>
  sbSelect<OpenTask>("tasks", `status=eq.open&due_date=lte.${until}`, "priority.asc,due_date.asc", "id,title,priority,due_date,description,notes,task_type,snoozed_until,is_next");

/** What a plan is made from. `open` is what the finished plan is checked against. */
export async function brewContext(date: string) {
  // Two days ahead: something due Thursday can be the right thing for Tuesday.
  const [open, answers, lessons, [last], said, finished] = await Promise.all([
    openTasks(daysBefore(date, -2)),
    sbSelect<Answer>("brew_answers", `date=gte.${daysBefore(date, 30)}`, "answered_at.desc", "date,task_id,title,start,answer,reason"),
    sbSelect<{ status: string }>("agent_lessons", "scope=eq.brew", "created_at.desc", "lesson,evidence,status"),
    sbSelect<Record<string, unknown>>("brew_days", `date=lt.${date}&limit=1`, "date.desc", "date,recap_note,tomorrow_note"),
    sbSelect<Record<string, unknown>>("brew_feedback", `date=gte.${daysBefore(date, 14)}&limit=10`, "created_at.desc", "date,words,reply"),
    sbSelect<Record<string, unknown>>("tasks", `status=eq.done&completed_at=gte.${daysBefore(date, 2)}`, "completed_at.desc", "title,completed_at"),
  ]);
  return {
    open,
    context: {
      date,
      tasks: open.map((t) => ({ ...t, description: (t as { description?: string }).description?.slice(0, 300) ?? null })),
      his_answers: { score: score(answers), latest: answers.slice(0, 40) },
      his_feedback_on_plans: said,
      lessons: { use: lessons.filter((l) => l.status !== "dropped"), he_dropped: lessons.filter((l) => l.status === "dropped") },
      last_recap: last ?? null,
      finished_lately: finished,
    },
  };
}

export async function cmdBrew(args: string[]): Promise<void> {
  const [what, ...rest] = args.filter((a) => a !== "--json");
  const date = rest.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? today();
  if (what === "context") {
    console.log(JSON.stringify((await brewContext(date)).context, null, 1));
    return;
  }

  if (what === "save") {
    const file = rest.find((a) => a.endsWith(".json"));
    if (!file) throw new Error("which plan? td brew save plan.json");
    const plan = JSON.parse(readFileSync(file, "utf8")) as BrewPlan;
    const tasks = await openTasks(daysBefore(date, -2));
    const problems = planProblems(plan, tasks, date);
    if (problems.length) throw new Error(`the plan isn't saved:\n- ${problems.join("\n- ")}`);
    await sbUpsert("brew_days", "date", { date, brief: plan.brief, events: plan.events, slots: withTasks(plan, tasks), planned_at: new Date().toISOString() });
    if (plan.lesson) await sbInsert("agent_lessons", { ...plan.lesson, scope: "brew" });
    console.log(`Saved ${date}: ${plan.events.length} from the calendar, ${plan.slots.length} suggested. https://pwa-seven-rosy.vercel.app/day`);
    return;
  }
  throw new Error(`td brew context | save\n${BREW_USAGE}`);
}
