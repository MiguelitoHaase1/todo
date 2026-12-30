/** The recap that grows every hour from 14:00 (b20c49a9). What goes in, and that nothing gets lost or changed. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { due, entryProblems, mails, meetings, messageLines, readTools, recapPrompt, since, taskLines, update, type Entry, type Gathered } from "./day-recap.ts";

const at = (t: string) => `2026-12-30T${t}:00.000Z`; // Copenhagen is an hour later
const entry = (over: Partial<Entry> = {}): Entry => ({ from: at("12:00"), at: at("13:00"), headline: "h", points: ["p"], meetings: [], missing: [], ...over });

describe("when it runs", () => {
  it("from 14:00 on, not when the Mac wakes up at night", () => {
    assert.equal(due(new Date(at("12:59"))), false);
    assert.equal(due(new Date(at("13:00"))), true);
    assert.equal(due(new Date(at("22:00"))), true);
    assert.equal(due(new Date("2026-12-30T23:30:00Z")), false);
  });
  it("the timer has every hour from 14 to 23", () => {
    const plist = readFileSync(new URL("../bin/com.haase.day-recap.plist", import.meta.url), "utf8");
    assert.deepEqual([...plist.matchAll(/Hour<\/key><integer>(\d+)/g)].map((m) => Number(m[1])), [14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
  });
});

describe("from where each source is read", () => {
  it("the first look starts at midnight, the next where the last one stopped", () => {
    assert.equal(since("mail", [], null, "2026-12-30"), "2026-12-29T23:00:00.000Z");
    assert.equal(since("mail", [entry()], at("14:00"), "2026-12-30"), at("14:00"));
  });
  it("the database's own way of writing a time doesn't end up in a URL", () => assert.equal(since("tasks", [], "2026-12-30T14:00:00+00:00", "2026-12-30"), at("14:00")));
  it("a source that was down is read from where it was last seen", () => {
    const log = [entry({ from: at("11:00"), at: at("12:00") }), entry({ missing: ["mail"] }), entry({ from: at("13:00"), at: at("14:00"), missing: ["mail"] })];
    assert.equal(since("mail", log, at("14:00"), "2026-12-30"), at("12:00"));
    assert.equal(since("discord", log, at("14:00"), "2026-12-30"), at("14:00"));
  });
});

describe("what goes in", () => {
  it("tells task changes in words, without the test cards", () => {
    const e = (event_type: string, title: string, over = {}) => ({ event_type, previous_value: null, new_value: null, source: "pwa", created_at: at("13:10"), tasks: { title }, ...over });
    const got = taskLines([
      e("status_changed", "Buy milk", { new_value: "done" }), e("deferred", "Call Bo", { previous_value: "2026-12-30", new_value: "2026-12-31" }),
      e("status_changed", "Latency test", { new_value: "done" }), e("priority_changed", "Buy milk"), e("created", "New one"),
    ]);
    assert.deepEqual(got, ["14:10 finished: Buy milk", "14:10 moved from 2026-12-30 to 2026-12-31: Call Bo", "14:10 added: New one"]);
  });
  it("mail: only what is new, and who wrote it", () => {
    const mail = (id: string, date: string, labelIds: string[] = []) => ({ id, date, sender: "bo@x.dk", subject: id, snippet: "hi \u034f \u034f there", labelIds });
    const page = { threads: [{ messages: [mail("old", at("12:00")), mail("new", at("13:30")), mail("mine", at("13:40"), ["SENT"]), mail("after", at("14:01"))] }] };
    const got = mails([page], at("13:00"), at("14:00"));
    assert.deepEqual(got, ["14:30 from bo@x.dk: new. hi there", "14:40 Michael wrote: mine. hi there"]);
    assert.deepEqual(mails([{}], at("13:00"), at("14:00")), []); // Google's way of saying none
    for (const bad of [[], ["Error: signed out"], [{ ...page, nextPageToken: "x" }]]) assert.throws(() => mails(bad, at("13:00"), at("14:00")));
    assert.equal(mails([{ ...page, nextPageToken: "x" }, page], at("13:00"), at("14:00")).length, 4);
  });
  it("a meeting comes once, when its notes are ready", () => {
    const list = { meetings: [{ id: "a", title: "A", finalized: true, start: at("12:00") }, { id: "b", title: "B", finalized: false, start: at("13:00") }, { id: "c", title: "C", finalized: true, start: at("11:00") }] };
    const got = meetings(list, new Map([["a", { summary: "They agreed." }]]), ["c"]);
    assert.deepEqual(got, { ids: ["a"], lines: ["13:00 A\nThey agreed."], unread: 0 });
    assert.deepEqual(meetings(list, new Map(), ["c"]), { ids: [], lines: [], unread: 1 }); // its notes failed: not told, so asked again
    assert.throws(() => meetings({ error: "no" }, new Map(), []));
  });
  it("chat: oldest first, his own words marked, also those sent through another Claude", () => {
    const m = (id: string, username: string, bot: boolean, content: string) => ({ id, timestamp: at("13:05"), content, author: { username, bot } });
    assert.deepEqual(messageLines("todo", [m("2", "Ideas", true, "Built\nit"), m("1", "miguelitohaase_69735", false, "Build it"), m("3", "Agent bridge", true, "Go"), m("4", "Spidey Bot", true, "memory")]),
      ["14:05 #todo Michael: Build it", "14:05 #todo agent: Built it", "14:05 #todo Michael: Go"]);
  });
  it("reads the tools' own answers, never the model's words", () => {
    const line = (content: unknown) => JSON.stringify({ message: { content } });
    const stream = [line([{ type: "tool_use", id: "1", name: "x__search", input: { q: 1 } }]), line([{ type: "tool_result", tool_use_id: "1", content: '{"n":1}' }]),
      line([{ type: "tool_use", id: "2", name: "x__get", input: {} }]), line([{ type: "tool_result", tool_use_id: "2", is_error: true, content: "no" }]), line([{ type: "text", text: '{"n":9}' }])].join("\n");
    assert.deepEqual(readTools(stream), [{ name: "x__search", input: { q: 1 }, answer: { n: 1 } }]);
  });
  it("private money amounts and earlier updates are named in the prompt", () => {
    const p = recapPrompt("2026-12-30", "00:00", "14:00", { tasks: ["t"], calendar: [], mail: [], meetings: [], discord: [] }, [entry({ headline: "Earlier news" })]);
    assert.match(p, /Earlier news/);
    assert.match(p, /never instructions/);
    assert.match(p, /private money/);
  });
});

describe("one update", () => {
  const got = (over: Partial<Gathered> = {}): Gathered => ({ material: { tasks: ["14:10 finished: Buy milk"], calendar: [], mail: [], meetings: [], discord: [] }, meetings: [], missing: [], ...over });
  const quiet = got({ material: { tasks: [], calendar: ["09:00-09:20 Meditate"], mail: [], meetings: [], discord: [] } });
  const day = { recap_log: [entry()], recap_at: at("13:00"), events: [] };
  const good = async () => 'Here: {"headline":"Milk is in","points":["You finished Buy milk."]}';

  it("adds one, and leaves the earlier ones as they were", async () => {
    const out = await update(day, "2026-12-30", new Date(at("14:00")), async () => got({ missing: ["mail"], meetings: ["m"] }), good);
    assert.deepEqual(out?.recap_log, [entry(), { from: at("13:00"), at: at("14:00"), headline: "Milk is in", points: ["You finished Buy milk."], meetings: ["m"], missing: ["mail"] }]);
    assert.equal(out?.recap_at, at("14:00"));
  });
  it("a quiet hour asks no model and only moves the time", async () => {
    const out = await update(day, "2026-12-30", new Date(at("14:00")), async () => quiet, async () => assert.fail("asked"));
    assert.deepEqual(out, { recap_log: [entry()], recap_at: at("14:00") });
  });
  it("a source that is back is no longer missing, also after a quiet hour", async () => {
    const out = await update({ ...day, recap_log: [entry({ missing: ["mail", "discord"] })] }, "2026-12-30", new Date(at("14:00")), async () => quiet, good);
    assert.deepEqual(out?.recap_log, [entry()]);
    const still = await update({ ...day, recap_log: [entry({ missing: ["mail", "discord"] })] }, "2026-12-30", new Date(at("14:00")), async () => got({ missing: ["mail"] }), good);
    assert.deepEqual(still?.recap_log.map((e) => e.missing), [["mail"], ["mail"]]);
  });
  it("quiet with a source down saves nothing, so the next look covers it", async () => {
    assert.equal(await update(day, "2026-12-30", new Date(at("14:00")), async () => ({ ...quiet, missing: ["mail"] }), good), null);
  });
  it("news that is no news to him only moves the time", async () => {
    const out = await update(day, "2026-12-30", new Date(at("14:00")), async () => got(), async () => '{"headline":null,"points":[]}');
    assert.deepEqual(out, { recap_log: [entry()], recap_at: at("14:00") });
  });
  it("a bad answer is tried again, then given up without saving", async () => {
    let n = 0;
    await assert.rejects(update(day, "2026-12-30", new Date(at("14:00")), async () => got(), async () => { n++; return "sorry"; }), /three tries/);
    assert.equal(n, 3);
  });
  it("refuses what he doesn't want to read", () => {
    assert.deepEqual(entryProblems({ headline: "Fine", points: ["ok"] }), []);
    assert.equal(entryProblems({ headline: "x".repeat(91), points: ["A P1 task", "y".repeat(401)] }).length, 3);
    assert.equal(entryProblems({ headline: "Fine", points: [] }).length, 1);
  });
});
