/**
 * Two iPhone widgets load at the same moment. Both must get an answer.
 *
 * Until 2026-12-20 every request shared one McpServer, and the second one got
 * "500 Already connected to a transport": 2 of 24 parallel calls on the live connector.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

let db: Server, mcp: Server, url = "";
const listen = (s: Server) => new Promise<string>((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

before(async () => {
  // A stand-in for Supabase that is slow enough for the calls to overlap.
  db = createServer((req, res) => setTimeout(() => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(req.url?.includes("session_status") ? [{ updated_at: "2026-12-20T10:00:00Z", data: { logged_in: true, router_up: true, sessions: [] } }] : []));
  }, 100));
  process.env.SUPABASE_URL = await listen(db);
  process.env.SUPABASE_KEY = "test";
  process.env.TODO_BOARD_KEY = "test";
  process.env.MCP_API_KEY = "test-key-for-the-parallel-test-0123456789";
  const { default: handler } = await import("../mcp-server/api/mcp.js");
  mcp = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    // The three things Vercel adds to a plain Node request and response.
    const r = Object.assign(res, { status: (c: number) => { res.statusCode = c; return r; }, json: (b: unknown) => { res.end(JSON.stringify(b)); return r; } });
    await handler(Object.assign(req, { body: JSON.parse(raw) }) as never, r as never);
  });
  url = await listen(mcp);
});
after(() => { for (const s of [db, mcp]) { s.closeAllConnections(); s.close(); } });

test("eight calls at once all get their own answer", async () => {
  const got = await Promise.all(Array.from({ length: 8 }, async (_, id) => {
    const res = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${process.env.MCP_API_KEY}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "sessions_status", arguments: {} } }),
    });
    const body = await res.json() as { id: number; result?: { structuredContent?: { logged_in?: boolean } } };
    return [res.status, body.id, body.result?.structuredContent?.logged_in];
  }));
  assert.deepEqual(got, Array.from({ length: 8 }, (_, id) => [200, id, true]));
});
