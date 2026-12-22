/** Agent work you can listen to (de8f61a1): what gets a listen, and what the voice reads. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pick, scriptPrompt, seconds, speakable, worthHearing } from "./card-audio.mjs";

const long = "x".repeat(300);
const row = (id, over = {}) => ({ id, task_id: "t", agent: "#todo", kind: "work", status: "ready", created_at: "2026-12-22T21:30:00Z", ...over });
const edit = (id, over = {}) => row(id, { kind: "did", status: "applied", previous: { description: "" }, changes: { description: long }, ...over });

describe("what gets a listen", () => {
  it("finished work and real text, not work in progress or a moved date", () => {
    assert.ok(worthHearing(row("a")));
    assert.ok(worthHearing(edit("a")));
    assert.ok(!worthHearing(row("a", { status: "working" })));
    assert.ok(!worthHearing(edit("a", { changes: { due_date: "2026-12-24" } })));
    assert.ok(!worthHearing(edit("a", { status: "undone" })));
  });
  it("counts what the agent added, not what was there", () => {
    assert.ok(!worthHearing(edit("a", { previous: { description: long }, changes: { description: `${long} ok` } })));
  });
  it("one listen when the agent writes on the card and then marks it ready", () => {
    const text = edit("text"), ready = row("ready", { created_at: "2026-12-22T21:31:00Z" });
    assert.equal(pick([text, ready], []).id, "ready");
    assert.equal(pick([text], [ready]), null);
    assert.equal(pick([edit("later", { created_at: "2026-12-22T22:30:00Z" })], [ready]).id, "later");
  });
  it("a script the agent wrote always goes first", () => {
    assert.equal(pick([row("a"), edit("b", { listen_script: "Hello" })], [row("c")]).id, "b");
  });
  it("nothing waiting is fine", () => assert.equal(pick([], []), null));
});

it("the voice gets no links or markdown", () => {
  assert.equal(speakable("**Done.** See [the doc](https://x.dev/a) or https://y.dev ."), "Done. See the doc or.");
});
it("the writer gets the end of the text, where the newest work is", () => {
  const p = scriptPrompt(row("a", { title: "Compared" }), { title: "Card", description: `old${"y".repeat(7000)}new` });
  assert.match(p, /new<\/text>/);
  assert.doesNotMatch(p, /<text>old/);
});
it("reads the length from afinfo", () => {
  assert.equal(seconds("estimated duration: 63.6 sec"), 64);
  assert.equal(seconds("nothing"), null);
});
