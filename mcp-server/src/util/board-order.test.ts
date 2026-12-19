/**
 * td_top picks the iPhone widget's three cards (hypothesis 1c35fbb3).
 * Michael: "the top three to-dos are for the day, right?" Yes: the first
 * three cards of today's column, in the order the board shows them.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { orderColumn, topForDay } from "./board-order.ts";

const NOW = new Date("2026-12-19T10:00:00Z");
const card = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: id,
  status: "open",
  priority: 3,
  due_date: "2026-12-19",
  created_at: "2026-12-01T00:00:00Z",
  sort_order: null,
  is_next: false,
  snoozed_until: null,
  ...extra,
});

describe("orderColumn, the board's order", () => {
  it("puts higher priority first, oldest first within a priority", () => {
    const out = orderColumn([
      card("p3"),
      card("p1-new", { priority: 1, created_at: "2026-12-10T00:00:00Z" }),
      card("p1-old", { priority: 1, created_at: "2026-12-02T00:00:00Z" }),
    ]);
    assert.deepEqual(out.map(t => t.id), ["p1-old", "p1-new", "p3"]);
  });

  it("keeps cards he placed by hand in his order", () => {
    const out = orderColumn([
      card("a", { priority: 0, sort_order: 2000 }),
      card("b", { priority: 4, sort_order: 1000 }),
    ]);
    assert.deepEqual(out.map(t => t.id), ["b", "a"]);
  });

  it("puts the next card first", () => {
    const out = orderColumn([card("a", { priority: 0 }), card("n", { priority: 4, is_next: true })]);
    assert.deepEqual(out.map(t => t.id), ["n", "a"]);
  });
});

describe("topForDay, the widget's three", () => {
  it("takes the first three of today's column", () => {
    const tasks = ["a", "b", "c", "d"].map((id, i) => card(id, { sort_order: (i + 1) * 1000 }));
    assert.deepEqual(topForDay(tasks, "2026-12-19", NOW, 3).map(t => t.id), ["a", "b", "c"]);
  });

  it("skips done cards and other days", () => {
    const tasks = [
      card("done", { status: "done" }),
      card("tomorrow", { due_date: "2026-12-20" }),
      card("today"),
    ];
    assert.deepEqual(topForDay(tasks, "2026-12-19", NOW, 3).map(t => t.id), ["today"]);
  });

  it("skips a card snoozed until later, and keeps one whose snooze ran out", () => {
    const tasks = [
      card("snoozed", { snoozed_until: "2026-12-19T15:00:00Z" }),
      card("woke", { snoozed_until: "2026-12-19T08:00:00Z" }),
    ];
    assert.deepEqual(topForDay(tasks, "2026-12-19", NOW, 3).map(t => t.id), ["woke"]);
  });

  it("fills with overdue cards when today has fewer than three, today first", () => {
    const tasks = [
      card("today"),
      card("late-p3", { due_date: "2026-12-17" }),
      card("late-p1", { due_date: "2026-12-18", priority: 1 }),
      card("late-p4", { due_date: "2026-12-10", priority: 4 }),
    ];
    const out = topForDay(tasks, "2026-12-19", NOW, 3);
    assert.deepEqual(out.map(t => t.id), ["today", "late-p1", "late-p3"]);
    assert.equal(out[1].overdue, true);
    assert.equal(out[0].overdue, false);
  });

  it("returns only the fields the widget shows", () => {
    const [t] = topForDay([card("a", { description: "long text", notes: "private" })], "2026-12-19", NOW, 3);
    assert.deepEqual(Object.keys(t).sort(), ["due_date", "id", "is_next", "overdue", "priority", "title"]);
  });
});
