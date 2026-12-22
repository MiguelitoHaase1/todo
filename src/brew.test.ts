/** The morning brew's plan check (card 17d9b101). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planProblems, score, withTasks, type BrewPlan } from "./brew.ts";

const open = ["a", "b", "c"].map((id) => ({ id, title: `Task ${id}`, due_date: "2026-12-23" }));
const plan = (over: Partial<BrewPlan> = {}): BrewPlan => ({
  events: [{ title: "Lunch with Anna", start: "12:00", end: "13:00", kind: "fixed" }],
  slots: [{ start: "10:00", end: "11:00", main: true, options: [{ task_id: "a", why: "Due today" }, { task_id: "b", why: "Short" }] }],
  ...over,
});
const slot = (over: object) => plan({ slots: [{ ...plan().slots[0], ...over }] });

describe("a plan", () => {
  it("passes when it fits around the calendar", () => assert.deepEqual(planProblems(plan(), open), []));
  it("may touch a meeting, never overlap one", () => {
    assert.deepEqual(planProblems(slot({ start: "13:00", end: "14:00" }), open), []);
    assert.match(planProblems(slot({ start: "12:30", end: "14:00" }), open)[0], /overlaps/);
  });
  it("accepts two overlapping calendar events: that's his calendar", () => {
    const e = plan().events[0];
    assert.deepEqual(planProblems(plan({ events: [e, { ...e, title: "Tennis" }] }), open), []);
  });
  it("only suggests open tasks, each once", () => {
    assert.match(planProblems(slot({ options: [{ task_id: "z", why: "x" }] }), open)[0], /not an open task/);
    assert.match(planProblems(slot({ options: [{ task_id: "a", why: "x" }, { task_id: "a", why: "x" }] }), open)[0], /twice/);
  });
  it("has one main thing, four slots at most, and a short why", () => {
    assert.match(planProblems(slot({ main: false }), open)[0], /exactly one/);
    assert.match(planProblems(slot({ options: [{ task_id: "a", why: "" }] }), open)[0], /say why/);
    const many = ["06", "07", "08", "09", "10"].map((h) => ({ start: `${h}:00`, end: `${h}:30`, options: [] }));
    assert.ok(planProblems(plan({ slots: many }), open).some((p) => /4 is the most/.test(p)));
  });
  it("a day without suggestions is fine", () => assert.deepEqual(planProblems(plan({ slots: [] }), open), []));
  it("refuses a link that isn't https, and a lesson without evidence", () => {
    assert.match(planProblems(plan({ events: [{ ...plan().events[0], link: "javascript:1" }] }), open)[0], /https/);
    assert.match(planProblems(plan({ lesson: { lesson: "x", evidence: "" } }), open)[0], /evidence/);
  });
  it("takes the title and due date from the list", () => {
    assert.deepEqual(withTasks(plan(), open)[0].options[0], { task_id: "a", why: "Due today", title: "Task a", due: "2026-12-23" });
  });
});

it("counts yes and no by part of the day", () => {
  const a = (start: string, answer: "yes" | "no") => ({ date: "d", task_id: "a", title: "t", start, answer, reason: null });
  assert.deepEqual(score([a("09:00", "yes"), a("20:00", "no"), a("21:00", "no")]), {
    all: { yes: 1, no: 2 }, morning: { yes: 1, no: 0 }, evening: { yes: 0, no: 2 },
  });
});
