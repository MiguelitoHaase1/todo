/**
 * The board's card order, for tools that must agree with what Michael sees.
 *
 * `orderColumn` is a copy of `orderColumn` in pwa/index.html (hypothesis
 * 93a3635f). The board is a separate repo with inline JS, so it can't import
 * this. Change both together.
 */

export interface BoardTask {
  id: string;
  title: string;
  status?: string | null;
  priority?: number | null;
  due_date?: string | null;
  created_at?: string | null;
  sort_order?: number | null;
  is_next?: boolean | null;
  snoozed_until?: string | null;
}

/** One column's cards in display order: hand-placed cards keep their place,
 * the rest slot in after the last card of equal or higher priority, oldest
 * first. The next card leads. */
export function orderColumn<T extends BoardTask>(list: T[]): T[] {
  const prio = (t: T) => t.priority ?? 3;
  const placed = list.filter(t => t.sort_order != null).sort((a, b) => a.sort_order! - b.sort_order!);
  const unplaced = list
    .filter(t => t.sort_order == null)
    .sort((a, b) => prio(a) - prio(b) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  const col = [...placed];
  for (const card of unplaced) {
    let at = 0;
    col.forEach((other, i) => { if (prio(other) <= prio(card)) at = i + 1; });
    col.splice(at, 0, card);
  }
  col.sort((a, b) => Number(b.is_next === true) - Number(a.is_next === true));
  return col;
}

export interface TopCard {
  id: string;
  title: string;
  priority: number;
  due_date: string | null;
  is_next: boolean;
  overdue: boolean;
}

/**
 * The first `n` open cards of `day`'s column, in board order. Snoozed cards
 * are skipped. If the day has fewer than `n`, overdue cards fill the rest,
 * in the order the board's Past column shows them.
 */
export function topForDay(tasks: BoardTask[], day: string, now: Date, n: number): TopCard[] {
  const awake = tasks.filter(t =>
    t.status === "open" && !(t.snoozed_until && new Date(t.snoozed_until).getTime() > now.getTime()));
  const today = orderColumn(awake.filter(t => t.due_date === day));
  const past = orderColumn(awake.filter(t => t.due_date != null && t.due_date < day));
  return [...today, ...past].slice(0, n).map(t => ({
    id: t.id,
    title: t.title,
    priority: t.priority ?? 3,
    due_date: t.due_date ?? null,
    is_next: t.is_next === true,
    overdue: t.due_date !== day,
  }));
}
