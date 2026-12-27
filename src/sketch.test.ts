import { describe as suite, it } from "node:test";
import assert from "node:assert/strict";
import { parseAt } from "./commands/sketch.ts";
import { changeNote, describe, findItem, makeNote, placeNote, readItems, sketchInfo, type El } from "./sketch.ts";

let n = 0;
const el = (type: string, x: number, y: number, width: number, height: number, more: Partial<El> = {}): El =>
  ({ id: `${type}-${++n}`, type, x, y, width, height, version: 1, versionNonce: 1, index: `a${n}`, groupIds: [], ...more });
const stroke = (x: number, y: number, points: [number, number][] = [[0, 0], [10, 10]], more: Partial<El> = {}) => el("freedraw", x, y, 10, 10, { points, ...more });

suite("reading a sketch", () => {
  it("gives text, what is inside what, and what arrows connect", () => {
    const box = el("rectangle", 0, 0, 200, 100, { id: "boxbox1" });
    const label = el("text", 50, 40, 60, 20, { text: "Pay\nment", originalText: "Payment", containerId: "boxbox1" });
    const loose = el("text", 400, 40, 60, 20, { id: "loose12", text: "Bank" });
    const arrow = el("arrow", 200, 50, 200, 0, { id: "arrow12", points: [[0, 0], [200, 0]], startBinding: { elementId: "boxbox1" }, endBinding: { elementId: "loose12" }, endArrowhead: "arrow" });
    const small = el("ellipse", 10, 10, 20, 20, { id: "small12" });
    const items = readItems([box, label, loose, arrow, small]);
    assert.equal(items.length, 4); // the label belongs to its box
    assert.equal(findItem(items, "boxbox1").text, "Payment");
    assert.equal(findItem(items, "small12").inside, "boxbox1");
    assert.deepEqual([findItem(items, "arrow12").from, findItem(items, "arrow12").to], ["boxbox1", "loose12"]);
    assert.match(describe(items), /connects: \[boxbox\] "Payment" -> \[loose1\] "Bank"$/m);
  });

  it("an arrow that isn't attached says its ends are a guess, and a head at the start turns it round", () => {
    const a = el("rectangle", 0, 0, 100, 100), b = el("rectangle", 300, 0, 100, 100);
    const arrow = el("arrow", 110, 50, 180, 0, { points: [[0, 0], [180, 0]], startArrowhead: "arrow", endArrowhead: null });
    const got = findItem(readItems([a, b, arrow]), arrow.id);
    assert.deepEqual([got.from, got.to, got.guessed_ends], [b.id, a.id, true]);
  });

  it("never guesses that an arrow goes from a thing to itself", () => {
    const got = readItems([el("text", 0, 0, 100, 40, { text: "a" }), el("arrow", 105, 20, 25, 0, { points: [[0, 0], [25, 0]] })]).find((i) => i.kind === "arrow")!;
    assert.deepEqual([!!got.from, got.to], [true, undefined]);
  });

  it("strokes that lie together are one piece of handwriting, a circle around them is a shape", () => {
    const ring = stroke(-50, -50, Array.from({ length: 30 }, (_, i) => [150 + 150 * Math.cos(i / 4.7), 150 + 150 * Math.sin(i / 4.7)] as [number, number]));
    const items = readItems([stroke(60, 60), stroke(80, 60), stroke(900, 60), ring]);
    assert.deepEqual(items.map((i) => i.kind).sort(), ["hand-drawn loop", "handwriting", "handwriting"]);
    const word = items.find((i) => i.strokes === 2)!;
    assert.equal(word.inside, ring.id);
  });

  it("names groups, and leaves out what he removed", () => {
    const items = readItems([el("text", 0, 0, 10, 10, { text: "a", groupIds: ["g"] }), el("text", 500, 0, 10, 10, { text: "b", groupIds: ["g"] }), el("text", 0, 500, 10, 10, { isDeleted: true })]);
    assert.deepEqual(items.map((i) => i.group), ["group 1", "group 1"]);
  });

  it("a stroke with very many points doesn't break it", () => {
    const long = Array.from({ length: 200_000 }, (_, i) => [i / 1000, 0] as [number, number]);
    assert.equal(readItems([stroke(0, 0, long)]).length, 1);
  });
});

suite("an agent's note", () => {
  const his = [el("rectangle", 0, 0, 200, 100, { id: "his-box-1" }), stroke(300, 0)];

  it("is signed, in the agents' colour, on top, and next to the item without covering anything", () => {
    const note = makeNote(his, { say: "Is this the bank or the shop?", agent: "PA", kind: "question", near: "his-box-1" });
    assert.equal(note.length, 2);
    assert.ok(note.every((e) => e.customData?.agent === "PA" && e.strokeColor === "#6741d9" && e.index! > his.at(-1)!.index!));
    assert.match(note[1]!.text!, /^PA asks:\nIs this the bank/);
    const [frame] = note as [El];
    for (const h of his) assert.ok(frame.x >= h.x + h.width || frame.x + frame.width <= h.x || frame.y >= h.y + h.height || frame.y + frame.height <= h.y);
    const read = readItems([...his, ...note]).find((i) => i.kind === "agent question")!;
    assert.equal(read.by, "PA");
  });

  it("goes below everything when no place is given, and to 0,0 on an empty board", () => {
    assert.deepEqual(placeNote({ width: 10, height: 10 }, []), { x: 0, y: 0 });
    assert.deepEqual(placeNote({ width: 10, height: 10 }, [{ x: 5, y: 0, width: 10, height: 100 }]), { x: 5, y: 140 });
  });

  it("can be moved and reworded by an agent, both parts together", () => {
    const note = makeNote(his, { say: "One", agent: "PA", at: { x: 500, y: 500 } });
    const moved = changeNote([...his, ...note], note[1]!.id, { say: "Two words", agent: "Claude", at: { x: 600, y: 400 } });
    assert.deepEqual([moved[0]!.x, moved[0]!.y, moved[1]!.x, moved[1]!.y], [600, 400, 612, 412]);
    assert.ok(moved.every((e) => e.version === 2));
    assert.equal(moved[1]!.text, "Claude notes:\nTwo words");
  });

  it("never touches Michael's items, nor a note he wrote in", () => {
    assert.throws(() => changeNote(his, "his-box-1", { agent: "PA", at: { x: 0, y: 0 } }), /Michael's/);
    const note = makeNote(his, { say: "One", agent: "PA" });
    note[1]!.customData = { was_agent: "PA" };
    assert.throws(() => changeNote([...his, ...note], note[1]!.id, { agent: "PA", say: "Mine" }), /Michael's/);
  });

  it("wraps long words and refuses a note that is empty or too long", () => {
    const [, text] = makeNote([], { say: "x".repeat(100), agent: "PA" });
    assert.ok(text!.text!.split("\n").every((l) => l.length <= 34));
    assert.throws(() => makeNote([], { say: "  ", agent: "PA" }), /empty/);
    assert.throws(() => makeNote([], { say: "x".repeat(601), agent: "PA" }), /600/);
  });
});

suite("telling an agent there is a sketch", () => {
  const tab = { id: "t1", name: "Sketch", items: 3, updated_by: "Michael", updated_at: "2026-12-27T10:00:00Z" };
  const db = (tabs: unknown[], open: unknown[]) => (async (table: string) => (table === "sketch_tabs" ? tabs : open)) as never;
  it("says how to look, and that a continuation belongs in the drawing", async () => {
    const info = await sketchInfo("t1", db([tab], []));
    assert.ok(info && !("warning" in info));
    assert.match(info.look, /td sketch t1/);
    assert.match(info.look, /not in a separate document/);
    assert.equal(info.proposal, undefined);
  });
  it("says that he asked for changes, in his words", async () => {
    const info = await sketchInfo("t1", db([tab], [{ id: "p", agent: "PA", asked_at: "now", feedback: "Rounder" }]));
    assert.ok(info && !("warning" in info));
    assert.deepEqual(info.proposal, { id: "p", by: "PA", state: "he asked for changes: make a new round", his_words: "Rounder" });
  });
  it("is null without one, and a warning when it can't tell", async () => {
    assert.equal(await sketchInfo("t1", db([], [])), null);
    assert.equal(await sketchInfo("t1", db([{ ...tab, items: 0 }], [])), null);
    assert.deepEqual(await sketchInfo("t1", (async () => { throw new Error("down"); }) as never), { warning: "Couldn't see whether this card has a sketch: down" });
  });
});

suite("--at", () => {
  it("reads two numbers and nothing else", () => {
    assert.deepEqual(parseAt("-40, 12.5"), { x: -40, y: 12.5 });
    assert.throws(() => parseAt("12"), /two numbers/);
  });
});
