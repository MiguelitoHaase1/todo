/** Agents on the board (84430bc4): the parts that run outside the database. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JOBS, checkJob, checkLesson, checkLinks, learnedFor, onStrand, toStrand } from "./agent.ts";
import { parseChanges, parseLink } from "./commands/agent.ts";

describe("links on agent work", () => {
  it("splits Label=URL at the URL, so a query string survives", () => {
    assert.deepEqual(parseLink("Draft=https://x.dev/a?b=c"), { label: "Draft", url: "https://x.dev/a?b=c" });
    assert.deepEqual(parseLink("https://x.dev/a?u=https://y.dev"), { label: "", url: "https://x.dev/a?u=https://y.dev" });
  });
  it("names a bare link after its site", () => {
    assert.deepEqual(checkLinks([parseLink("https://claude.ai/artifact/1")]), [{ label: "claude.ai", url: "https://claude.ai/artifact/1" }]);
  });
  it("refuses anything that isn't a web link", () => {
    assert.throws(() => checkLinks([{ label: "x", url: "javascript:alert(1)" }]), /http/);
  });
});

describe("changes from flags", () => {
  it("maps flags to task fields and clears with an empty string", () => {
    assert.deepEqual(parseChanges({ due: "", priority: "1", status: "done" }), { due_date: null, priority: 1, status: "done" });
  });
  it("leaves out what wasn't given, and refuses nonsense", () => {
    assert.deepEqual(parseChanges({}), {});
    assert.throws(() => parseChanges({ due: "friday" }), /Invalid date/);
    assert.throws(() => parseChanges({ priority: "5" }), /Invalid priority/);
  });
});

describe("threads on a card (9ef54b09)", () => {
  it("passes on the thread, where it grew from, and what only he can do", () => {
    assert.deepEqual(toStrand({ thread: " Prices ", from: "Plan", needs: "Pick one" }), { p_thread: "Prices", p_from: "Plan", p_needs: "Pick one" });
  });
  it("is nothing when nothing was said, so the database picks the thread", () => {
    assert.equal(toStrand({}), null);
    assert.equal(toStrand({ thread: "  " }), null);
  });
  it("refuses a name that doesn't fit on the card, and a need that is a whole mail", () => {
    assert.throws(() => toStrand({ thread: "x".repeat(41) }), /40/);
    assert.throws(() => toStrand({ needs: "x".repeat(301) }), /300/);
  });
});

describe("onStrand (9ef54b09)", () => {
  const row = { id: "a" } as never;
  it("a wrong --from still puts the work in its thread, and says so", async () => {
    const calls: unknown[] = [];
    const rpc = async (_: string, args: Record<string, unknown>) => { calls.push(args.p_from); if (args.p_from) throw new Error("no thread Plan"); return { id: "a", thread: "Prices" }; };
    const out = await onStrand(row, { p_thread: "Prices", p_from: "Plan", p_needs: null }, rpc as never);
    assert.deepEqual(calls, ["Plan", null]);
    assert.equal(out.thread, "Prices");
    assert.match(out.warning ?? "", /no thread Plan/);
  });
  it("the change is saved already, so a failure is a warning and not an error", async () => {
    const out = await onStrand(row, { p_thread: "Prices", p_from: null, p_needs: null }, (async () => { throw new Error("offline"); }) as never);
    assert.equal(out.id, "a");
    assert.match(out.warning ?? "", /saved.*offline/i);
  });
});

describe("what an agent gets handed (c3e49aae)", () => {
  const learned = { lessons: ["Mails: one page"], his_answers: [] };
  it("asks with the card and who is working", async () => {
    const calls: unknown[] = [];
    const out = await learnedFor("card-1", "#todo", (async (fn: string, args: unknown) => { calls.push([fn, args]); return learned; }) as never);
    assert.deepEqual(calls, [["agent_learned", { p_task_id: "card-1", p_agent: "#todo" }]]);
    assert.deepEqual(out, learned);
  });
  it("a failure says so and never stops the work", async () => {
    const out = await learnedFor("card-1", "#todo", (async () => { throw new Error("offline"); }) as never);
    assert.match((out as { warning: string }).warning, /offline/);
  });
  it("a lesson is one sentence with his words behind it, and not one he has or dropped", () => {
    assert.throws(() => checkLesson("", "x", []), /lesson/);
    assert.throws(() => checkLesson("Short mails", " ", []), /evidence/);
    assert.throws(() => checkLesson("x".repeat(201), "x", []), /200/);
    assert.throws(() => checkLesson("short mails ", "x", [{ lesson: "Short mails", status: "new" }]), /already/);
    assert.throws(() => checkLesson("Short mails", "x", [{ lesson: "Short mails", status: "dropped" }]), /dropped/);
    assert.deepEqual(checkLesson(" Short mails ", " He said so ", []), { lesson: "Short mails", evidence: "He said so" });
  });
});

describe("offering work he didn't ask for (f82141de)", () => {
  it("knows the kinds of job, and nothing that reaches someone else is one", () => {
    assert.deepEqual([...JOBS], ["research", "comparison", "draft", "check", "plan"]);
    assert.equal(checkJob(" Draft "), "draft");
    for (const bad of ["send", "book", "", undefined]) assert.throws(() => checkJob(bad), /research, comparison, draft, check or plan/);
  });
});
