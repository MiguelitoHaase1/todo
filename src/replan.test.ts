import { it } from "node:test";
import assert from "node:assert/strict";
import { doneSlots, newPlan, readJson, replanPrompt, type Current, type Proposal } from "./replan.ts";
import type { Answer, BrewSlot } from "./brew.ts";

const open = ["a", "b", "c"].map((id) => ({ id, title: `Task ${id}`, due_date: "2026-12-23" }));
const slot = (start: string, end: string, id: string, main = false): BrewSlot => ({ start, end, main, options: [{ task_id: id, why: "Because." }] });
const brief = { goal: "A calm day", about: "Nothing is booked but lunch.", left_out: "The rest can wait.", headline: "A calm day" };
const now: Current = { planned_at: "x", brief, events: [{ title: "Lunch", start: "12:00", end: "13:00", kind: "fixed" }], slots: [slot("09:00", "10:00", "z", true), slot("10:00", "11:00", "a")] };
const good: Proposal = { reply: "Moved it.", brief, slots: [slot("14:00", "15:00", "a", true)] };

it("keeps the calendar and what is done, and takes the rest from the proposal", () => {
  const { plan, problems } = newPlan(good, now, [now.slots[0]], open, "13:30", "2026-12-23");
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.events, now.events);
  assert.deepEqual(plan.slots.map((s) => [s.start, s.main]), [["09:00", false], ["14:00", true]]);
  assert.equal(plan.slots[1].options[0].title, "Task a");
});
it("refuses a slot in the past, over something done, or over the calendar", () => {
  assert.match(newPlan(good, now, [], open, "14:30", "2026-12-23").problems.join(), /it is 14:30 already/);
  assert.match(newPlan({ ...good, slots: [slot("09:30", "09:50", "a", true)] }, now, [now.slots[0]], open, null, "2026-12-23").problems.join(), /already done/);
  assert.match(newPlan({ ...good, slots: [slot("12:30", "13:30", "a", true)] }, now, [], open, null, "2026-12-23").problems.join(), /Lunch/);
});
it("the top of the page follows the new plan, and never names a P", () => {
  const p = { ...good, brief: { ...brief, goal: "Pack" } };
  assert.equal(newPlan(p, now, [], open, null, "2026-12-23").plan.brief.goal, "Pack");
  assert.match(newPlan({ ...good, reply: "Moved your P1." }, now, [], open, null, "2026-12-23").problems.join(), /P-number|P0/);
});
it("frees a meeting he says is off, blocks a time he says he is busy", () => {
  const p = { ...good, slots: [slot("12:00", "13:00", "a", true)], not_happening: ["Lunch"], busy: [{ title: "Dentist", start: "15:00", end: "16:00" }] };
  const { plan, problems } = newPlan(p, now, [], open, null, "2026-12-23");
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.events, [{ title: "Dentist", start: "15:00", end: "16:00", kind: "routine" }]);
  assert.match(newPlan({ ...good, not_happening: ["Dinner"] }, now, [], open, null, "2026-12-23").problems.join(), /not in the calendar/);
});
it("an empty day is allowed, a missing plan or reply isn't", () => {
  assert.deepEqual(newPlan({ reply: "Free.", brief, slots: [] }, now, [], open, null, "2026-12-23").problems, []);
  assert.match(newPlan({ reply: "" } as Proposal, now, [], open, null, "2026-12-23").problems.join(), /slots is missing.*reply/);
});
it("a slot is done when the suggestion he saw is done", () => {
  const two = { start: "10:00", end: "11:00", options: [{ task_id: "a", why: "" }, { task_id: "b", why: "" }] };
  const no: Answer = { date: "d", task_id: "a", title: "", start: null, answer: "no", reason: null };
  assert.equal(doneSlots([two], [no], new Set(["b"])).length, 1);
  assert.equal(doneSlots([two], [], new Set(["b"])).length, 0);
});
it("reads a fenced answer", () => assert.equal(readJson('Here:\n```json\n{"reply":"x","slots":[]}\n```').reply, "x"));
it("says when the calendar is unknown", () => {
  const f = { id: "1", created_at: "", date: "2026-12-23", words: "too much" };
  assert.match(replanPrompt(f, { ...now, planned_at: null }, [], {}, null), /calendar is unknown/);
  assert.doesNotMatch(replanPrompt(f, now, [], {}, null), /calendar is unknown/);
});
