import { describe as suite, it } from "node:test";
import assert from "node:assert/strict";
import { elBox, readItems, type Box, type El } from "./sketch.ts";
import { changedBy, compile, crosses, textWidth, wrapTo, type Part, type Shape } from "./sketch-shapes.ts";
import { toPng, toSvg } from "./sketch-picture.ts";
import { pickTab } from "./sketch-tabs.ts";

const el = (id: string, type: string, x: number, y: number, width: number, height: number, more: Partial<El> = {}): El =>
  ({ id, type, x, y, width, height, version: 1, versionNonce: 1, index: "a0", groupIds: [], strokeColor: "#1e1e1e", ...more });
const label = (id: string, on: El, text: string): El => el(id, "text", on.x + 10, on.y + on.height / 2 - 12, on.width - 20, 25, { text, originalText: text, containerId: on.id, fontSize: 20, fontFamily: 5, textAlign: "center" });
const build = el("build-box", "rectangle", 0, 0, 160, 80, { boundElements: [{ type: "arrow", id: "his-arrow" }] });
const ship = el("ship-box", "rectangle", 400, 0, 160, 80);
const arrow = el("his-arrow", "arrow", 166, 40, 228, 0, { points: [[0, 0], [228, 0]], startBinding: { elementId: "build-box" }, endBinding: { elementId: "ship-box" }, endArrowhead: "arrow" });
const scrawl = el("scrawl", "freedraw", 0, 150, 90, 30, { points: [[0, 0], [90, 30]] });
const his = [build, label("build-txt", build, "Build"), ship, label("ship-txt", ship, "Ship"), arrow, scrawl];
const go = (...shapes: Shape[]) => compile(shapes, his, "PA");
const first = (p: Part | undefined) => p!.elements![0]!;
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

suite("shapes an agent proposes", () => {
  it("covers nothing of his, also when the place it asked for is taken", () => {
    const { parts, warnings } = go({ name: "a", box: "Review", right_of: "build-box" }, { box: "Test it on two real cards first", below: "build-box" }, { circle: "Go", at: [410, 10] }, { diamond: "Good enough to ship?" });
    const boxes = parts.map((p) => elBox(first(p)));
    for (const b of boxes) for (const h of readItems(his).filter((i) => i.kind !== "arrow")) assert.ok(apart(b, h.box), `${JSON.stringify(b)} over ${h.kind}`);
    for (const b of boxes) assert.ok(!crosses([[166, 40], [394, 40]], b));
    boxes.forEach((b, i) => boxes.slice(i + 1).forEach((c) => assert.ok(apart(b, c))));
    assert.match(warnings.join(), /that place was taken/); // and it says that it moved one
  });

  it("makes boxes that hold their words", () => {
    for (const s of [{ box: "A rather long sentence that has to be wrapped over some lines" }, { diamond: "Is this good enough for everyone?" }, { circle: "Æblegrød på tirsdag" }] as Shape[]) {
      const [shape, text] = go(s).parts[0]!.elements as [El, El];
      const share = shape.type === "ellipse" ? Math.SQRT2 : shape.type === "diamond" ? 2 : 1;
      assert.ok(text.width <= shape.width / share && text.height <= shape.height / share);
      assert.equal(text.containerId, shape.id);
      assert.ok(textWidth(text.text!, 20) <= text.width);
    }
    assert.ok(wrapTo("one two three", 60, 20).includes("\n"));
  });

  it("says so when it doesn't know a word, instead of leaving it out", () => {
    assert.throws(() => compile([{ box: "A", x: 1, y: 2 } as never], his, "PA"), /no "x".*at: \[x, y\]/);
  });

  it("writes as big as the words it goes next to", () => {
    const small = [...his, el("small-text", "text", 900, 0, 60, 20, { text: "tiny", fontSize: 13, fontFamily: 5, containerId: null })];
    assert.equal(compile([{ text: "also tiny", below: "small-text" }], small, "PA").parts[0]!.elements![0]!.fontSize, 13);
  });

  it("an arrow ends at the edges, is tied to its boxes, and needs the new ones", () => {
    const { parts } = go({ name: "r", box: "Review", below: "ship-box" }, { arrow: ["ship-box", "r"], text: "then" });
    const a = parts[1]!, line = first(a), r = first(parts[0]);
    assert.deepEqual(a.needs, ["r"]);
    assert.deepEqual([line.startBinding!.elementId, line.endBinding!.elementId], ["ship-box", r.id]);
    const end = line.y + line.points!.at(-1)![1];
    assert.ok(end < r.y && end > r.y - 10 && line.y > 80 && line.y < 90);
    assert.equal(a.elements![1]!.containerId, line.id);
    assert.deepEqual(r.boundElements, [{ type: "text", id: parts[0]!.elements![1]!.id }]); // not the arrow: he may turn that down
  });

  it("a second arrow between two boxes runs next to the first", () => {
    const back = first(go({ arrow: ["ship-box", "build-box"] }).parts[0]);
    assert.ok(Math.abs(back.y - 40) >= 15);
  });

  it("warns when an arrow runs through a box, and via leads it round", () => {
    const three = [...his, el("mid-box", "rectangle", 200, 200, 100, 60), el("far-box", "rectangle", 500, 200, 100, 60), el("near-box", "rectangle", -100, 200, 100, 60)];
    assert.match(compile([{ arrow: ["near-box", "far-box"] }], three, "PA").warnings[0]!, /runs through "rectangle"/);
    assert.deepEqual(compile([{ arrow: ["near-box", "far-box"], via: [[250, 320]] }], three, "PA").warnings, []);
  });
});

suite("changes to his items", () => {
  it("only describes them: his elements stay as they are", () => {
    const before = structuredClone(his);
    const { parts } = go({ change: "ship-box", text: "Ship it to everyone who asked for it", color: "green" }, { change: "scrawl", move: [0, 100] });
    assert.deepEqual(his, before);
    assert.ok(parts.every((p) => p.op === "change" && !p.elements));
    const now = his.map((e) => changedBy(e, parts[0]!)), box = now.find((e) => e.id === "ship-box")!, text = now.find((e) => e.id === "ship-txt")!;
    assert.equal(text.originalText, "Ship it to everyone who asked for it");
    assert.ok(box.height >= text.height && text.y >= box.y && text.y + text.height <= box.y + box.height);
    assert.equal(changedBy(scrawl, parts[1]!).y, 250);
  });
  it("removing a box takes its arrows along, and nothing can point at it any more", () => {
    assert.deepEqual(go({ remove: "ship-box" }).parts[0]!.ids!.sort(), ["his-arrow", "ship-box", "ship-txt"]);
    assert.match(go({ remove: "ship-box" }).parts[0]!.label, /and its arrow/);
    assert.throws(() => go({ remove: "ship-box" }, { box: "x", below: "ship-box" }), /this proposal removes/);
    assert.throws(() => go({ remove: "ship-box" }, { change: "his-arrow", color: "red" }), /removes|already/);
  });
  it("a new box can go next to where an item moves to", () => {
    const { parts } = go({ change: "ship-box", move: [0, 400] }, { name: "n", box: "Next", below: "ship-box" });
    assert.ok(first(parts[1]).y > 480);
  });
});

suite("mistakes get an answer an agent can use", () => {
  for (const [shapes, says] of [
    [[{ box: "a", right_of: "nope" }], /Nothing on the sketch has the id "nope"/],
    [[{ box: "a", right_of: "b" }, { name: "b", box: "b" }], /comes later/],
    [[{ name: "b", box: "a" }, { name: "b", box: "b" }], /used twice/],
    [[{ box: "a", color: "javascript" }], /color is one of/],
    [[{ right_of: "ship-box" }], /what is it/],
    [[{ change: "ship-box" }], /say what changes/],
    [[{ change: "scrawl", text: "x" }], /no text to change/],
    [[{ box: "a", diamond: "b" }], /One each/],
    [[], /at least one/],
  ] as [Shape[], RegExp][]) it(String(says), () => assert.throws(() => go(...shapes), says));
});

suite("the picture", () => {
  it("shows his drawing and only the parts that are still open", async () => {
    const { parts } = go({ name: "r", box: "Review & <test>", below: "ship-box" }, { remove: "scrawl" }, { box: "No" });
    parts[2]!.state = "rejected";
    const { svg } = toSvg(his, parts)!;
    assert.ok(svg.includes("Build") && svg.includes("&#38;") && !svg.includes(">No<"));
    const png = await toPng(his, parts);
    assert.equal(Buffer.from(png!.png, "base64").subarray(1, 4).toString(), "PNG");
  });
  it("is null for an empty drawing", async () => assert.equal(await toPng([]), null));
});

suite("which tab", () => {
  const tabs = [{ id: "1", name: "Main" }, { id: "2", name: "Costs" }];
  it("by name, and it must be said when there are more", () => {
    assert.equal(pickTab(tabs, "costs", true)!.id, "2");
    assert.equal(pickTab(tabs, undefined, false)!.id, "1");
    assert.throws(() => pickTab(tabs, undefined, true), /say which: "Main", "Costs"/);
    assert.throws(() => pickTab(tabs, "x", false), /No tab "x"/);
  });
});
