/**
 * A picture of a drawing, made here. His browser makes the picture he sees, but
 * an agent has to see its proposal before he does, and the last change when no
 * browser was open. Plain lines instead of Excalidraw's rough ones; same
 * places, sizes and letters.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { around, elBox, type Box, type El, type PngBox } from "./sketch.ts";
import { FONT_FILES } from "./sketch-fonts.ts";
import { changedBy, type Part } from "./sketch-shapes.ts";

const VIOLET = "#6741d9", RED = "#e03131", EDGE = 24, LONGEST = 1800;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (x: number) => +x.toFixed(1);
const color = (c: unknown, or: string) => (typeof c === "string" && /^(#[0-9a-f]{3,8}|transparent)$/i.test(c) ? (c === "transparent" ? "none" : c) : or);
const ASCENT: Record<string, [number, number]> = { Excalifont: [0.886, 0.374], Nunito: [1.011, 0.353] };

function head(tip: [number, number], from: [number, number], look: string): string {
  const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  return [-0.42, 0.42].map((d) => `<path d="M${n(tip[0])} ${n(tip[1])}L${n(tip[0] - 16 * Math.cos(a + d))} ${n(tip[1] - 16 * Math.sin(a + d))}" ${look}/>`).join("");
}

function drawn(e: El, suggested = false): string {
  const ink = suggested ? VIOLET : color(e.strokeColor, "#1e1e1e"), wide = Number(e.strokeWidth ?? 2) * (e.type === "freedraw" ? 2 : 1);
  const dash = suggested ? (e.type === "freedraw" ? "" : "7 5") : e.strokeStyle === "dashed" ? "8 8" : e.strokeStyle === "dotted" ? "2 6" : "";
  const line = `stroke="${ink}" stroke-width="${wide}" stroke-linecap="round" stroke-linejoin="round" fill="none"${dash && ` stroke-dasharray="${dash}"`}`;
  const own = color(e.backgroundColor, "none"), fill = suggested && own === "none" ? "#f3f0ff" : own;
  const shape = line.replace('fill="none"', `fill="${fill}"${suggested ? ' fill-opacity="0.75"' : ""}`);
  const { x, y, width: w, height: h } = e;
  let svg = "";
  if (e.type === "rectangle" || e.type === "frame" || e.type === "magicframe" || e.type === "image") svg = `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${e.roundness ? Math.min(32, Math.min(w, h) / 4) : 0}" ${shape}/>`;
  else if (e.type === "ellipse") svg = `<ellipse cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}" ${shape}/>`;
  else if (e.type === "diamond") svg = `<path d="M${n(x + w / 2)} ${n(y)}L${n(x + w)} ${n(y + h / 2)}L${n(x + w / 2)} ${n(y + h)}L${n(x)} ${n(y + h / 2)}Z" ${shape}/>`;
  else if (e.points?.length) {
    const at = e.points.map((p) => [x + p[0], y + p[1]] as [number, number]);
    if (at.length === 1) at.push([at[0]![0] + 0.1, at[0]![1]]);
    svg = `<path d="M${at.map((p) => `${n(p[0])} ${n(p[1])}`).join("L")}" ${line}/>`;
    const solid = line.replace(/ stroke-dasharray="[^"]*"/, "");
    if (e.endArrowhead) svg += head(at.at(-1)!, at.at(-2)!, solid);
    if (e.startArrowhead) svg += head(at[0]!, at[1]!, solid);
  } else if (e.type === "text") {
    const family = e.fontFamily === 6 ? "Nunito" : "Excalifont", size = Number(e.fontSize ?? 20), step = size * Number(e.lineHeight ?? 1.25), [up, down] = ASCENT[family]!;
    const [anchor, tx] = e.textAlign === "center" ? ["middle", x + w / 2] : e.textAlign === "right" ? ["end", x + w] : ["start", x];
    svg = (e.text ?? "").split("\n").map((l, i) => `<text x="${n(tx as number)}" y="${n(y + i * step + (step - (up + down) * size) / 2 + up * size)}" font-family="${family}" font-size="${size}" text-anchor="${anchor}" fill="${ink}" xml:space="preserve">${esc(l)}</text>`).join("");
  }
  const turn = Number(e.angle ?? 0) ? ` transform="rotate(${n(Number(e.angle) * 180 / Math.PI)} ${n(x + w / 2)} ${n(y + h / 2)})"` : "";
  return `<g opacity="${Number(e.opacity ?? 100) / 100}"${turn}>${svg}</g>`;
}

/** Words on an arrow stand on a clear patch, not on the line. */
const patch = (e: El) => `<rect x="${n(e.x - 4)}" y="${n(e.y - 2)}" width="${n(e.width + 8)}" height="${n(e.height + 4)}" fill="#fff"/>`;
const onArrow = (all: El[]) => new Set(all.filter((e) => e.type === "arrow").map((e) => e.id));

export function toSvg(elements: El[], parts: Part[] = []): { svg: string; box: Box } | null {
  const live = elements.filter((e) => !e.isDeleted), open = parts.filter((p) => (p.state ?? "open") === "open");
  const news = open.flatMap((p) => p.elements ?? []);
  const changed = open.filter((p) => p.op === "change").map((p) => ({ p, was: live.filter((e) => p.ids!.includes(e.id)) })).filter((c) => c.was.length).map((c) => ({ ...c, now: c.was.map((e) => changedBy(e, c.p)) }));
  const removed = open.filter((p) => p.op === "remove").flatMap((p) => live.filter((e) => p.ids!.includes(e.id) && !(e.type === "text" && e.containerId)));
  const all = [...live, ...news, ...changed.flatMap((c) => c.now)];
  if (!all.length) return null;
  const inside = around(all.map(elBox)), box = { x: inside.x - EDGE, y: inside.y - EDGE, width: inside.width + 2 * EDGE, height: inside.height + 2 * EDGE };
  const paint = (list: El[], suggested: boolean) => { const arrows = onArrow(list); return list.map((e) => (e.type === "text" && arrows.has(e.containerId ?? "") ? patch(e) : "") + drawn(e, suggested)).join(""); };
  const svg = [
    paint(live, false),
    ...changed.map(({ p, was, now }) => {
      const a = around(was.map(elBox)), b = around(now.map(elBox)), from = [a.x + a.width / 2, a.y + a.height / 2], to = [b.x + b.width / 2, b.y + b.height / 2];
      // Touching the old one? Cover that too, or it sticks out from under the new one.
      const c = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height ? around([a, b]) : b;
      return `<rect x="${n(c.x - 5)}" y="${n(c.y - 5)}" width="${n(c.width + 10)}" height="${n(c.height + 10)}" rx="6" fill="#fff" stroke="${VIOLET}" stroke-dasharray="3 4"/>${paint(now, true)}`
        + (p.move ? `<path d="M${n(from[0]!)} ${n(from[1]!)}L${n(to[0]!)} ${n(to[1]!)}" stroke="${VIOLET}" stroke-dasharray="2 5" fill="none"/>` : "");
    }),
    paint(news, true),
    ...removed.map((e) => { const b = elBox(e); return `<path d="M${n(b.x - 4)} ${n(b.y - 4)}h${n(b.width + 8)}v${n(b.height + 8)}h${n(-b.width - 8)}ZM${n(b.x)} ${n(b.y)}l${n(b.width)} ${n(b.height)}M${n(b.x + b.width)} ${n(b.y)}l${n(-b.width)} ${n(b.height)}" stroke="${RED}" stroke-width="2" stroke-dasharray="7 5" fill="none"/>`; }),
  ].join("");
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(box.x)} ${n(box.y)} ${n(box.width)} ${n(box.height)}" width="${n(box.width)}" height="${n(box.height)}"><rect x="${n(box.x)}" y="${n(box.y)}" width="100%" height="100%" fill="#fff"/>${svg}</svg>`, box };
}

function fontFiles(): string[] {
  const dir = join(tmpdir(), "td-sketch-fonts");
  mkdirSync(dir, { recursive: true });
  return Object.entries(FONT_FILES).map(([name, data]) => {
    const path = join(dir, `${name}.ttf`);
    if (!existsSync(path)) writeFileSync(path, Buffer.from(data, "base64"));
    return path;
  });
}

/** Null when there is nothing to draw, or when the drawing program isn't installed here. The text list still says it all. */
export async function toPng(elements: El[], parts: Part[] = []): Promise<{ png: string; box: PngBox } | null> {
  const made = toSvg(elements, parts);
  if (!made) return null;
  try {
    const { Resvg } = await import("@resvg/resvg-js");
    const scale = Math.min(2, LONGEST / Math.max(made.box.width, made.box.height));
    const png = new Resvg(made.svg, { fitTo: { mode: "zoom", value: scale }, font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: "Excalifont" } }).render().asPng();
    return { png: Buffer.from(png).toString("base64"), box: { x: made.box.x, y: made.box.y, scale } };
  } catch (err) {
    console.error(`[sketch] no picture: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
