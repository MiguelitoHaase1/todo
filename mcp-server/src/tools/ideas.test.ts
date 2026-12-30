import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// ideas.ts imports the synced _shared/ files with .js names, which only the build resolves. So take the one
// function out of the source and test that, instead of a copy that could drift.
import ts from "typescript";
const source = readFileSync(new URL("./ideas.ts", import.meta.url), "utf8");
const start = source.indexOf("export async function saveIdea");
const js = ts.transpile(source.slice(start, source.indexOf("export function registerIdeaListTool")), {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
});
const { saveIdea } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

const answer = (body: string, status = 200) => async () => new Response(body, { status });

describe("saveIdea", () => {
  const before = { url: process.env.SUPABASE_URL, token: process.env.IDEAS_TOKEN };
  beforeEach(() => { process.env.SUPABASE_URL = "https://x.test"; process.env.IDEAS_TOKEN = "t"; });
  afterEach(() => {
    for (const [k, v] of [["SUPABASE_URL", before.url], ["IDEAS_TOKEN", before.token]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  it("posts the words with the token and names Claude as the source", async () => {
    let seen: any;
    await saveIdea("en idé", async (url: string, init: RequestInit) => { seen = { url, init }; return new Response("Saved"); });
    assert.equal(seen.url, "https://x.test/functions/v1/save-idea");
    assert.equal(seen.init.headers["x-idea-token"], "t");
    assert.deepEqual(JSON.parse(seen.init.body), { text: "en idé", source: "claude" });
  });
  it("passes the endpoint's own words on when it refuses", () =>
    assert.rejects(saveIdea("a", answer("Not saved: wrong token", 401)), /Not saved: wrong token/));
  it("does not take any other 200 for saved", () =>
    assert.rejects(saveIdea("a", answer("<html>")), /<html>/));
  it("fails loudly without the token", () => {
    delete process.env.IDEAS_TOKEN;
    return assert.rejects(saveIdea("a", answer("Saved")), /IDEAS_TOKEN/);
  });
});
