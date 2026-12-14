import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { client, pending, addEvidence, mark, dayBounds, validateEvidence } from "./record.mjs";

// A fake PostgREST: routes by method + path prefix, records every call.
function fake(routes) {
  const calls = [];
  const fetchFn = async (url, { method, body }) => {
    const path = url.split("/rest/v1/")[1];
    calls.push({ method, path, body: body ? JSON.parse(body) : undefined });
    const hit = routes.find(([m, p]) => m === method && path.startsWith(p));
    const [status, data] = hit ? hit[2](path, body) : [404, { message: "no route" }];
    return { ok: status < 300, status, text: async () => (data === undefined ? "" : JSON.stringify(data)) };
  };
  return { sb: client("https://x", "k", "board", fetchFn), calls };
}

const T1 = { id: "t1", title: "Send offer", description: null, notes: "Peter said yes", status: "done" };

describe("pending", () => {
  it("uses enriched_at once the migration is in", async () => {
    const { sb, calls } = fake([
      ["GET", "tasks?select=enriched_at", () => [200, []]],
      ["GET", "tasks?select=", () => [200, [{ ...T1, completed_at: "2026-12-05T10:00:00Z" }]]],
      ["GET", "task_events", () => [200, [{ task_id: "t1", event_type: "created", created_at: "x" }]]],
    ]);
    const out = await pending(sb);
    assert.equal(out.schema, "ready");
    assert.equal(out.tasks.length, 1);
    assert.deepEqual(out.tasks[0].events, [{ event_type: "created", created_at: "x" }]);
    assert.ok(calls[1].path.includes("enriched_at=is.null"));
  });

  it("falls back to the event log before the migration", async () => {
    const { sb, calls } = fake([
      ["GET", "tasks?select=enriched_at", () => [400, { message: "column does not exist" }]],
      ["GET", "task_events?select=task_id,created_at", () => [200, [{ task_id: "t1", created_at: "2026-12-05T10:00:00Z" }]]],
      ["GET", "tasks?select=", () => [200, [T1]]],
      ["GET", "task_events?select=task_id,event_type", () => [200, []]],
    ]);
    const out = await pending(sb, { now: new Date("2026-12-05T22:30:00Z") });
    assert.equal(out.schema, "pending");
    assert.equal(out.tasks[0].completed_at, "2026-12-05T10:00:00Z");
    assert.ok(calls[1].path.includes("created_at=gte.2026-12-04T10%3A30%3A00.000Z"), calls[1].path);
  });

  it("returns nothing when nothing was finished", async () => {
    const { sb } = fake([
      ["GET", "tasks?select=enriched_at", () => [400, {}]],
      ["GET", "task_events", () => [200, []]],
    ]);
    assert.deepEqual(await pending(sb), { schema: "pending", tasks: [] });
  });
});

describe("addEvidence", () => {
  it("counts duplicates instead of failing on them", async () => {
    let n = 0;
    const { sb } = fake([
      ["GET", "tasks?select=enriched_at", () => [200, []]],
      ["POST", "task_evidence", () => (n++ === 0 ? [201, undefined] : [409, { code: "23505" }])],
    ]);
    const rows = [
      { task_id: "t1", kind: "mail", title: "Offer sent", ref: "m1" },
      { task_id: "t1", kind: "mail", title: "Offer sent", ref: "m1" },
    ];
    assert.deepEqual(await addEvidence(sb, rows), { schema: "ready", inserted: 1, duplicates: 1 });
  });

  it("stores nothing and says so before the migration", async () => {
    const { sb, calls } = fake([["GET", "tasks?select=enriched_at", () => [400, {}]]]);
    const out = await addEvidence(sb, [{ task_id: "t1", kind: "mail", title: "x" }]);
    assert.deepEqual(out, { schema: "pending", inserted: 0, duplicates: 0, skipped: 1 });
    assert.equal(calls.filter((c) => c.method === "POST").length, 0);
  });
});

describe("validateEvidence", () => {
  it("rejects an unknown kind", () => {
    assert.throws(() => validateEvidence([{ task_id: "t", kind: "tweet", title: "x" }]), /kind "tweet"/);
  });
  it("requires task_id, kind and title", () => {
    assert.throws(() => validateEvidence([{ kind: "mail", title: "x" }]), /required/);
  });
});

describe("mark", () => {
  it("patches enriched_at for the given ids", async () => {
    const { sb, calls } = fake([
      ["GET", "tasks?select=enriched_at", () => [200, []]],
      ["PATCH", "tasks?id=in.", () => [204, undefined]],
    ]);
    const out = await mark(sb, ["a", "b"], new Date("2026-12-05T22:00:00Z"));
    assert.deepEqual(out, { schema: "ready", marked: 2 });
    assert.equal(calls[1].path, 'tasks?id=in.("a","b")');
    assert.deepEqual(calls[1].body, { enriched_at: "2026-12-05T22:00:00.000Z" });
  });
});

describe("module", () => {
  it("can be imported from node -e without running the CLI", async () => {
    const { execFileSync } = await import("node:child_process");
    const out = execFileSync(process.execPath, ["-e", 'import("./bin/record.mjs").then(m => console.log(typeof m.day))'], {
      cwd: new URL("..", import.meta.url), env: { ...process.env, SUPABASE_URL: "", SUPABASE_KEY: "" },
    }).toString().trim();
    assert.equal(out, "function");
  });
});

describe("dayBounds", () => {
  it("a winter day in Copenhagen starts at 23:00 UTC the day before", () => {
    assert.deepEqual(dayBounds("2026-12-05"), { from: "2026-12-04T23:00:00.000Z", to: "2026-12-05T23:00:00.000Z" });
  });
  it("a summer day starts at 22:00 UTC", () => {
    assert.equal(dayBounds("2026-07-01").from, "2026-06-30T22:00:00.000Z");
  });
});
