import { assertEquals } from "jsr:@std/assert@1";
import { handle, MAX_CHARS } from "./handler.ts";

async function post(body: unknown, o: { token?: string; method?: string; fail?: boolean } = {}) {
  const saved: { text: string; source: string }[] = [];
  const method = o.method ?? "POST";
  const res = await handle(
    new Request("https://x.test/save-idea", {
      method,
      headers: { "x-idea-token": o.token ?? "good" },
      body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    }),
    {
      tokenOk: (t) => Promise.resolve(t === "good"),
      save: (i) => o.fail ? Promise.reject(new Error("db down")) : (saved.push(i), Promise.resolve()),
    },
  );
  return { status: res.status, line: await res.text(), saved };
}

Deno.test("saves the text, trimmed, and says Saved", async () => {
  assertEquals(await post({ text: "  En idé om æbler\n" }), {
    status: 200, line: "Saved", saved: [{ text: "En idé om æbler", source: "iphone" }],
  });
});

Deno.test("keeps a source when one is sent", async () => {
  assertEquals((await post({ text: "a", source: "test" })).saved[0].source, "test");
});

Deno.test("a wrong or missing token saves nothing", async () => {
  for (const token of ["bad", "", "  "]) {
    const r = await post({ text: "a" }, { token });
    assertEquals([r.status, r.saved.length], [401, 0]);
  }
});

Deno.test("empty, missing or broken text saves nothing", async () => {
  for (const body of [{ text: "" }, { text: " \n " }, {}, { text: 5 }, "not json", "null"]) {
    const r = await post(body);
    assertEquals([r.status, r.saved.length], [400, 0]);
  }
});

Deno.test("too long is refused, not cut", async () => {
  assertEquals((await post({ text: "a".repeat(MAX_CHARS) })).status, 200);
  assertEquals((await post({ text: "a".repeat(MAX_CHARS + 1) })).status, 413);
});

Deno.test("only POST", async () => assertEquals((await post(null, { method: "GET" })).status, 405));

Deno.test("a database error never says Saved", async () => {
  const r = await post({ text: "a" }, { fail: true });
  assertEquals([r.status, r.line], [500, "Not saved: server error, try again"]);
});
