import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { whoUpdates } from "./edit.ts";

describe("td edit --who", () => {
  it("sets who does it, and pins it so the sorter keeps off", () => { assert.deepEqual(whoUpdates("ai", { who: "me", who_fixed: false }), { who: "ai", who_fixed: true, who_tried: false }); });
  it("pins a guess he agrees with", () => { assert.deepEqual(whoUpdates("me", { who: "me", who_fixed: false }), { who: "me", who_fixed: true, who_tried: false }); });
  it("empty hands it back to the sorter", () => { assert.deepEqual(whoUpdates("", { who: "me", who_fixed: true }), { who: null, who_fixed: false, who_tried: false }); });
  it("an agent that did the work corrects a guess, without calling it his pick", () => {
    assert.deepEqual(whoUpdates("prep", { who: "ai", who_fixed: false }, true), { who: "prep", who_tried: true });
  });
  it("an agent never overrules his own pick", () => { assert.throws(() => whoUpdates("prep", { who: "ai", who_fixed: true }, true), /picked/); });
  it("changes nothing when it isn't given, or is already so", () => {
    assert.deepEqual(whoUpdates(undefined, { who: "me", who_fixed: false }), {});
    assert.deepEqual(whoUpdates("me", { who: "me", who_fixed: true }), {});
  });
});
