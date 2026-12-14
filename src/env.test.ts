/**
 * Credential resolution for the `td` CLI.
 *
 * Why these tests exist: the Sunday 18:00 weekly groom fired for the first time
 * on 2026-08-02 and did nothing — `td groom` exited with "Missing SUPABASE_URL
 * or SUPABASE_KEY". A launchd job does not inherit Michael's interactive shell,
 * and `td` read `process.env` and nothing else, so it worked by hand and failed
 * on every schedule. `crm` hit the identical bug on 2026-07-18 and fixed it by
 * loading its own package env file; `td` never got the same treatment.
 *
 * Patching the launchd plist would fix one caller. Loading the file fixes every
 * caller forever, including the next scheduled job anyone adds — so that is
 * what these pin.
 *
 * The property worth keeping from the failed run: it failed LOUDLY and read
 * nothing, rather than silently grooming an empty backlog. A missing credential
 * must still be an error, never a quiet empty result.
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDotEnv, loadBoardKey, loadDotEnv } from "./env.ts";

const VARS = ["SUPABASE_URL", "SUPABASE_KEY"];
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = {};
  for (const v of VARS) {
    saved[v] = process.env[v];
    delete process.env[v];
  }
});

afterEach(() => {
  for (const v of VARS) {
    if (saved[v] === undefined) delete process.env[v];
    else process.env[v] = saved[v];
  }
});

/** A throwaway package root carrying an env file. Never touches the real one. */
function fixtureRoot(contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), "td-env-"));
  writeFileSync(join(dir, ".env"), contents);
  return dir;
}

describe("parseDotEnv", () => {
  it("reads plain KEY=VALUE pairs", () => {
    const out = parseDotEnv("SUPABASE_URL=https://x.supabase.co\nSUPABASE_KEY=abc123\n");
    assert.equal(out.SUPABASE_URL, "https://x.supabase.co");
    assert.equal(out.SUPABASE_KEY, "abc123");
  });

  it("skips blanks and comments, tolerates `export `, strips one quote layer", () => {
    const out = parseDotEnv([
      "# a comment",
      "",
      "export SUPABASE_URL=\"https://y.supabase.co\"",
      "SUPABASE_KEY='k'",
    ].join("\n"));
    assert.equal(out.SUPABASE_URL, "https://y.supabase.co");
    assert.equal(out.SUPABASE_KEY, "k");
  });

  it("skips a value with an unterminated quote rather than loading it mangled", () => {
    // These credentials front a live database. A valid-but-wrong value loads
    // silently and resurfaces as an opaque 401; a missing one throws a clear
    // error. Prefer the clear error.
    const warnings: string[] = [];
    const out = parseDotEnv('SUPABASE_KEY="abc\n', (m) => warnings.push(m));
    assert.equal(out.SUPABASE_KEY, undefined, "mangled value must not load");
    assert.equal(warnings.length, 1, "and the skip must be reported, not swallowed");
  });
});

describe("loadDotEnv", () => {
  it("resolves credentials when the shell exported nothing — the scheduled-job case", () => {
    const root = fixtureRoot("SUPABASE_URL=https://sched.supabase.co\nSUPABASE_KEY=sched-key\n");
    try {
      assert.equal(process.env.SUPABASE_URL, undefined, "precondition: env is bare");
      loadDotEnv(root);
      assert.equal(process.env.SUPABASE_URL, "https://sched.supabase.co");
      assert.equal(process.env.SUPABASE_KEY, "sched-key");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("never overrides a variable the shell already exported", () => {
    const root = fixtureRoot("SUPABASE_URL=https://file.supabase.co\n");
    try {
      process.env.SUPABASE_URL = "https://shell.supabase.co";
      loadDotEnv(root);
      assert.equal(
        process.env.SUPABASE_URL,
        "https://shell.supabase.co",
        "a deliberate per-invocation override must still win",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("takes the whole pair from the file when the shell exported only half of it", () => {
    // 2026-09-10: a stray SUPABASE_URL pointing at an unrelated Supabase project
    // sat in a long-running session's environment. SUPABASE_KEY was not exported,
    // so the rule above kept the stray URL and loaded the file's key beside it.
    // Every request then paired one project's URL with another project's key and
    // came back `401 Invalid API key … might also be owned by another Supabase
    // project` — which reads exactly like a rotated credential and is not one.
    // `td` and `crm` were both dark for hours and the 401 was reported upward as
    // "no todos".
    //
    // Half an override is never deliberate. Someone overriding a credential
    // exports the whole thing.
    const root = fixtureRoot("SUPABASE_URL=https://file.supabase.co\nSUPABASE_KEY=file-key\n");
    try {
      process.env.SUPABASE_URL = "https://stray.supabase.co";
      loadDotEnv(root);
      assert.equal(
        process.env.SUPABASE_URL,
        "https://file.supabase.co",
        "a half-exported pair must not poison the file's matching pair",
      );
      assert.equal(process.env.SUPABASE_KEY, "file-key");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still lets the shell win when it exports the complete pair", () => {
    const root = fixtureRoot("SUPABASE_URL=https://file.supabase.co\nSUPABASE_KEY=file-key\n");
    try {
      process.env.SUPABASE_URL = "https://shell.supabase.co";
      process.env.SUPABASE_KEY = "shell-key";
      loadDotEnv(root);
      assert.equal(process.env.SUPABASE_URL, "https://shell.supabase.co");
      assert.equal(process.env.SUPABASE_KEY, "shell-key", "a whole override is still an override");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("is a no-op when the file is absent, and safe to call twice", () => {
    const empty = mkdtempSync(join(tmpdir(), "td-env-none-"));
    try {
      assert.doesNotThrow(() => { loadDotEnv(empty); loadDotEnv(empty); });
      assert.equal(process.env.SUPABASE_URL, undefined);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("requireEnv — still fails loudly when there is nothing to load", () => {
  it("throws rather than returning empty credentials", async () => {
    // The one good property of the 2026-08-02 failure: it read nothing and said
    // so. A groom that silently returns an empty backlog would look like a clean
    // backlog, which is worse than an error.
    const { requireEnv } = await import("./supabase.ts");
    const empty = mkdtempSync(join(tmpdir(), "td-env-bare-"));
    try {
      assert.throws(() => requireEnv(empty), /SUPABASE_URL|SUPABASE_KEY/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("loadBoardKey — the agents' key to the locked board (5f6d56f7)", () => {
  let dir: string;
  let saved: string | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "board-key-"));
    saved = process.env.TODO_BOARD_KEY;
    delete process.env.TODO_BOARD_KEY;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (saved === undefined) delete process.env.TODO_BOARD_KEY;
    else process.env.TODO_BOARD_KEY = saved;
  });

  it("reads the header line, the same file curl uses", () => {
    const file = join(dir, "board-header");
    writeFileSync(file, "x-board-key: abc123\n");
    assert.equal(loadBoardKey(file), "abc123");
  });

  it("the env var wins, for Vercel", () => {
    process.env.TODO_BOARD_KEY = " from-env\n";
    assert.equal(loadBoardKey(join(dir, "nope")), "from-env");
  });

  it("throws when there is none, because an empty list would look clean", () => {
    assert.throws(() => loadBoardKey(join(dir, "nope")), /Missing the board key/);
    writeFileSync(join(dir, "bad"), "abc123\n");
    assert.throws(() => loadBoardKey(join(dir, "bad")), /Missing the board key/);
  });
});
