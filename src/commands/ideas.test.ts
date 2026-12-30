import { test } from "node:test";
import assert from "node:assert/strict";
import { formatIdea, ideasQuery } from "./ideas.ts";

test("ideas: newest 20 unless told otherwise", () => {
  assert.equal(ideasQuery([]), "status=eq.active&limit=20");
  assert.equal(ideasQuery(["5", "--json"]), "status=eq.active&limit=5");
  assert.equal(ideasQuery(["--since", "2026-12-30", "5"]), "status=eq.active&limit=5&created_at=gte.2026-12-29T23:00:00.000Z");
});

test("ideas: --since starts at Copenhagen midnight, summer and winter, and isn't cut at 20", () => {
  assert.equal(ideasQuery(["--since", "2026-12-30"]), "status=eq.active&limit=999&created_at=gte.2026-12-29T23:00:00.000Z");
  assert.equal(ideasQuery(["--since", "2027-07-01"]), "status=eq.active&limit=999&created_at=gte.2027-06-30T22:00:00.000Z");
});

test("ideas: refuses what it can't read", () => {
  for (const bad of [["0"], ["abc"], ["--since"], ["--since", "today"], ["--since", "2026-13-45"], ["5", "6"], ["--limit", "5"]]) {
    assert.throws(() => ideasQuery(bad));
  }
});

test("ideas: Copenhagen time, long ideas stay lined up", () => {
  const i = { id: "x", description: "one\ntwo", title: null, theme: null, maturity: null, created_at: "2026-12-30T23:30:00Z", source: "iphone" };
  assert.equal(formatIdea(i), "2026-12-31 00:30  one\n                  two");
});
