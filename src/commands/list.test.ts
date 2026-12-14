import { test } from "node:test";
import assert from "node:assert/strict";
import { listFilters } from "./list.ts";

test("td list defaults to open tasks", () => {
  assert.deepEqual(listFilters([], "2026-12-14"), ["status=eq.open"]);
});

test("--since keeps the result small enough to arrive whole (Supabase cuts at 1,000 rows)", () => {
  assert.deepEqual(listFilters(["--status", "done", "--since", "2026-12-12"], "2026-12-14"), [
    "status=eq.done",
    "completed_at=gte.2026-12-12",
  ]);
  assert.deepEqual(listFilters(["--since", "2026-12-12"], "2026-12-14"), ["status=eq.open", "updated_at=gte.2026-12-12"]);
  assert.throws(() => listFilters(["--since", "yesterday"], "2026-12-14"), /YYYY-MM-DD/);
});

test("--today and --due still filter on the due date", () => {
  assert.deepEqual(listFilters(["--status", "all", "--today"], "2026-12-14"), ["due_date=eq.2026-12-14"]);
  assert.deepEqual(listFilters(["--due", "2026-12-20"], "2026-12-14"), ["status=eq.open", "due_date=eq.2026-12-20"]);
});
