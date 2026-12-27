/** td sketch: look at the drawing on a card, and pin a note or a question on it. */

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import { addNote, editNote, readSketch } from "../sketch.ts";
import { resolveTask } from "../supabase.ts";

export const SKETCH_USAGE = `  td sketch <id> [--out /abs/file.png] [--json]  The drawing on a card: writes the picture to a file and lists what is on it
  td sketch add <id> --say "…" [--question] [--near <item> | --at X,Y]
                                                 Pin a note on it, violet and signed. Without a place it goes below the rest
                                                 --at=-40,120 (with =) when X is below zero
  td sketch change <id> <note> [--say "…"] [--near <item> | --at X,Y]
                                                 Reword or move a note an agent added. Michael's own items never change`;

export function parseAt(raw?: string): { x: number; y: number } | undefined {
  if (raw === undefined) return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(raw);
  if (!m) throw new Error(`--at is two numbers, like --at 120,80. Got "${raw}".`);
  return { x: Number(m[1]), y: Number(m[2]) };
}

export async function cmdSketch(args: string[]): Promise<void> {
  const { values: v, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      say: { type: "string" },
      question: { type: "boolean", default: false },
      near: { type: "string" },
      at: { type: "string" },
      agent: { type: "string", default: "Claude" },
      out: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  const verb = positionals[0] === "add" || positionals[0] === "change" ? positionals.shift() : "show";
  const [id, note] = positionals;
  if (!id) throw new Error(`Which card?\n${SKETCH_USAGE}`);
  if (v.near && v.at) throw new Error("Use --near or --at, not both.");
  if (v.out && !isAbsolute(v.out)) throw new Error("--out needs the whole path, from /.");
  if (verb === "add" && !v.say) throw new Error("--say is missing: what the note says.");
  if (verb === "change" && !note) throw new Error("Which note? td sketch <id> lists them.");
  const at = parseAt(v.at);
  const task = await resolveTask(id);

  if (verb !== "show") {
    const kind = v.question ? "question" as const : undefined;
    const place = { agent: v.agent, kind, near: v.near, at };
    const saved = verb === "add" ? await addNote(task.id, { ...place, say: v.say! }) : await editNote(task.id, note!, { ...place, say: v.say });
    console.log(JSON.stringify({ ...saved, tell_him: `He isn't told by himself. If he should look: td work ${task.id} --say "A question on your sketch"` }, null, 2));
    return;
  }

  const sketch = await readSketch(task.id);
  if (!sketch) {
    console.log(v.json ? "null" : "No sketch on this card.");
    return;
  }
  const { png, list, text, ...rest } = sketch;
  let picture: string | null = null;
  if (png) {
    const dir = join(tmpdir(), "td-sketches");
    if (!v.out) mkdirSync(dir, { recursive: true, mode: 0o700 });
    picture = v.out ?? join(dir, `${task.id}.png`);
    writeFileSync(picture, Buffer.from(png, "base64"), { mode: 0o600 });
  }
  if (v.json) return console.log(JSON.stringify({ ...rest, picture, items_on_it: list }, null, 2));
  console.log([
    `Sketch on "${task.title}", last changed by ${rest.updated_by}, ${rest.updated_at}`,
    picture ? `Picture: ${picture}  (open it, handwriting is only readable there)` : "Picture: none yet. It is made in his browser when he has the sketch open.",
    ...(picture && rest.picture_is_behind ? ["STALE: the picture is older than the drawing. The list below is up to date, the picture catches up when he opens the sketch."] : []),
    ...(rest.picture_scale ? [`Places: ${rest.picture_scale}`] : []),
    "",
    text,
  ].join("\n"));
}
