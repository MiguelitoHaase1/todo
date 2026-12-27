/** td sketch: look at the drawing on a card, pin a note on it, or propose a change in it. */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import { addNote, editNote, propose, readProposal, readSketch, type Proposal } from "../sketch-tabs.ts";
import { resolveTask } from "../supabase.ts";

export const SKETCH_USAGE = `  td sketch <id> [--tab "Name"] [--out /abs/file.png] [--json]
                                                 The drawing on a card: its tabs, a picture in a file, and a list of what is on it
  td sketch propose <id> /abs/shapes.json [--tab "Name" | --new-tab "Name"] [--try]
                                                 Continue or change the drawing. He sees it on top of his own and accepts or rejects it there
                                                 --try only makes the picture, so you see it first. td sketch help: how to write the file
  td sketch proposal <id | proposal id>          What he said to it: which parts he accepted, rejected, and wants different
  td sketch add <id> --say "…" [--question] [--near <item> | --at X,Y] [--tab "Name"]
                                                 Pin a note on it, violet and signed. --at=-40,120 (with =) when X is below zero
  td sketch change <id> <note> [--say "…"] [--near <item> | --at X,Y]
                                                 Reword or move a note an agent added`;

export const SHAPES_HELP = `The file for td sketch propose:

{
  "say": "Adds a review before the release",
  "shapes": [
    { "name": "review", "box": "Review", "right_of": "k3Jx9a" },
    { "name": "ok", "diamond": "Good enough?", "below": "review" },
    { "arrow": ["k3Jx9a", "review"], "text": "every change" },
    { "arrow": ["review", "ok"] },
    { "text": "Who does this?", "above": "review" },
    { "change": "Pq81zz", "text": "Ship", "color": "green" },
    { "change": "aa02bC", "below": "ok" },
    { "remove": "d4F0ty" }
  ]
}

"say"     One line, he reads it above the drawing.
What      box, diamond, circle, text, arrow: ["from", "to"], line or pen: [[x,y], …] (pen is freehand),
          change: an item of his, remove: an item of his. Items have the ids that td sketch <id> lists.
Where     right_of, left_of, above, below or inside: an item's id or the name of an earlier shape. Or at: [x, y].
          "gap" sets the distance. A place that is taken is avoided. Without a place it goes right of the shape before it.
Looks     color: black, red, green, blue, orange, gray. fill: red, green, blue, yellow, gray. size: letters, 20 is normal. Without it: as big as what it goes next to.
          width and height are worked out from the words; give a width to wrap loose text in a column. Leave color out to match his own black.
Arrows    text puts words on it. via: [[x, y]] leads it round something. It hangs on its boxes: no box, no arrow.
Changes   text, color, fill, move: [dx, dy], or a place. Arrows attached to it come along.
          Removing a box also removes the arrows on it.

Write only what is new or different. What he has stays as it is, so don't draw it again. Keep it small enough to judge at a glance.
First --try, open the picture, read the warnings, fix. Then send it. A new round takes the place of your open one.`;

export function parseAt(raw?: string): { x: number; y: number } | undefined {
  if (raw === undefined) return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(raw);
  if (!m) throw new Error(`--at is two numbers, like --at 120,80. Got "${raw}".`);
  return { x: Number(m[1]), y: Number(m[2]) };
}

function toFile(png: string | null, name: string, out?: string): string | null {
  if (!png) return null;
  const dir = join(tmpdir(), "td-sketches");
  if (!out) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = out ?? join(dir, `${name}.png`);
  writeFileSync(path, Buffer.from(png, "base64"), { mode: 0o600 });
  return path;
}

const VERBS = ["add", "change", "propose", "proposal", "help"];

export async function cmdSketch(args: string[]): Promise<void> {
  const { values: v, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      say: { type: "string" },
      question: { type: "boolean", default: false },
      near: { type: "string" },
      at: { type: "string" },
      tab: { type: "string" },
      "new-tab": { type: "string" },
      try: { type: "boolean", default: false },
      agent: { type: "string", default: "Claude" },
      out: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  const verb = VERBS.includes(positionals[0] ?? "") ? positionals.shift()! : "show";
  if (verb === "help") return console.log(SHAPES_HELP);
  const [id, second] = positionals;
  if (!id) throw new Error(`Which card?\n${SKETCH_USAGE}`);
  if (v.near && v.at) throw new Error("Use --near or --at, not both.");
  if (v.out && !isAbsolute(v.out)) throw new Error("--out needs the whole path, from /.");
  if (verb === "add" && !v.say) throw new Error("--say is missing: what the note says.");
  if (verb === "change" && !second) throw new Error("Which note? td sketch <id> lists them.");
  const at = parseAt(v.at);
  const print = (x: unknown) => console.log(JSON.stringify(x, null, 2));

  if (verb === "proposal") {
    const exact = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? await readProposal({ id }) : null;
    const state = exact ?? await readProposal({ taskId: (await resolveTask(id)).id });
    if (!state) return console.log("No suggestion on this card's drawing yet.");
    const { png, ...rest } = state;
    return print({ ...rest, picture: toFile(png, `proposal-${state.proposal_id}`, v.out) });
  }

  if (verb === "propose") {
    if (!second || !isAbsolute(second)) throw new Error(`Give the file with the shapes, with its whole path from /.\n\n${SHAPES_HELP}`);
    let input: Proposal;
    try { input = JSON.parse(readFileSync(second, "utf8")); } catch (err) { throw new Error(`Can't read ${second}: ${(err as Error).message}`); }
    const task = await resolveTask(id);
    const { png, ...rest } = await propose(task.id, input, { agent: v.agent, tab: v.tab, newTab: v["new-tab"], trial: v.try });
    return print({ ...rest, picture: toFile(png, `${task.id}-${v.try ? "try" : "proposed"}`, v.out) ?? "No picture here. The parts and warnings above are all there is to check." });
  }

  const task = await resolveTask(id);
  if (verb !== "show") {
    const kind = v.question ? "question" as const : undefined;
    const spot = { agent: v.agent, kind, near: v.near, at };
    const saved = verb === "add" ? await addNote(task.id, { ...spot, say: v.say! }, v.tab) : await editNote(task.id, second!, { ...spot, say: v.say }, v.tab);
    return print({ ...saved, tell_him: `He isn't told by himself. If he should look: td work ${task.id} --say "A question on your sketch"` });
  }

  const sketch = await readSketch(task.id, v.tab);
  if (!sketch) return console.log(v.json ? "null" : "No sketch on this card.");
  const { png, list, text, ...rest } = sketch;
  const picture = toFile(png, rest.tabs.length > 1 ? `${task.id}-${rest.tabs.findIndex((t) => t.name === rest.tab) + 1}` : task.id, v.out);
  if (v.json) return print({ ...rest, picture, items_on_it: list });
  console.log([
    `Sketch on "${task.title}", last changed by ${rest.updated_by}, ${rest.updated_at}`,
    `Tab: ${rest.tab}${rest.tabs.length > 1 ? `  (all: ${rest.tabs.map((t) => `${t.name}${t.suggested ? " [suggested]" : ""}`).join(", ")}. Another one: --tab "Name")` : ""}`,
    picture ? `Picture: ${picture}  (open it, handwriting is only readable there)` : "Picture: none.",
    ...(rest.picture_from === "td" ? ["The picture was drawn here from the data, because his browser hasn't made a new one yet. Same places, plainer lines."] : []),
    ...(rest.picture_is_behind ? ["STALE: the picture is older than the drawing. The list below is up to date."] : []),
    ...(rest.picture_scale ? [`Places: ${rest.picture_scale}`] : []),
    ...(rest.proposal ? [`Open suggestion from ${rest.proposal.by}: "${rest.proposal.say}" (${rest.proposal.state}). See: td sketch proposal ${rest.proposal.id}`] : []),
    "",
    text,
    "",
    "To continue or change this drawing: td sketch propose (td sketch help shows how). Not a separate document.",
  ].join("\n"));
}
