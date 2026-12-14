import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseDoneArgs } from "./done.ts";
import { mergeNote } from "../format.ts";

describe("parseDoneArgs", () => {
  it("takes the id alone", () => {
    assert.deepStrictEqual(parseDoneArgs(["ab12"]), { id: "ab12", note: undefined, json: false });
  });
  it("takes --note and -n with a value", () => {
    assert.equal(parseDoneArgs(["ab12", "--note", "Peter said yes"]).note, "Peter said yes");
    assert.equal(parseDoneArgs(["-n", "short", "ab12"]).note, "short");
    assert.equal(parseDoneArgs(["ab12", "--note=inline"]).note, "inline");
  });
  it("does not mistake the note text for the id", () => {
    assert.equal(parseDoneArgs(["--note", "words here", "ab12"]).id, "ab12");
  });
  it("reads --json", () => {
    assert.equal(parseDoneArgs(["ab12", "--json"]).json, true);
  });
});

describe("mergeNote", () => {
  it("first note becomes the notes, trimmed", () => {
    assert.equal(mergeNote(null, "  done with Jansen "), "done with Jansen");
  });
  it("appends after a blank line", () => {
    assert.equal(mergeNote("one", "two"), "one\n\ntwo");
  });
  it("blank or missing input changes nothing", () => {
    assert.equal(mergeNote("keep", "  "), "keep");
    assert.equal(mergeNote(undefined, undefined), null);
  });
});
