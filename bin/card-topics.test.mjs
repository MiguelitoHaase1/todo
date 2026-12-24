import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readAnswer, sortPrompt, TOPICS } from "./card-topics.mjs";

const cards = [{ id: "u1", title: "Buy a drill" }, { id: "u2", title: "Coffee with Anna" }, { id: "u3", title: "???" }];

describe("the sorter's answer", () => {
  it("takes known topics, and a new one inside a known area", () => {
    const got = readAnswer('```json\n{"1":"Home & money / Tools","2":"People / Meet","3":"Agents & tools / Setup"}\n```', cards);
    assert.deepEqual(got, [["u1", "Home & money / Tools"], ["u2", "People / Meet"], ["u3", "Agents & tools / Setup"]]);
  });
  it("puts what it can't use under Other, so no card is asked about for ever", () => {
    const got = readAnswer('{"1":"Hacking / Now","2":"People / Meet","9":"People / Meet"}', cards);
    assert.deepEqual(got, [["u1", "Other / Loose"], ["u2", "People / Meet"], ["u3", "Other / Loose"]]);
  });
  it("throws when there is no answer at all, so nothing is saved", () => {
    assert.throws(() => readAnswer("Sorry, I can't", cards));
    assert.throws(() => readAnswer("{}", cards));
  });
});

describe("the question", () => {
  it("shows how his cards are sorted now, his own moves included", () => {
    const p = sortPrompt(cards, [{ title: "Call the plumber", topic: "Home & money / House" }]);
    assert.ok(p.includes("Call the plumber → Home & money / House"));
    assert.ok(p.includes("1. Buy a drill"));
    for (const t of TOPICS) assert.ok(p.includes(t));
  });
});
