import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { whoUpdates } from "./edit.ts";

describe("td edit --who", () => {
  it("sets who does it, and pins it so the sorter keeps off", () => { assert.deepEqual(whoUpdates("ai", { who: "me", who_fixed: false }), { who: "ai", who_fixed: true }); });
  it("pins a guess he agrees with", () => { assert.deepEqual(whoUpdates("me", { who: "me", who_fixed: false }), { who: "me", who_fixed: true }); });
  it("empty hands it back to the sorter", () => { assert.deepEqual(whoUpdates("", { who: "me", who_fixed: true }), { who: null, who_fixed: false }); });
  it("changes nothing when it isn't given, or is already so", () => {
    assert.deepEqual(whoUpdates(undefined, { who: "me", who_fixed: false }), {});
    assert.deepEqual(whoUpdates("me", { who: "me", who_fixed: true }), {});
  });
});
