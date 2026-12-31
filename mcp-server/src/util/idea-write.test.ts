import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { continueIdea, editIdea, searchIdeas } from "./idea-write.ts";

const NAMES = ["SUPABASE_URL", "SUPABASE_KEY", "IDEAS_EDIT_TOKEN"] as const;
const before = NAMES.map((n) => process.env[n]);
beforeEach(() => { process.env.SUPABASE_URL = "https://x.test"; process.env.SUPABASE_KEY = "k"; process.env.IDEAS_EDIT_TOKEN = "t"; });
afterEach(() => NAMES.forEach((n, i) => { if (before[i] === undefined) delete process.env[n]; else process.env[n] = before[i]; }));

const seen: { url: string; init: RequestInit }[] = [];
const answers = (body: unknown, status = 200) => (async (url: string, init: RequestInit) => { seen.push({ url, init }); return Response.json(body, { status }); }) as unknown as typeof fetch;

describe("changing an idea", () => {
  it("sends only what was named, and null to leave a thread", async () => {
    await editIdea("6bc2da76", { title: "New", description: undefined, continues: null }, answers({ before: {}, after: {} }));
    const { url, init } = seen.at(-1)!;
    assert.equal(url, "https://x.test/rest/v1/rpc/idea_edit");
    assert.equal((init.headers as Record<string, string>)["x-idea-edit-token"], "t");
    assert.deepEqual(JSON.parse(init.body as string), { p_idea: "6bc2da76", p_change: { title: "New", continues: null } });
  });
  it("refuses an empty change", () => assert.rejects(editIdea("a", {}, answers({})), /say what to change/));
  it("continues an idea", async () => {
    await continueIdea("6bc2da76", "more", answers({ id: "n" }));
    assert.deepEqual(JSON.parse(seen.at(-1)!.init.body as string), { p_idea: "6bc2da76", p_text: "more" });
  });
  it("passes our own sentences on, and hides the database's", async () => {
    await assert.rejects(editIdea("a", { title: "x" }, answers({ code: "P0001", message: "no idea on the list has that id" }, 400)), /no idea on the list has that id/);
    await assert.rejects(editIdea("a", { title: "x" }, answers({ code: "42501", message: "secret table" }, 403)), (e: Error) => /HTTP 403/.test(e.message) && !/secret/.test(e.message));
  });
  it("fails loudly without the token", () => {
    delete process.env.IDEAS_EDIT_TOKEN;
    return assert.rejects(editIdea("a", { title: "x" }, answers({})), /IDEAS_EDIT_TOKEN/);
  });
});

it("search wants every word, anywhere", () => {
  const ideas = [{ description: "A software factory", title: "Plant Jammer", theme: "Apps", tags: ["saas"] }, { description: "factory", title: null, theme: null, tags: [] }];
  assert.equal(searchIdeas(ideas, "jammer FACTORY saas").length, 1);
  assert.equal(searchIdeas(ideas, "factory").length, 2);
  assert.equal(searchIdeas(ideas, "boat").length, 0);
});
