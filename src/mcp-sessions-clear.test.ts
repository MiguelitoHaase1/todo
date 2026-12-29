/**
 * The Clear button beside each session in the iPhone widget, on the server's side: only a session the mini
 * reported, never the router, never text of the caller's own, and sessions_status works without the new column.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

let db: Server, mcp: Server, url = "", clears: Record<string, unknown>[] = [], hasColumn = true, posted: unknown[] = [], asked: string[] = [];
const listen = (s: Server) => new Promise<string>((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const RESTART = { asked_at: "2026-12-20T10:00:00Z", started_at: "2026-12-20T10:00:10Z", finished_at: "2026-12-20T10:01:00Z", result: { restarted: ["a"], router: "up" } };

before(async () => {
  db = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const u = req.url ?? "", send = (code: number, b: unknown) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(b)); };
    asked.push(u);
    if (req.method === "POST") { posted.push(JSON.parse(raw)); return send(201, [{}]); }
    if (u.includes("session_status")) {
      return send(200, [{ updated_at: ago(60), data: { logged_in: true, router_up: true, sessions: [{ name: "todo", state: "idle" }, { name: "system", state: "off" }, { name: "discord", state: "idle" }] } }]);
    }
    if (u.includes("action=eq.restart_idle")) return send(200, [RESTART]);
    if (!hasColumn) return send(400, { code: "42703" });
    send(200, u.includes("finished_at=is.null") ? clears.filter((c) => !c.finished_at && u.includes(`session=eq.${c.session}&`)) : clears);
  });
  process.env.SUPABASE_URL = await listen(db);
  process.env.SUPABASE_KEY = "test";
  process.env.TODO_BOARD_KEY = "test";
  process.env.MCP_API_KEY = "test-key-for-the-clear-test-01234567890123";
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
beforeEach(() => { clears = []; hasColumn = true; posted = []; asked = []; });

async function call(name: string, args: unknown = {}) {
  const res = await fetch(url, {
    method: "POST", signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Bearer ${process.env.MCP_API_KEY}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await res.json() as { error?: unknown; result?: { isError?: boolean; structuredContent?: Record<string, unknown> } };
  return body.error || body.result?.isError ? "refused" : body.result?.structuredContent;
}

test("a session that is up: one row with the action and the name, nothing more", async () => {
  assert.deepEqual(await call("sessions_clear", { name: "todo" }), { accepted: true });
  assert.deepEqual(posted, [{ action: "clear", session: "todo" }]);
});
test("the router, an unknown name, one that is off and free text leave no row", async () => {
  for (const name of ["discord", "nobody", "system"]) assert.equal((await call("sessions_clear", { name }) as { accepted: boolean }).accepted, false, name);
  for (const name of ["todo; rm -rf ~", "todo\n/exit", "todo&action=eq.x", "", 7]) assert.equal(await call("sessions_clear", { name }), "refused", String(name));
  assert.equal(await call("sessions_clear"), "refused");
  assert.deepEqual(posted, []);
});
test("a second tap while the first waits leaves no second row", async () => {
  clears = [{ session: "todo", asked_at: ago(30), started_at: null, finished_at: null, result: null }];
  assert.deepEqual(await call("sessions_clear", { name: "todo" }), { accepted: false, why: "A clear is already under way" });
  assert.deepEqual(posted, []);
});
test("sessions_status gives the last clear of each session, and the last restart as before", async () => {
  clears = [
    { session: "todo", asked_at: ago(20), started_at: null, finished_at: null, result: null },
    { session: "pa", asked_at: ago(400), started_at: ago(300), finished_at: ago(290), result: { outcome: "busy", why: "agents" } },
    { session: "todo", asked_at: ago(900), started_at: ago(800), finished_at: ago(790), result: { outcome: "cleared" } },
  ];
  const got = await call("sessions_status") as { restart: { state: string; restarted: number }; clears: { name: string; state: string; why?: string }[] };
  assert.deepEqual(got.clears.map((c) => [c.name, c.state, c.why]), [["todo", "asked", undefined], ["pa", "busy", "agents"]]);
  assert.deepEqual([got.restart.state, got.restart.restarted], ["done", 1]);
});
test("without the new column sessions_status still works", async () => {
  hasColumn = false;
  const got = await call("sessions_status") as { clears: unknown[]; sessions: unknown[]; restart: { state: string } };
  assert.deepEqual([got.clears, got.sessions.length, got.restart.state], [[], 3, "done"]);
});
