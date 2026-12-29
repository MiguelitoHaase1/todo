import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { askable, readWho, whoPrompt } from "./card-who.mjs";

const cards = [{ id: "u1", title: "Buy a drill", description: null }, { id: "u2", title: "Coffee with Anna", description: "She is back\n\nin January" }, { id: "u3", title: "Build a page" }];

describe("who does it: the answer", () => {
  it("takes the three kinds", () => {
    assert.deepEqual(readWho('```json\n{"1":"prep","2":"me","3":"ai"}\n```', cards), [["u1", "prep"], ["u2", "me"], ["u3", "ai"]]);
  });
  it("leaves out what it can't use: a wrong colour is worse than none for a minute", () => {
    assert.deepEqual(readWho('{"1":"robot","2":"me","9":"ai"}', cards), [["u2", "me"]]);
  });
  it("a card it skipped rests, and doesn't hold up the others", () => { assert.deepEqual(askable(cards, ["u1"]).map((c) => c.id), ["u2", "u3"]); });
  it("throws when nothing is usable, so the job rests instead of asking every minute", () => {
    assert.throws(() => readWho("Sorry", cards));
    assert.throws(() => readWho('{"1":"robot"}', cards));
  });
});

describe("who does it: the question", () => {
  it("has each card with the start of its notes on one line, and the ones he corrected", () => {
    const p = whoPrompt(cards, [{ title: "Call the plumber", who: "me" }]);
    assert.ok(p.includes("1. Buy a drill\n"));
    assert.ok(p.includes("2. Coffee with Anna — She is back in January"));
    assert.ok(p.includes("Call the plumber → me"));
  });
  it("leaves the corrections out while there are none", () => { assert.ok(!whoPrompt(cards, []).includes("He set these himself")); });
  it("runs from the job that already runs every minute", () => { assert.match(readFileSync(new URL("./card-topics.sh", import.meta.url), "utf8"), /card-who\.mjs/); });
});
