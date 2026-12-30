/** day_recap_save: the evening talk ends up on the Recap tab, and never over his own words by accident. */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

let db: Server, mcp: Server, url = "", row: Record<string, unknown> | null = null, posted: Record<string, unknown>[] = [];
const listen = (s: Server) => new Promise<string>((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
const day = (ahead = 0) => new Date(Date.now() + ahead * 86400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" });

before(async () => {
  db = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST") { posted.push(JSON.parse(raw)); res.statusCode = 201; return res.end(); }
    res.end(JSON.stringify(row ? [row] : []));
  });
  process.env.SUPABASE_URL = await listen(db);
  process.env.SUPABASE_KEY = "test";
  process.env.TODO_BOARD_KEY = "test";
  process.env.MCP_API_KEY = "test-key-for-the-recap-test-0123456789012";
  const { default: handler } = await import("../mcp-server/api/mcp.js");
  mcp = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const r = Object.assign(res, { status: (c: number) => { res.statusCode = c; return r; }, json: (b: unknown) => { res.end(JSON.stringify(b)); return r; } });
    await handler(Object.assign(req, { body: JSON.parse(raw) }) as never, r as never);
  });
  url = await listen(mcp);
});
after(() => { for (const s of [db, mcp]) { s.closeAllConnections(); s.close(); } });
beforeEach(() => { row = null; posted = []; });

async function save(args: unknown) {
  const res = await fetch(url, {
    method: "POST", signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Bearer ${process.env.MCP_API_KEY}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "day_recap_save", arguments: args } }),
  });
  const body = await res.json() as { error?: unknown; result?: { isError?: boolean; structuredContent?: Record<string, unknown> } };
  return body.error || body.result?.isError ? "refused" : body.result?.structuredContent;
}

test("saves both texts on today, and touches nothing else of the day", async () => {
  assert.deepEqual(await save({ recap: " Good day. ", tomorrow: "Pension papers." }), { saved: true, date: day() });
  assert.deepEqual(posted, [{ date: day(), recap_note: "Good day.", tomorrow_note: "Pension papers." }]);
});
test("without goals for tomorrow, those that are there stay", async () => {
  await save({ recap: "Good day." });
  assert.deepEqual(posted, [{ date: day(), recap_note: "Good day." }]);
});
test("what he wrote himself comes back first, and is replaced only on a second, clear call", async () => {
  row = { recap_note: "My own words", tomorrow_note: null };
  const first = await save({ recap: "Good day." }) as Record<string, unknown>;
  assert.equal(first.saved, false);
  assert.deepEqual(first.already_there, { recap: "My own words", tomorrow: null });
  assert.deepEqual(posted, []);
  assert.deepEqual(await save({ recap: "My own words. Good day.", replace: true }), { saved: true, date: day() });
});
test("a talk past midnight can still go on yesterday, but not on another day", async () => {
  assert.deepEqual(await save({ recap: "Late.", date: day(-1) }), { saved: true, date: day(-1) });
  for (const date of [day(1), day(-3), "yesterday"]) assert.equal(await save({ recap: "x", date }), "refused", date);
  for (const bad of [{}, { recap: "  " }, { recap: "x".repeat(4001) }, { recap: "x", tomorrow: "x".repeat(1001) }]) assert.equal(await save(bad), "refused");
  assert.equal(posted.length, 1);
});
