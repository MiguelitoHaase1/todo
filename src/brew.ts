/**
 * The morning brew's plan (card 17d9b101): what the planning run reads, and the
 * check its plan must pass before Michael sees it. The page is pwa/day.js.
 */

export interface BrewEvent {
  title: string;
  start: string; // HH:MM
  end: string;
  /** fixed: someone else is there, or it's booked. routine: his own habit. */
  kind: "fixed" | "routine";
  place?: string;
  link?: string;
}
export interface BrewOption {
  task_id: string;
  why: string;
  title?: string;
  due?: string | null;
}
export interface BrewSlot {
  start: string;
  end: string;
  main?: boolean;
  /** The first is the suggestion. "Something else" shows the next. */
  options: BrewOption[];
}
export interface BrewPlan {
  events: BrewEvent[];
  slots: BrewSlot[];
  lesson?: { lesson: string; evidence: string };
}
export interface OpenTask {
  id: string;
  title: string;
  due_date: string | null;
}
export interface Answer {
  date: string;
  task_id: string;
  title: string;
  start: string | null;
  answer: "yes" | "no";
  reason: string | null;
}

export const MAX_SLOTS = 4;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Everything wrong with a plan, in words the planning run can act on. Empty = good. */
export function planProblems(plan: BrewPlan, open: OpenTask[]): string[] {
  const out: string[] = [];
  const spans = [
    ...plan.events.map((e) => ({ ...e, name: `event "${e.title}"`, slot: false })),
    ...plan.slots.map((s) => ({ ...s, name: `slot ${s.start}`, slot: true })),
  ];
  for (const s of spans) {
    if (!TIME.test(s.start) || !TIME.test(s.end) || s.start >= s.end) out.push(`${s.name}: start and end must be HH:MM, start first`);
  }
  for (const e of plan.events) {
    if (e.kind !== "fixed" && e.kind !== "routine") out.push(`event "${e.title}": kind is fixed or routine`);
    if (e.link && !/^https:\/\//.test(e.link)) out.push(`event "${e.title}": link must start with https://`);
  }
  // Two calendar events may overlap, that's his calendar. A suggestion never may.
  spans.forEach((a, i) => spans.slice(i + 1).forEach((b) => {
    if ((a.slot || b.slot) && a.start < b.end && b.start < a.end) out.push(`${a.name} overlaps ${b.name}`);
  }));

  if (plan.slots.length > MAX_SLOTS) out.push(`${plan.slots.length} slots, ${MAX_SLOTS} is the most`);
  if (plan.slots.length && plan.slots.filter((s) => s.main).length !== 1) out.push("exactly one slot is main: the most important thing today");
  const ids = new Set(open.map((t) => t.id));
  const used = new Set<string>();
  for (const s of plan.slots) {
    if (s.options.length < 1 || s.options.length > 3) out.push(`slot ${s.start}: 1 to 3 options`);
    for (const o of s.options) {
      if (!ids.has(o.task_id)) out.push(`slot ${s.start}: ${o.task_id} is not an open task`);
      if (used.has(o.task_id)) out.push(`slot ${s.start}: ${o.task_id} is suggested twice`);
      used.add(o.task_id);
      if (!o.why?.trim() || o.why.length > 120) out.push(`slot ${s.start}: say why, in 120 characters at most`);
    }
  }
  if (plan.lesson && !plan.lesson.evidence?.trim()) out.push("a lesson needs evidence: which answers taught you this");
  return out;
}

/** Title and due date as they are in the list now, so a card he moves later drops out of the plan. */
export function withTasks(plan: BrewPlan, open: OpenTask[]): BrewSlot[] {
  const byId = new Map(open.map((t) => [t.id, t]));
  return plan.slots.map((s) => ({
    ...s,
    main: !!s.main,
    options: s.options.map((o) => ({ ...o, title: byId.get(o.task_id)!.title, due: byId.get(o.task_id)!.due_date })),
  }));
}

/** How often he finished a suggestion (yes) or swapped it (no), in all and by part of the day. */
export function score(answers: Answer[]) {
  const part = (start: string | null) => (!start ? "no time" : start < "12:00" ? "morning" : start < "17:00" ? "afternoon" : "evening");
  const out: Record<string, { yes: number; no: number }> = { all: { yes: 0, no: 0 } };
  for (const a of answers) {
    for (const key of ["all", part(a.start)]) (out[key] ??= { yes: 0, no: 0 })[a.answer]++;
  }
  return out;
}
