/** The morning brew's plan check (card 17d9b101). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planProblems, score, withTasks, type BrewPlan } from "./brew.ts";

const open = ["a", "b", "c"].map((id) => ({ id, title: `Task ${id}`, due_date: "2026-12-23" }));
const brief = { goal: "Be ready for Christmas", about: "It is the day before Christmas Eve.", left_out: "The rest can wait.", headline: "Last day before Christmas" };
const problemsOf = (p: BrewPlan) => planProblems(p, open, "2026-12-23");
const plan = (over: Partial<BrewPlan> = {}): BrewPlan => ({
  brief,
  events: [{ title: "Lunch with Anna", start: "12:00", end: "13:00", kind: "fixed" }],
  slots: [{ start: "10:00", end: "11:00", main: true, options: [{ task_id: "a", why: "Due today" }, { task_id: "b", why: "Short" }] }],
  ...over,
});
const slot = (over: object) => plan({ slots: [{ ...plan().slots[0], ...over }] });

describe("a plan", () => {
  it("passes when it fits around the calendar", () => assert.deepEqual(problemsOf(plan()), []));
  it("may touch a meeting, never overlap one", () => {
    assert.deepEqual(problemsOf(slot({ start: "13:00", end: "14:00" })), []);
    assert.match(problemsOf(slot({ start: "12:30", end: "14:00" }))[0], /overlaps/);
  });
  it("accepts two overlapping calendar events: that's his calendar", () => {
    const e = plan().events[0];
    assert.deepEqual(problemsOf(plan({ events: [e, { ...e, title: "Tennis" }] })), []);
  });
  it("only suggests open tasks, each once", () => {
    assert.match(problemsOf(slot({ options: [{ task_id: "z", why: "x" }] }))[0], /not an open task/);
    assert.match(problemsOf(slot({ options: [{ task_id: "a", why: "x" }, { task_id: "a", why: "x" }] }))[0], /twice/);
  });
  it("has one main thing, four slots at most, and a short why", () => {
    assert.match(problemsOf(slot({ main: false }))[0], /exactly one/);
    assert.match(problemsOf(slot({ options: [{ task_id: "a", why: "" }] }))[0], /say why/);
    const many = ["06", "07", "08", "09", "10"].map((h) => ({ start: `${h}:00`, end: `${h}:30`, options: [] }));
    assert.ok(problemsOf(plan({ slots: many })).some((p) => /4 is the most/.test(p)));
  });
  it("opens with the day's goal and what kind of day it is (23 Dec)", () => {
    assert.match(problemsOf(plan({ brief: undefined as never })).join(), /goal.*about/s);
    assert.match(problemsOf(plan({ brief: { ...brief, goal: "x".repeat(91) } }))[0], /goal/);
  });
  it("says why something due today isn't in the plan", () => {
    assert.match(problemsOf(plan({ brief: { ...brief, left_out: "" } }))[0], /left_out/);
    const later = open.map((t) => (t.id === "a" ? t : { ...t, due_date: "2026-12-24" }));
    assert.deepEqual(planProblems(plan({ brief: { ...brief, left_out: null } }), later, "2026-12-23"), []);
  });
  it("never says P1 or P2 to him", () => {
    assert.match(problemsOf(slot({ options: [{ task_id: "a", why: "P1 for today" }] }))[0], /P1/);
    assert.match(problemsOf(plan({ brief: { ...brief, left_out: "Only P4s." } }))[0], /P-number|P0/);
  });
  it("a day without suggestions is fine", () => assert.deepEqual(problemsOf(plan({ slots: [] })), []));
  it("refuses a link that isn't https, and a lesson without evidence", () => {
    assert.match(problemsOf(plan({ events: [{ ...plan().events[0], link: "javascript:1" }] }))[0], /https/);
    assert.match(problemsOf(plan({ lesson: { lesson: "x", evidence: "" } }))[0], /evidence/);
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
