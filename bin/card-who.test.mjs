import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { askable, readWho, whoPrompt } from "./card-who.mjs";

const cards = [{ id: "u1", title: "Buy a drill", description: null }, { id: "u2", title: "Coffee with Anna", description: "She is back\n\nin January" }, { id: "u3", title: "Build a page" }];

describe("who does it: the answer", () => {
  it("takes the three kinds", () => {
    assert.deepEqual(readWho('```json\n{"1":{"who":"prep","ai":"Compare three drills","you":"Buy one"},"2":{"who":"me"},"3":{"who":"ai","ai":"Build the page"}}\n```', cards), [
      { id: "u1", who: "prep", ai_step: "Compare three drills", your_step: "Buy one" },
      { id: "u2", who: "me", ai_step: null, your_step: null },
      { id: "u3", who: "ai", ai_step: "Build the page", your_step: null }]);
  });
  it("no first step means the card is his", () => {
    assert.equal(readWho('{"1":{"who":"prep","ai":" ","you":"Buy one"}}', cards)[0].who, "me");
  });
  it("a card that is settled keeps its kind and only gets the steps", () => {
    const settled = [{ ...cards[0], who: "prep", who_fixed: true }, { ...cards[1], who: "ai", who_tried: true }];
    assert.deepEqual(readWho('{"1":{"who":"me","ai":"Compare drills","you":"Buy one"},"2":{"who":"me"}}', settled),
      [{ id: "u1", who: "prep", ai_step: "Compare drills", your_step: "Buy one" }, { id: "u2", who: "ai", ai_step: "", your_step: null }]);
    assert.equal(readWho('{"1":{"who":"me"}}', settled.slice(0, 1)).length, 1, "alone and without a step: saved, not a failure that stops the job");
    assert.ok(whoPrompt(settled, []).includes("1. [settled: prep] Buy a drill"));
  });
  it("leaves out what it can't use: a wrong colour is worse than none for a minute", () => {
    assert.deepEqual(readWho('{"1":{"who":"robot","ai":"x"},"2":{"who":"me"},"9":{"who":"ai","ai":"x"}}', cards).map((r) => r.id), ["u2"]);
  });
  it("a card it skipped rests, and doesn't hold up the others", () => { assert.deepEqual(askable(cards, ["u1"]).map((c) => c.id), ["u2", "u3"]); });
  it("throws when nothing is usable, so the job rests instead of asking every minute", () => {
    assert.throws(() => readWho("Sorry", cards));
    assert.throws(() => readWho('{"1":{"who":"robot"}}', cards));
  });
});

describe("who does it: the question", () => {
  it("has each card with the start of its notes on one line, and the ones he corrected", () => {
    const p = whoPrompt(cards, [{ title: "Call the plumber", who: "me" }]);
    assert.ok(p.includes("1. Buy a drill\n"));
    assert.ok(p.includes("2. Coffee with Anna — She is back in January"));
    assert.ok(p.includes("Call the plumber → me"));
  });
  it("leaves the corrections out while there are none", () => { assert.ok(!whoPrompt(cards, []).includes("These are settled")); });
  it("runs from the job that already runs every minute", () => { assert.match(readFileSync(new URL("./card-topics.sh", import.meta.url), "utf8"), /card-who\.mjs/); });
});
