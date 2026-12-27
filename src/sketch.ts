/**
 * The drawing board on a card. He draws in the browser (pwa/sketch/), agents
 * read it and pin notes on it, from the `td` CLI and the MCP server. The
 * merging, and the rule that agents only touch what agents drew, live in the
 * database: supabase/migrations/20261227120000_task_sketches.sql.
 */

import { sbRpc, sbSelect } from "./supabase.ts";

/** An Excalidraw element. Only what is used here. */
export interface El {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version: number;
  versionNonce: number;
  index?: string | null;
  isDeleted?: boolean;
  text?: string;
  originalText?: string;
  containerId?: string | null;
  frameId?: string | null;
  name?: string | null;
  groupIds?: string[];
  points?: [number, number][];
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  link?: string | null;
  customData?: { agent?: string; was_agent?: string; kind?: NoteKind } | null;
  [k: string]: unknown;
}

export type NoteKind = "note" | "question";
export interface Box { x: number; y: number; width: number; height: number }
export interface PngBox { x: number; y: number; scale: number }

interface SketchRow {
  elements: El[];
  items: number;
  rev: number;
  png: string | null;
  png_rev: number;
  png_box: PngBox | null;
  updated_by: string;
  updated_at: string;
}

// ── What is on it ─────────────────────────────────────────────────────────

export interface Item {
  id: string;
  /** What it is: text, rectangle, handwriting, arrow… */
  kind: string;
  /** "Michael", or the agent that put it there. */
  by: string;
  text?: string;
  /** Pen strokes that lie together count as one item. */
  strokes?: number;
  box: Box;
  /** The smallest shape around it. */
  inside?: string;
  /** Items he grouped share this name. */
  group?: string;
  from?: string;
  to?: string;
  /** The arrow's ends aren't attached, they only lie close to these. */
  guessed_ends?: boolean;
  /** Every element in this item. */
  ids: string[];
}

const boxOf = (e: Box): Box => ({
  x: Math.min(e.x, e.x + e.width), y: Math.min(e.y, e.y + e.height), width: Math.abs(e.width), height: Math.abs(e.height),
});
/** Lines and pen strokes can run left of or above the point where they began. */
function elBox(e: El): Box {
  if (!e.points?.length) return boxOf(e);
  const xs = e.points.map((p) => p[0]), ys = e.points.map((p) => p[1]);
  const x = min(xs), y = min(ys);
  return { x: e.x + x, y: e.y + y, width: max(xs) - x, height: max(ys) - y };
}
// Not Math.min(...xs): a long stroke has more points than a call takes arguments.
const min = (xs: number[]) => xs.reduce((a, b) => (b < a ? b : a), Infinity);
const max = (xs: number[]) => xs.reduce((a, b) => (b > a ? b : a), -Infinity);
export function around(boxes: Box[]): Box {
  const x = min(boxes.map((b) => b.x)), y = min(boxes.map((b) => b.y));
  return { x, y, width: max(boxes.map((b) => b.x + b.width)) - x, height: max(boxes.map((b) => b.y + b.height)) - y };
}
const near = (a: Box, b: Box, gap: number) =>
  a.x - gap < b.x + b.width && b.x - gap < a.x + a.width && a.y - gap < b.y + b.height && b.y - gap < a.y + a.height;
const area = (b: Box) => b.width * b.height;
function holds(outer: Box, inner: Box): boolean {
  const cx = inner.x + inner.width / 2, cy = inner.y + inner.height / 2;
  return area(outer) > area(inner) && cx > outer.x && cx < outer.x + outer.width && cy > outer.y && cy < outer.y + outer.height
    && inner.width <= outer.width * 1.1 && inner.height <= outer.height * 1.1;
}

/** A big pen stroke that ends where it began: he circled something. */
function isLoop(e: El): boolean {
  const b = elBox(e), size = Math.hypot(b.width, b.height), first = e.points?.[0], last = e.points?.at(-1);
  return !!first && !!last && size > 120 && Math.min(b.width, b.height) > 40 && Math.hypot(last[0] - first[0], last[1] - first[1]) < size * 0.25;
}

/** Strokes closer than this are one piece of handwriting. */
const INK_GAP = 28;

function inkPiles(strokes: El[]): El[][] {
  const left = strokes.map((e) => ({ e, box: elBox(e) }));
  const piles: El[][] = [];
  while (left.length) {
    const pile = [left.shift()!];
    for (let i = 0; i < pile.length; i++) {
      for (let k = left.length - 1; k >= 0; k--) if (near(pile[i]!.box, left[k]!.box, INK_GAP)) pile.push(...left.splice(k, 1));
    }
    piles.push(strokes.filter((e) => pile.some((p) => p.e === e))); // back in the order he drew them
  }
  return piles;
}

const agentOf = (e: El) => e.customData?.agent || null;
const byWhom = (e: El) => agentOf(e) ?? (e.customData?.was_agent ? `Michael, on a note from ${e.customData.was_agent}` : "Michael");

export function readItems(elements: El[]): Item[] {
  const live = elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const items: Item[] = [];
  const itemOf = new Map<string, Item>();
  const put = (item: Item) => { items.push(item); for (const id of item.ids) itemOf.set(id, item); };
  const textOf = (e: El) => (e.originalText ?? e.text ?? "").trim();

  // An agent's note is a frame and its text. Read it as one thing, until he changes one of the two.
  const notes = new Map<string, El[]>();
  for (const e of live) if (agentOf(e) && e.groupIds?.[0]) notes.set(e.groupIds[0], [...(notes.get(e.groupIds[0]) ?? []), e]);
  for (const [, parts] of notes) {
    const text = parts.find((e) => e.type === "text");
    if (text && parts.length === 2) put({ id: text.id, kind: `agent ${text.customData?.kind ?? "note"}`, by: agentOf(text)!, text: textOf(text), box: around(parts.map(elBox)), ids: parts.map((e) => e.id) });
  }

  for (const e of live) {
    if (itemOf.has(e.id) || (e.type === "freedraw" && !isLoop(e)) || (e.type === "text" && e.containerId && byId.has(e.containerId))) continue;
    const labels = live.filter((t) => t.type === "text" && t.containerId === e.id);
    const text = [e.type === "text" ? textOf(e) : e.name ?? "", ...labels.map(textOf)].filter(Boolean).join("\n");
    const kind = e.type === "freedraw" ? "hand-drawn loop" : e.type;
    put({ id: e.id, kind, by: byWhom(e), ...(text && { text }), box: elBox(e), ids: [e.id, ...labels.map((t) => t.id)] });
  }
  for (const pile of inkPiles(live.filter((e) => e.type === "freedraw" && !itemOf.has(e.id)))) {
    put({ id: pile[0]!.id, kind: "handwriting", by: byWhom(pile[0]!), strokes: pile.length, box: around(pile.map(elBox)), ids: pile.map((e) => e.id) });
  }

  const shapes = items.filter((i) => ["rectangle", "ellipse", "diamond", "frame", "magicframe", "hand-drawn loop"].includes(i.kind));
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const e = byId.get(item.ids[0]!)!;
    const outer = (e.frameId && itemOf.get(e.frameId)) || shapes.filter((s) => s !== item && holds(s.box, item.box)).sort((a, b) => area(a.box) - area(b.box))[0];
    if (outer) item.inside = outer.id;
    const group = item.kind.startsWith("agent ") ? undefined : e.groupIds?.at(-1);
    if (group) groups.set(group, [...(groups.get(group) ?? []), item]);
    if (e.type === "arrow" || e.type === "line") {
      const points = e.points ?? [];
      const end = (binding: El["startBinding"], p?: [number, number]): { id?: string; guess: boolean } => {
        const bound = binding && itemOf.get(binding.elementId);
        if (bound) return { id: bound.id, guess: false };
        if (!p || e.type === "line") return { guess: false };
        const at = { x: e.x + p[0], y: e.y + p[1], width: 0, height: 0 };
        const close = items.filter((i) => i !== item && i.kind !== "arrow" && i.kind !== "line" && near(at, i.box, 40)).sort((a, b) => area(a.box) - area(b.box))[0];
        return { id: close?.id, guess: !!close };
      };
      let from = end(e.startBinding, points[0]), to = end(e.endBinding, points.at(-1));
      if (e.startArrowhead && !e.endArrowhead) [from, to] = [to, from]; // it points the other way
      if (from.id) item.from = from.id;
      if (to.id) item.to = to.id;
      if (from.guess || to.guess) item.guessed_ends = true;
    }
  }
  let n = 0;
  for (const members of groups.values()) if (members.length > 1) { const name = `group ${++n}`; for (const i of members) i.group = name; }

  // As one reads: top to bottom, then left to right.
  return items.sort((a, b) => Math.round(a.box.y / 40) - Math.round(b.box.y / 40) || a.box.x - b.box.x);
}

const SHORT = 6;
/** Six characters of an id, or more when that isn't enough to tell them apart. */
export function shortIds(items: Item[]): Map<string, string> {
  const ids = items.map((i) => i.id);
  return new Map(ids.map((id) => {
    let n = SHORT;
    while (n < id.length && ids.some((o) => o !== id && o.startsWith(id.slice(0, n)))) n++;
    return [id, id.slice(0, n)];
  }));
}

export function findItem(items: Item[], id: string): Item {
  const hits = items.filter((i) => i.ids.some((x) => x === id)).concat(items.filter((i) => id.length >= 3 && i.id.startsWith(id)));
  const one = [...new Set(hits)];
  if (one.length !== 1) throw new Error(one.length ? `"${id}" fits more than one item. Use more of its id.` : `Nothing on the sketch has the id "${id}". The list has the ids.`);
  return one[0]!;
}

export function describe(items: Item[]): string {
  if (!items.length) return "The sketch is empty.";
  const short = shortIds(items);
  const name = (id: string) => {
    const i = items.find((x) => x.id === id)!;
    const text = i.text?.replace(/\s+/g, " ");
    return `[${short.get(id)}] ${text ? `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : i.kind}`;
  };
  return items.map((i) => {
    const line = [`[${short.get(i.id)}] ${i.kind}${i.strokes ? ` (${i.strokes} ${i.strokes === 1 ? "stroke" : "strokes"}, read it in the picture)` : ""}, by ${i.by}, at ${Math.round(i.box.x)},${Math.round(i.box.y)} size ${Math.round(i.box.width)}x${Math.round(i.box.height)}`];
    if (i.text) line.push(`  text: ${i.text.replace(/\n/g, "\n        ")}`);
    if (i.from || i.to) line.push(`  connects: ${i.from ? name(i.from) : "nothing"} -> ${i.to ? name(i.to) : "nothing"}${i.guessed_ends ? " (a guess: the ends only lie close to these)" : ""}`);
    if (i.inside) line.push(`  inside: ${name(i.inside)}`);
    if (i.group) line.push(`  grouped: ${i.group}`);
    return line.join("\n");
  }).join("\n");
}

// ── What an agent puts on it ──────────────────────────────────────────────

/** Violet, and nothing else on the board uses it. The label says who, for when he picks violet himself. */
const INK = "#6741d9", PAPER = "#f3f0ff";
const FONT = 16, LINE = 1.35, PAD = 12, COLUMNS = 34;
const NUNITO = 6;

function wrap(text: string): string {
  return text.split("\n").flatMap((para) => {
    const lines = [""];
    for (const word of para.split(/\s+/).flatMap((w) => w.match(new RegExp(`.{1,${COLUMNS}}`, "gu")) ?? [])) {
      const last = lines.at(-1)!;
      if (last && last.length + 1 + word.length > COLUMNS) lines.push(word);
      else lines[lines.length - 1] = last ? `${last} ${word}` : word;
    }
    return lines;
  }).join("\n");
}

function noteText(say: string, agent: string, kind: NoteKind): { text: string; size: { width: number; height: number } } {
  const words = say.trim();
  if (!words) throw new Error("The note is empty.");
  if (words.length > 600) throw new Error("A note is 600 characters at most. Longer text belongs in the card's notes.");
  const text = `${agent} ${kind === "question" ? "asks" : "notes"}:\n${wrap(words)}`;
  const lines = text.split("\n");
  return { text, size: { width: Math.ceil(max(lines.map((l) => l.length)) * FONT * 0.6), height: Math.ceil(lines.length * FONT * LINE) } };
}

/** Next to an item: right, below, left or above it, at the first distance where nothing is in the way. */
export function placeNote(size: { width: number; height: number }, taken: Box[], target?: Box): { x: number; y: number } {
  if (!taken.length) return { x: 0, y: 0 };
  if (!target) {
    const all = around(taken);
    return { x: all.x, y: all.y + all.height + 40 };
  }
  for (let gap = 24; gap <= 1200; gap += 40) {
    const spots = [
      { x: target.x + target.width + gap, y: target.y },
      { x: target.x, y: target.y + target.height + gap },
      { x: target.x - gap - size.width, y: target.y },
      { x: target.x, y: target.y - gap - size.height },
    ];
    const free = spots.find((s) => !taken.some((t) => near({ ...s, ...size }, t, 8)));
    if (free) return free;
  }
  return placeNote(size, taken);
}

const dice = () => Math.floor(Math.random() * 2 ** 31);
const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 20);
/** Later in Excalidraw's order than all there is: a key with a letter added sorts right after it. */
function topIndex(elements: El[]): string {
  const last = elements.map((e) => e.index).filter((i): i is string => !!i).reduce((a, b) => (b > a ? b : a), "");
  return last ? `${last}V` : "a0";
}

export interface NoteInput { say: string; agent: string; kind?: NoteKind; near?: string; at?: { x: number; y: number } }

export function makeNote(elements: El[], input: NoteInput): El[] {
  const kind = input.kind ?? "note";
  const { text, size } = noteText(input.say, input.agent, kind);
  const outer = { width: size.width + 2 * PAD, height: size.height + 2 * PAD };
  const items = readItems(elements);
  const spot = input.at ?? placeNote(outer, items.map((i) => i.box), input.near ? findItem(items, input.near).box : undefined);
  const index = topIndex(elements), now = Date.now(), group = newId();
  const shared = {
    angle: 0, strokeColor: INK, fillStyle: "solid", strokeStyle: "solid", roughness: 0, opacity: 100,
    groupIds: [group], frameId: null, isDeleted: false, boundElements: null, updated: now, link: null, locked: false, version: 1,
    customData: { agent: input.agent, kind },
  };
  return [
    { ...shared, ...spot, ...outer, id: newId(), type: "rectangle", backgroundColor: PAPER, strokeWidth: 1, roundness: { type: 3 }, index, seed: dice(), versionNonce: dice() },
    {
      ...shared, x: spot.x + PAD, y: spot.y + PAD, ...size, id: newId(), type: "text", backgroundColor: "transparent", strokeWidth: 1, roundness: null,
      index: `${index}V`, seed: dice(), versionNonce: dice(), text, originalText: text, fontSize: FONT, fontFamily: NUNITO,
      textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: LINE,
    },
  ];
}

/** Move or reword a note an agent put there. Anything of Michael's is refused, here and in the database. */
export function changeNote(elements: El[], id: string, input: Omit<NoteInput, "say"> & { say?: string }): El[] {
  const items = readItems(elements);
  const item = findItem(items, id);
  const parts = elements.filter((e) => item.ids.includes(e.id));
  if (!item.kind.startsWith("agent ") || parts.some((e) => !agentOf(e))) throw new Error("That is Michael's, or he has written in it. Agents only change what agents added. Add a note next to it instead.");
  const text = parts.find((e) => e.type === "text")!;
  const kind = input.kind ?? text.customData?.kind ?? "note";
  const said = input.say === undefined ? null : noteText(input.say, input.agent, kind);
  if (!said && !input.at && !input.near) throw new Error("Say what to change: --say, --at or --near.");
  const outer = said ? { width: said.size.width + 2 * PAD, height: said.size.height + 2 * PAD } : { width: item.box.width, height: item.box.height };
  const others = items.filter((i) => i !== item);
  const spot = input.at ?? (input.near ? placeNote(outer, others.map((i) => i.box), findItem(others, input.near).box) : item.box);
  return parts.map((e) => ({
    ...e,
    x: e.x + spot.x - item.box.x, y: e.y + spot.y - item.box.y,
    ...(said && (e === text ? { ...said.size, text: said.text, originalText: said.text } : outer)),
    customData: { ...e.customData, ...(said && { agent: input.agent, kind }) },
    version: e.version + 1, versionNonce: dice(), updated: Date.now(),
  }));
}

// ── Reading and saving ────────────────────────────────────────────────────

export interface SketchInfo {
  items: number;
  updated_by: string;
  updated_at: string;
  /** The picture was made before the last change. Only his browser can make a new one. */
  picture_is_behind: boolean;
  look: string;
}

const infoOf = (taskId: string, r: Pick<SketchRow, "items" | "rev" | "png_rev" | "updated_by" | "updated_at">): SketchInfo => ({
  items: r.items, updated_by: r.updated_by, updated_at: r.updated_at, picture_is_behind: r.png_rev < r.rev,
  look: `There is a drawing on this card. Read it before you start: td sketch ${taskId} (or the td_sketch tool)`,
});

/** Whether a card has a sketch, for td show and td work. Never in the way of the card itself. */
export async function sketchInfo(taskId: string | null, select: typeof sbSelect = sbSelect): Promise<SketchInfo | { warning: string } | null> {
  if (!taskId) return null;
  try {
    const [row] = await select<SketchRow>("task_sketches", `task_id=eq.${taskId}&items=gt.0`, undefined, "items,rev,png_rev,updated_by,updated_at");
    return row ? infoOf(taskId, row) : null;
  } catch (err) {
    return { warning: `Couldn't see whether this card has a sketch: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export interface Sketch extends Omit<SketchInfo, "look"> {
  task_id: string;
  text: string;
  list: Omit<Item, "ids">[];
  /** Turns a pixel in the picture into a place on the drawing. */
  picture_scale: string | null;
  png: string | null;
}

export async function readSketch(taskId: string): Promise<Sketch | null> {
  const [row] = await sbSelect<SketchRow>("task_sketches", `task_id=eq.${taskId}&items=gt.0`);
  if (!row) return null;
  const { look: _, ...info } = infoOf(taskId, row);
  const items = readItems(row.elements), b = row.png_box;
  return {
    task_id: taskId, ...info, text: describe(items), list: items.map(({ ids: _ids, ...i }) => i), png: row.png,
    picture_scale: row.png && b ? `drawing x = ${Math.round(b.x)} + pixel x / ${+b.scale.toFixed(3)}, drawing y = ${Math.round(b.y)} + pixel y / ${+b.scale.toFixed(3)}` : null,
  };
}

export interface Saved { note_id: string; task_id: string; x: number; y: number; picture: string }

async function save(taskId: string, elements: El[], agent: string): Promise<Saved> {
  const { lost } = await sbRpc<{ lost: string[] }>("sketch_save", { p_task_id: taskId, p_elements: elements, p_agent: agent });
  if (lost.length) throw new Error("Someone changed that note at the same moment, so yours wasn't saved. Read the sketch again and retry.");
  const box = around(elements.map(elBox));
  return {
    note_id: elements.find((e) => e.type === "text")!.id, task_id: taskId, x: Math.round(box.x), y: Math.round(box.y),
    picture: "The picture doesn't show this yet. It is made again the next time he opens the sketch.",
  };
}

const elementsOn = async (taskId: string) => (await sbSelect<{ elements: El[] }>("task_sketches", `task_id=eq.${taskId}`, undefined, "elements"))[0]?.elements ?? [];

export async function addNote(taskId: string, input: NoteInput): Promise<Saved> {
  return save(taskId, makeNote(await elementsOn(taskId), input), input.agent);
}

export async function editNote(taskId: string, noteId: string, input: Omit<NoteInput, "say"> & { say?: string }): Promise<Saved> {
  return save(taskId, changeNote(await elementsOn(taskId), noteId, input), input.agent);
}
