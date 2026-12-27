/**
 * What an agent writes to propose something in a drawing, turned into real
 * items. The agent names things and says where they go ("right_of"), and this
 * works out sizes, places and arrows. Nothing here saves: the result goes to
 * sketch_propose() and is only drawn on top until Michael accepts it.
 */

import { around, dice, elBox, findItem, max, near, newId, readItems, type Box, type El, type Item } from "./sketch.ts";
import { WIDTHS } from "./sketch-fonts.ts";

type Point = [number, number];
type Sides = { right_of?: string; left_of?: string; above?: string; below?: string; inside?: string };

export interface Shape extends Sides {
  /** So that other shapes can point at it. */
  name?: string;
  box?: string;
  diamond?: string;
  circle?: string;
  text?: string;
  arrow?: [string, string];
  /** Points in between, when a straight arrow would cross something. */
  via?: Point[];
  /** Freehand and straight lines. Drawing coordinates, or from 0,0 when a side is given. */
  pen?: Point[];
  line?: Point[];
  change?: string;
  move?: Point;
  remove?: string;
  at?: Point;
  gap?: number;
  width?: number;
  height?: number;
  size?: number;
  color?: string;
  fill?: string;
}

const FIELDS = ["name", "box", "diamond", "circle", "text", "arrow", "via", "pen", "line", "change", "move", "remove", "at", "right_of", "left_of", "above", "below", "inside", "gap", "width", "height", "size", "color", "fill"];

export interface Anchor { id: string; box: Box }
export interface Part {
  key: string;
  op: "add" | "change" | "remove";
  /** How the board names it to him: box "Review". */
  label: string;
  state?: "open" | "accepted" | "rejected";
  /** add: the new items. */
  elements?: El[];
  /** add: parts this one hangs on. An arrow needs its boxes. */
  needs?: string[];
  /** add, arrows: what the ends point at, and where that was. If it moves first, the end moves along. */
  anchors?: { start: Anchor; end: Anchor };
  /** change, remove: his items. */
  ids?: string[];
  move?: { dx: number; dy: number };
  set?: Record<string, Record<string, unknown> & { dx?: number; dy?: number; dw?: number; dh?: number }>;
}

// ── Text ──────────────────────────────────────────────────────────────────

const EXCALIFONT = 5, FAMILY: Record<number, string> = { 5: "Excalifont", 6: "Nunito" };
const LINE = 1.25, PAD = 14;

export function textWidth(text: string, size: number, font = EXCALIFONT): number {
  const known = WIDTHS[FAMILY[font] ?? "Excalifont"]!, slack = FAMILY[font] ? 1 : 1.12; // another font: a bit of room
  return max(text.split("\n").map((l) => [...l].reduce((w, c) => w + (known[c] ?? 900), 0))) * size / 1000 * slack;
}

export function wrapTo(text: string, width: number, size: number, font = EXCALIFONT): string {
  return text.split("\n").flatMap((para) => {
    const lines: string[] = [""];
    for (const word of para.split(/\s+/)) {
      const last = lines.at(-1)!, both = last ? `${last} ${word}` : word;
      if (!last || textWidth(both, size, font) <= width) lines[lines.length - 1] = both;
      else lines.push(word);
    }
    return lines;
  }).join("\n");
}

const measure = (text: string, size: number, font = EXCALIFONT, line = LINE) =>
  ({ width: Math.ceil(textWidth(text, size, font)) + 2, height: Math.ceil(text.split("\n").length * size * line) });

// ── Looks ─────────────────────────────────────────────────────────────────

const INKS: Record<string, string> = { black: "#1e1e1e", red: "#e03131", green: "#2f9e44", blue: "#1971c2", orange: "#f08c00", gray: "#868e96" };
const FILLS: Record<string, string> = { none: "transparent", red: "#ffc9c9", green: "#b2f2bb", blue: "#a5d8ff", yellow: "#ffec99", gray: "#e9ecef" };
function pick(from: Record<string, string>, name: string, what: string): string {
  const hit = from[name] ?? (/^#[0-9a-f]{6}$/i.test(name) ? name : null);
  if (!hit) throw new Error(`${what} is one of ${Object.keys(from).join(", ")}, or like #1971c2. Got "${name}".`);
  return hit;
}

function element(type: string, box: Box, agent: string, look: Partial<El> = {}): El {
  return {
    id: newId(), type, ...box, angle: 0, strokeColor: INKS.black, backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid",
    roughness: 1, opacity: 100, groupIds: [], frameId: null, index: null, roundness: null, seed: dice(), version: 1, versionNonce: dice(),
    isDeleted: false, boundElements: null, updated: Date.now(), link: null, locked: false, customData: { from: agent }, ...look,
  };
}
const textLook = (text: string, original: string, size: number): Partial<El> => ({
  text, originalText: original, fontSize: size, fontFamily: EXCALIFONT, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: LINE,
});

// ── Where things are ──────────────────────────────────────────────────────

interface Thing { ref: string; box: Box; kind: string; words: string; key?: string; id: string; lines: [Point, Point][]; label: Box | null; own: boolean }

const middle = (b: Box): Point => [b.x + b.width / 2, b.y + b.height / 2];
const within = (outer: Box, b: Box, edge: number) =>
  b.x >= outer.x + edge && b.y >= outer.y + edge && b.x + b.width <= outer.x + outer.width - edge && b.y + b.height <= outer.y + outer.height - edge;
const short = (words: string) => { const one = words.replace(/\s+/g, " ").trim(); return one.length > 32 ? `${one.slice(0, 31)}…` : one; };

function insideShape(kind: string, b: Box, [x, y]: Point): boolean {
  const [cx, cy] = middle(b), u = Math.abs(x - cx) / (b.width / 2 || 1), v = Math.abs(y - cy) / (b.height / 2 || 1);
  return kind === "ellipse" ? u * u + v * v <= 1 : kind === "diamond" ? u + v <= 1 : u <= 1 && v <= 1;
}
/** Does the line touch the box? Cut away what lies outside, side by side. */
export function crosses([a, b]: [Point, Point], box: Box): boolean {
  let from = 0, to = 1;
  for (const [p, d, low, high] of [[a[0], b[0] - a[0], box.x, box.x + box.width], [a[1], b[1] - a[1], box.y, box.y + box.height]] as const) {
    if (d === 0) { if (p < low || p > high) return false; continue; }
    const s = (low - p) / d, t = (high - p) / d;
    from = Math.max(from, Math.min(s, t)); to = Math.min(to, Math.max(s, t));
  }
  return from <= to;
}
const segments = (e: El): [Point, Point][] => (e.points ?? []).slice(1).map((p, i) => [[e.x + e.points![i]![0], e.y + e.points![i]![1]], [e.x + p[0], e.y + p[1]]]);
const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by });
const THIN = ["arrow", "line", "hand-drawn loop"], HOLLOW = ["rectangle", "ellipse", "diamond", "frame", "magicframe"];

function blocks(t: Thing, box: Box): boolean {
  if (THIN.includes(t.kind)) return t.lines.some((l) => crosses(l, grow(box, 6)));
  if (HOLLOW.includes(t.kind) && within(t.box, box, 6)) return !!t.label && near(t.label, box, 6);
  return near(t.box, box, 12);
}

export interface Compiled { parts: Part[]; warnings: string[] }

/** `elements`: the tab as it is now. Throws, in words an agent can act on, when a shape makes no sense. */
export function compile(shapes: Shape[], elements: El[], agent: string): Compiled {
  if (!Array.isArray(shapes) || !shapes.length) throw new Error('"shapes" is a list with at least one shape.');
  shapes.forEach((s, i) => {
    const odd = Object.keys(s ?? {}).filter((k) => !FIELDS.includes(k));
    if (odd.length) throw new Error(`Shape ${i + 1}: there is no "${odd[0]}".${odd[0] === "x" || odd[0] === "y" ? " A place is at: [x, y]." : ""} It can have ${FIELDS.join(", ")}.`);
  });
  if (shapes.length > 80) throw new Error("80 shapes at most. A proposal he can judge at a glance is much smaller.");
  const items = readItems(elements), byId = new Map(elements.map((e) => [e.id, e]));
  const warnings: string[] = [], parts: Part[] = [], named = new Map<string, Thing>(), taken: Thing[] = [];
  const spoken = new Set<string>(); // his elements a part already changes or removes
  const gone = new Set<string>();

  const thingOf = (i: Item): Thing => {
    const els = i.ids.map((id) => byId.get(id)!), text = i.kind === "text" || i.kind.startsWith("agent ") ? undefined : els.find((e) => e.type === "text");
    return { ref: i.id, id: i.id, box: i.box, kind: i.kind, words: i.text ?? i.kind, lines: THIN.includes(i.kind) ? segments(els[0]!) : [], label: text ? elBox(text) : null, own: false };
  };
  const his = new Map(items.map((i) => [i.id, thingOf(i)]));
  taken.push(...his.values());

  const where = (n: number) => `Shape ${n + 1}${shapes[n]!.name ? ` ("${shapes[n]!.name}")` : ""}`;
  const find = (ref: string, n: number): Thing => {
    const own = named.get(ref);
    if (own) return own;
    let item: Item;
    try { item = findItem(items, ref); } catch (err) {
      const later = shapes.some((s) => s.name === ref);
      throw new Error(later ? `${where(n)}: "${ref}" comes later in the list. Put it before.` : `${where(n)}: ${(err as Error).message}`);
    }
    if (gone.has(item.id)) throw new Error(`${where(n)} points at "${ref}", which this proposal removes.`);
    return his.get(item.id)!;
  };
  const what = (t: Thing) => (HOLLOW.includes(t.kind) || t.kind === "text" ? `"${short(t.words)}"` : t.kind);

  // ── First what happens to his items, so new ones can go next to where they end up ──
  shapes.forEach((s, n) => {
    const target = s.remove ?? s.change;
    if (target === undefined) return;
    const t = find(target, n), item = items.find((i) => i.id === t.id);
    if (!item) throw new Error(`${where(n)}: "${target}" is new in this proposal. Just write it the way you want it.`);
    const claim = (ids: string[]) => { for (const id of ids) { if (spoken.has(id)) throw new Error(`${where(n)}: another shape already changes or removes "${target}". Put it in one.`); spoken.add(id); } };
    if (s.remove !== undefined) {
      // Arrows on a removed box would point at nothing.
      const hanging = items.filter((i) => i !== item && i.kind === "arrow" && !spoken.has(i.id) && [byId.get(i.id)!.startBinding, byId.get(i.id)!.endBinding].some((b) => b && item.ids.includes(b.elementId)));
      const ids = [item, ...hanging].flatMap((i) => i.ids);
      claim(ids);
      for (const i of [item, ...hanging]) gone.add(i.id); // their place stays taken: he sees them until he says yes
      parts.push({ key: s.name ?? `p${n + 1}`, op: "remove", label: `remove ${what(t)}${hanging.length ? ` and its ${hanging.length === 1 ? "arrow" : `${hanging.length} arrows`}` : ""}`, ids });
      return;
    }
    claim(item.ids);
    const set: NonNullable<Part["set"]> = {}, says: string[] = [];
    const tweak = (id: string, by: Record<string, unknown>) => { set[id] = { ...set[id], ...by }; };
    if (s.text !== undefined) {
      const text = item.ids.map((id) => byId.get(id)!).find((e) => e.type === "text");
      if (!text) throw new Error(`${where(n)}: "${target}" has no text to change. Add one with {"text": "…", "inside": "${target}"}.`);
      if (!s.text.trim()) throw new Error(`${where(n)}: the new text is empty. To take it away use "remove".`);
      const size = Number(text.fontSize ?? 20), font = Number(text.fontFamily ?? EXCALIFONT), holder = text.containerId ? byId.get(text.containerId) : undefined;
      const boxed = holder && holder.type !== "arrow";
      const room = boxed ? holder.width / (holder.type === "ellipse" ? Math.SQRT2 : holder.type === "diamond" ? 2 : 1) - 10 : Infinity;
      const wrapped = boxed ? wrapTo(s.text, room, size, font) : s.text;
      const now = measure(wrapped, size, font, Number(text.lineHeight ?? LINE));
      const mid = !!holder || text.textAlign === "center";
      tweak(text.id, { text: wrapped, originalText: s.text, width: now.width, height: now.height, dx: mid ? (text.width - now.width) / 2 : 0, dy: holder ? (text.height - now.height) / 2 : 0 });
      if (boxed) {
        const share = holder.type === "ellipse" ? Math.SQRT2 : holder.type === "diamond" ? 2 : 1;
        const dw = Math.max(0, Math.ceil((now.width + 10) * share - holder.width)), dh = Math.max(0, Math.ceil((now.height + 10) * share - holder.height));
        if (dw || dh) { tweak(holder.id, { dw, dh }); tweak(text.id, { dx: Number(set[text.id]!.dx) + dw / 2, dy: Number(set[text.id]!.dy) + dh / 2 }); }
      }
      says.push(`change ${what(t)} to "${short(s.text)}"`);
    }
    if (s.color !== undefined || s.fill !== undefined) {
      for (const id of item.ids) {
        const e = byId.get(id)!;
        tweak(id, { ...(s.color !== undefined && { strokeColor: pick(INKS, s.color, "color") }), ...(s.fill !== undefined && e.type !== "text" && { backgroundColor: pick(FILLS, s.fill, "fill"), fillStyle: "solid" }) });
      }
      if (!says.length) says.push(`make ${what(t)} ${s.color ?? s.fill}`);
    }
    let move: Part["move"];
    if (s.move || s.at || sideOf(s)) {
      const rest = { ...t, box: t.box };
      const spot = s.move ? { x: t.box.x + s.move[0], y: t.box.y + s.move[1] } : place(s, t.box, n, rest);
      move = { dx: Math.round(spot.x - t.box.x), dy: Math.round(spot.y - t.box.y) };
      says.push(says.length ? "and move it" : `move ${what(t)}`);
      const there: Thing = { ...t, box: { ...t.box, x: t.box.x + move.dx, y: t.box.y + move.dy }, label: t.label && { ...t.label, x: t.label.x + move.dx, y: t.label.y + move.dy }, lines: t.lines.map(([a, b]) => [[a[0] + move!.dx, a[1] + move!.dy], [b[0] + move!.dx, b[1] + move!.dy]]) };
      if (s.move && taken.some((o) => o !== t && blocks(o, there.box))) warnings.push(`${where(n)}: moved there, ${what(t)} lies over something else.`);
      his.set(t.id, there);
      taken.push(there); // the old place stays taken too: he may say no to the move
    }
    if (!says.length) throw new Error(`${where(n)}: say what changes: text, color, fill, move, or a place like right_of.`);
    parts.push({ key: s.name ?? `p${n + 1}`, op: "change", label: says.join(" "), ids: item.ids, ...(move && { move }), ...(Object.keys(set).length && { set }) });
  });

  function sideOf(s: Shape): keyof Sides | undefined {
    const given = (["right_of", "left_of", "above", "below", "inside"] as const).filter((k) => s[k] !== undefined);
    if (given.length > 1) throw new Error(`Use one of ${given.join(" and ")}, not both.`);
    return given[0];
  }

  /** The free place closest to where it was asked for. */
  function place(s: Shape, size: { width: number; height: number }, n: number, moving?: Thing): { x: number; y: number } {
    const side = sideOf(s), previous = [...named.values()].at(-1);
    const target = side ? find(s[side]!, n) : undefined, to = target?.box ?? (s.at ? undefined : previous?.box);
    const free = (b: Box) => !taken.some((t) => t.id !== moving?.id && !(side === "inside" && t === target && !t.label) && blocks(t, b));
    const gap = s.gap ?? roomForLabel(s, side) ?? (s.text !== undefined && !s.box ? 24 : 70);
    let x: number, y: number, along: Point = [1, 0];
    if (s.at) [x, y] = s.at;
    else if (!to) { // nothing to go next to
      const all = taken.length ? around(taken.map((t) => t.box)) : null;
      [x, y] = all ? [all.x, all.y + all.height + 60] : [0, 0];
      along = [0, 1];
    } else {
      const [cx, cy] = middle(to), w = size.width / 2, h = size.height / 2;
      if (side === "inside") {
        const spots = [];
        for (let dy = -(to.height - size.height) / 2 + 10; dy <= (to.height - size.height) / 2 - 10; dy += 10) for (let dx = -(to.width - size.width) / 2 + 10; dx <= (to.width - size.width) / 2 - 10; dx += 10) spots.push([dx, dy] as Point);
        const spot = [[0, 0] as Point, ...spots].sort((a, b) => Math.hypot(...a) - Math.hypot(...b)).find(([dx, dy]) => free({ ...size, x: cx - w + dx, y: cy - h + dy }));
        if (!spot || size.width > to.width || size.height > to.height) warnings.push(`${where(n)}: there is no free room for it inside ${what(target!)}.`);
        return { x: cx - w + (spot?.[0] ?? 0), y: cy - h + (spot?.[1] ?? 0) };
      }
      if (side === "left_of") { [x, y] = [to.x - gap - size.width, cy - h]; along = [-1, 0]; }
      else if (side === "above") { [x, y] = [cx - w, to.y - gap - size.height]; along = [0, -1]; }
      else if (side === "below") { [x, y] = [cx - w, to.y + to.height + gap]; along = [0, 1]; }
      else [x, y] = [to.x + to.width + gap, cy - h];
    }
    const tries: { x: number; y: number; cost: number }[] = [];
    for (let far = 0; far <= 1600; far += 20) for (let aside = -900; aside <= 900; aside += 20) {
      if (s.at && far && aside) continue;
      tries.push({ x: x + along[0] * far + Math.abs(along[1]) * aside, y: y + along[1] * far + Math.abs(along[0]) * aside, cost: far + Math.abs(aside) * 1.01 });
    }
    const spot = tries.sort((a, b) => a.cost - b.cost).find((c) => free({ ...size, x: c.x, y: c.y }));
    if (!spot) { warnings.push(`${where(n)}: there is no free place near there, so it lies over something.`); return { x, y }; }
    if (spot.cost > (s.at ? 0 : 60)) warnings.push(`${where(n)}: that place was taken, so it moved ${Math.round(spot.cost)} away. See the picture.`);
    return spot;
  }

  /** Two boxes with a worded arrow between them stand far enough apart for the words. */
  function roomForLabel(s: Shape, side?: keyof Sides): number | undefined {
    if (!side || !s.name) return undefined;
    const words = shapes.find((a) => a.arrow && a.text && a.arrow.includes(s.name!) && a.arrow.includes(s[side]!))?.text;
    if (!words) return undefined;
    const m = measure(wrapTo(words, 160, 16), 16);
    return Math.max(70, (side === "above" || side === "below" ? m.height : m.width) + 60);
  }

  /** As big as the words it goes next to, so it looks like it belongs. */
  function lettersNextTo(s: Shape, n: number): number {
    const side = sideOf(s), t = side && find(s[side]!, n);
    const own = t?.own ? parts.find((p) => p.key === t.key)?.elements : t && items.find((i) => i.id === t.id)?.ids.map((id) => byId.get(id)!);
    return Math.round(Number(own?.find((e) => e.type === "text" && e.containerId !== undefined && !e.customData?.agent)?.fontSize ?? 20));
  }

  const add = (s: Shape, n: number, part: Omit<Part, "key" | "op">, thing: Omit<Thing, "ref" | "key" | "own">) => {
    const key = s.name ?? `p${n + 1}`;
    if (named.has(key) || parts.some((p) => p.key === key)) throw new Error(`${where(n)}: that name is used twice.`);
    parts.push({ key, op: "add", ...part });
    const t: Thing = { ...thing, ref: key, key, own: true };
    named.set(key, t);
    taken.push(t);
  };

  // ── Then boxes, words and lines, in the order given ──
  shapes.forEach((s, n) => {
    if (s.change !== undefined || s.remove !== undefined || s.arrow) return;
    const ink = pick(INKS, s.color ?? "black", "color"), size = Math.min(60, Math.max(10, s.size ?? lettersNextTo(s, n)));
    const kinds = (["box", "diamond", "circle", "pen", "line"] as const).filter((k) => s[k] !== undefined);
    if (kinds.length > 1) throw new Error(`${where(n)} is both ${kinds.join(" and ")}. One each.`);
    const kind = kinds[0];

    if (kind === "pen" || kind === "line") {
      const points = s[kind]!;
      if (!Array.isArray(points) || points.length < 2 || points.length > 2000 || points.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) throw new Error(`${where(n)}: ${kind} is a list of 2 to 2,000 points, like [[0,0],[40,10]].`);
      const flat = elBox({ x: 0, y: 0, points } as unknown as El);
      const spot = sideOf(s) || s.at ? place(s, flat, n) : { x: flat.x, y: flat.y };
      const first: Point = [spot.x - flat.x + points[0]![0], spot.y - flat.y + points[0]![1]];
      const el = element(kind === "pen" ? "freedraw" : "line", { x: first[0], y: first[1], width: flat.width, height: flat.height }, agent, {
        strokeColor: ink, strokeWidth: kind === "pen" ? 1 : 2, points: points.map((p) => [p[0] - points[0]![0], p[1] - points[0]![1]]),
        ...(kind === "pen" ? { pressures: [], simulatePressure: true, lastCommittedPoint: null } : { startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, lastCommittedPoint: null }),
      });
      return add(s, n, { label: kind === "pen" ? "freehand line" : "line", elements: [el] }, { id: el.id, box: elBox(el), kind: "line", words: kind, lines: segments(el), label: null });
    }
    if (kind) {
      const words = String(s[kind] ?? "").trim();
      const share = kind === "circle" ? Math.SQRT2 : kind === "diamond" ? 2 : 1;
      const wrapped = words && wrapTo(words, (s.width ? s.width / share : kind === "diamond" ? 130 : 190) - 2 * PAD / share, size);
      const inner = words ? measure(wrapped, size) : { width: 0, height: 0 };
      const need = { width: Math.ceil((inner.width + 2 * PAD) * share), height: Math.ceil((inner.height + 2 * PAD) * share) };
      const outer = { width: Math.max(need.width, s.width ?? 120), height: Math.max(need.height, s.height ?? 60) };
      const spot = place(s, outer, n), type = kind === "box" ? "rectangle" : kind === "circle" ? "ellipse" : "diamond";
      const shape = element(type, { ...spot, ...outer }, agent, { strokeColor: ink, backgroundColor: pick(FILLS, s.fill ?? "none", "fill"), roundness: kind === "circle" ? null : { type: kind === "box" ? 3 : 2 } });
      const els = [shape];
      let label: Box | null = null;
      if (words) {
        label = { x: spot.x + (outer.width - inner.width) / 2, y: spot.y + (outer.height - inner.height) / 2, ...inner };
        const text = element("text", label, agent, { ...textLook(wrapped, words, size), strokeColor: ink, textAlign: "center", verticalAlign: "middle", containerId: shape.id });
        shape.boundElements = [{ type: "text", id: text.id }];
        els.push(text);
      }
      return add(s, n, { label: words ? `"${short(words)}"` : kind, elements: els }, { id: shape.id, box: { ...spot, ...outer }, kind: type, words: words || kind, lines: [], label });
    }
    if (typeof s.text !== "string" || !s.text.trim()) throw new Error(`${where(n)}: what is it? One of box, diamond, circle, text, arrow, pen, line, change or remove.`);
    const words = s.text.trim(), wrapped = wrapTo(words, s.width ?? 320, size), m = measure(wrapped, size), spot = place(s, m, n);
    const el = element("text", { ...spot, ...m }, agent, { ...textLook(wrapped, wrapped, size), strokeColor: ink });
    add(s, n, { label: `"${short(words)}"`, elements: [el] }, { id: el.id, box: { ...spot, ...m }, kind: "text", words, lines: [], label: null });
  });

  // ── And the arrows between them ──
  const pairs = new Map<string, number>();
  const pair = (a: string, b: string) => [a, b].sort().join("|");
  for (const i of items) if (i.kind === "arrow" && i.from && i.to && !gone.has(i.id)) pairs.set(pair(i.from, i.to), (pairs.get(pair(i.from, i.to)) ?? 0) + 1);
  shapes.forEach((s, n) => {
    if (!s.arrow) return;
    if (!Array.isArray(s.arrow) || s.arrow.length !== 2) throw new Error(`${where(n)}: arrow is ["from", "to"].`);
    const [a, b] = s.arrow.map((ref) => find(ref, n)) as [Thing, Thing];
    if (a === b) throw new Error(`${where(n)}: the arrow starts and ends at the same thing.`);
    const beside = pairs.get(pair(a.ref, b.ref)) ?? 0;
    pairs.set(pair(a.ref, b.ref), beside + 1);
    let [p, q] = [middle(a.box), middle(b.box)];
    // Side by side: straight across, at the height they share.
    const flat = (t: Thing) => t.kind !== "ellipse" && t.kind !== "diamond";
    if (!s.via?.length && flat(a) && flat(b)) for (const [i, from, len] of [[1, "y", "height"], [0, "x", "width"]] as const) {
      const low = Math.max(a.box[from], b.box[from]), high = Math.min(a.box[from] + a.box[len], b.box[from] + b.box[len]);
      if (high - low >= 20) { p[i] = q[i] = (low + high) / 2; break; }
    }
    if (beside) { // next to the arrow that is there
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, by = 20 * Math.ceil(beside / 2) * (beside % 2 ? 1 : -1), off: Point = [-(q[1] - p[1]) / long * by, (q[0] - p[0]) / long * by];
      p = [p[0] + off[0], p[1] + off[1]]; q = [q[0] + off[0], q[1] + off[1]];
    }
    const via = s.via ?? [], path: Point[] = [edge(a, p, via[0] ?? q), ...via, edge(b, q, via.at(-1) ?? p)];
    const legs = path.slice(1).map((to, i) => [path[i]!, to] as [Point, Point]);
    const over = taken.filter((t) => t !== a && t !== b && t.id !== a.id && t.id !== b.id && !gone.has(t.id) && !THIN.includes(t.kind) && !within(t.box, a.box, 0) && !within(t.box, b.box, 0)
      && legs.some((l) => crosses(l, HOLLOW.includes(t.kind) && within(t.box, a.box, 0) ? t.label ?? { x: 0, y: 0, width: -1, height: -1 } : t.box)));
    if (over.length) warnings.push(`${where(n)}: the arrow runs through ${over.map(what).join(", ")}. Lead it round with "via": [[x, y]].`);
    const start = path[0]!, points = path.map(([x, y]) => [x - start[0], y - start[1]] as Point), flatBox = elBox({ x: 0, y: 0, points } as unknown as El);
    const ink = pick(INKS, s.color ?? "black", "color");
    const holds = (t: Thing) => (t.kind === "handwriting" || THIN.includes(t.kind) || t.kind.startsWith("agent ") ? null : { elementId: t.id, focus: 0, gap: 6 });
    const el = element("arrow", { x: start[0], y: start[1], width: flatBox.width, height: flatBox.height }, agent, {
      strokeColor: ink, points, startBinding: holds(a), endBinding: holds(b), startArrowhead: null, endArrowhead: "arrow", elbowed: false, lastCommittedPoint: null, roundness: { type: 2 },
    });
    const els = [el], words = s.text?.trim();
    if (words) {
      const m0 = wrapTo(words, 160, 16), m = measure(m0, 16);
      const long = legs.map((l) => ({ l, d: Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) })).sort((x, y) => y.d - x.d)[0]!;
      const mid: Point = path.length === 2 ? [(path[0]![0] + path[1]![0]) / 2, (path[0]![1] + path[1]![1]) / 2] : path.length % 2 ? path[(path.length - 1) / 2]! : [(long.l[0][0] + long.l[1][0]) / 2, (long.l[0][1] + long.l[1][1]) / 2];
      const text = element("text", { x: mid[0] - m.width / 2, y: mid[1] - m.height / 2, ...m }, agent, { ...textLook(m0, words, 16), strokeColor: ink, textAlign: "center", verticalAlign: "middle", containerId: el.id });
      el.boundElements = [{ type: "text", id: text.id }];
      els.push(text);
      if (long.d < (Math.abs(long.l[1][0] - long.l[0][0]) > Math.abs(long.l[1][1] - long.l[0][1]) ? m.width : m.height) + 24) warnings.push(`${where(n)}: the arrow is too short for "${short(words)}". Give the box a bigger "gap".`);
    }
    add(s, n, {
      label: `arrow from ${what(a)} to ${what(b)}`, elements: els, anchors: { start: anchor(a), end: anchor(b) },
      ...((a.own || b.own) && { needs: [a, b].filter((t) => t.own).map((t) => t.key!) }),
    }, { id: el.id, box: elBox(el), kind: "arrow", words: "arrow", lines: legs, label: null });
  });

  /** The element itself, where this proposal leaves it. An item can be more than one. */
  function anchor(t: Thing): Anchor {
    const e = byId.get(t.id), move = parts.find((p) => p.ids?.includes(t.id))?.move, b = e ? elBox(e) : t.box;
    return { id: t.id, box: { ...b, x: b.x + (move?.dx ?? 0), y: b.y + (move?.dy ?? 0) } };
  }

  /** Where the line from inside the shape comes out, and a little further. */
  function edge(t: Thing, from: Point, to: Point): Point {
    let low = 0, high = 1;
    const at = (f: number): Point => [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f];
    for (let i = 0; i < 24; i++) { const mid = (low + high) / 2; if (insideShape(t.kind, t.box, at(mid))) low = mid; else high = mid; }
    return at(Math.min(0.49, high + 6 / (Math.hypot(to[0] - from[0], to[1] - from[1]) || 1)));
  }

  return { parts, warnings };
}

/** One of his items as a part would leave it. The same few lines are in pwa/sketch/proposal.js. */
export function changedBy(e: El, part: Part): El {
  const { dx = 0, dy = 0, dw = 0, dh = 0, ...look } = part.set?.[e.id] ?? {};
  return { ...e, x: e.x + dx + (part.move?.dx ?? 0), y: e.y + dy + (part.move?.dy ?? 0), width: e.width + dw, height: e.height + dh, ...look };
}
