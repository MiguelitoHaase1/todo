/**
 * Tabs, notes and proposals in the database. Its functions hold the rules:
 * supabase/migrations/20261227200000_sketch_tabs_proposals.sql. An agent can
 * add notes and propose; only Michael's own sign-in accepts.
 */

import { around, changeNote, describe, elBox, makeNote, readItems, stateOf, type El, type Item, type NoteInput, type PngBox } from "./sketch.ts";
import { toPng } from "./sketch-picture.ts";
import { compile, type Part, type Shape } from "./sketch-shapes.ts";
import { sbRpc, sbSelect } from "./supabase.ts";

interface TabRow {
  id: string; task_id: string; name: string; pending: boolean; elements: El[]; items: number; rev: number;
  png: string | null; png_rev: number; png_box: PngBox | null; updated_by: string; updated_at: string;
}
export interface ProposalRow {
  id: string; task_id: string; tab_id: string; agent: string; say: string; parts: Part[]; round: number;
  status: "open" | "accepted" | "rejected" | "replaced"; feedback: string | null; asked_at: string | null; created_at: string;
}
type TabHead = Pick<TabRow, "id" | "name" | "pending" | "items" | "updated_by">;

const tabsOf = (taskId: string) => sbSelect<TabHead>("sketch_tabs", `task_id=eq.${taskId}&hidden_at=is.null`, "place.asc", "id,name,pending,items,updated_by");
const emptyTab = (taskId: string): TabRow =>
  ({ id: taskId, task_id: taskId, name: "Sketch", pending: false, elements: [], items: 0, rev: 0, png: null, png_rev: 0, png_box: null, updated_by: "Michael", updated_at: "" });

/** By name or id. Without one: the only tab there is, or the first for reading. */
export function pickTab<T extends { id: string; name: string }>(tabs: T[], wanted: string | undefined, mustSay: boolean): T | undefined {
  const names = tabs.map((t) => `"${t.name}"`).join(", ");
  if (!wanted) {
    if (mustSay && tabs.length > 1) throw new Error(`This card has ${tabs.length} tabs, so say which: ${names}.`);
    return tabs[0];
  }
  const hits = tabs.filter((t) => t.id === wanted || t.name.toLowerCase() === wanted.trim().toLowerCase());
  if (hits.length !== 1) throw new Error(hits.length ? `More than one tab is called "${wanted}". Use its id: ${hits.map((t) => t.id).join(", ")}.` : `No tab "${wanted}". There is ${names || "none yet"}.`);
  return hits[0];
}

async function fullTab(taskId: string, wanted?: string, mustSay = false): Promise<TabRow> {
  const head = pickTab(await tabsOf(taskId), wanted, mustSay);
  if (!head) return emptyTab(taskId);
  return (await sbSelect<TabRow>("sketch_tabs", `id=eq.${head.id}`))[0]!;
}

// ── Reading ───────────────────────────────────────────────────────────────

export interface Sketch {
  task_id: string;
  tab: string;
  tabs: { id: string; name: string; items: number; suggested?: true }[];
  updated_by: string;
  updated_at: string;
  text: string;
  list: Omit<Item, "ids">[];
  /** "his browser", or "td" when that one was missing or older than the drawing. */
  picture_from: string | null;
  /** Turns a pixel in the picture into a place on the drawing. */
  picture_scale: string | null;
  /** Something changed after the picture was made, and a new one couldn't be made here. */
  picture_is_behind: boolean;
  proposal: { id: string; by: string; say: string; state: string } | null;
  png: string | null;
}

const scaleText = (b: PngBox) => `drawing x = ${Math.round(b.x)} + pixel x / ${+b.scale.toFixed(3)}, drawing y = ${Math.round(b.y)} + pixel y / ${+b.scale.toFixed(3)}`;

export async function readSketch(taskId: string, wanted?: string): Promise<Sketch | null> {
  const tabs = await tabsOf(taskId);
  if (!tabs.length) return null;
  const tab = await fullTab(taskId, wanted);
  const [open] = await sbSelect<ProposalRow>("task_sketch_proposals", `tab_id=eq.${tab.id}&status=eq.open`);
  if (!tab.items && !open && tabs.length === 1) return null;
  const items = readItems(tab.elements), behind = !tab.png || tab.png_rev < tab.rev;
  const made = behind ? await toPng(tab.elements) : null;
  const png = made?.png ?? tab.png, box = made?.box ?? tab.png_box;
  return {
    task_id: taskId, tab: tab.name, tabs: tabs.map((t) => ({ id: t.id, name: t.name, items: t.items, ...(t.pending && { suggested: true as const }) })),
    updated_by: tab.updated_by, updated_at: tab.updated_at, text: describe(items), list: items.map(({ ids: _ids, ...i }) => i), png,
    picture_from: made ? "td" : png ? "his browser" : null, picture_scale: png && box ? scaleText(box) : null, picture_is_behind: !!png && behind && !made,
    proposal: open ? { id: open.id, by: open.agent, say: open.say, state: stateOf(open) } : null,
  };
}

// ── Notes ─────────────────────────────────────────────────────────────────

export interface Saved { note_id: string; task_id: string; tab: string; x: number; y: number }

async function saveNote(tab: TabRow, elements: El[], agent: string): Promise<Saved> {
  const { lost } = await sbRpc<{ lost: string[] }>("sketch_tab_save", { p_tab: tab.id, p_elements: elements, p_agent: agent });
  if (lost.length) throw new Error("Someone changed that note at the same moment, so yours wasn't saved. Read the sketch again and retry.");
  const box = around(elements.map(elBox));
  return { note_id: elements.find((e) => e.type === "text")!.id, task_id: tab.task_id, tab: tab.name, x: Math.round(box.x), y: Math.round(box.y) };
}
export async function addNote(taskId: string, input: NoteInput, wanted?: string): Promise<Saved> {
  const tab = await fullTab(taskId, wanted, true);
  return saveNote(tab, makeNote(tab.elements, input), input.agent);
}
export async function editNote(taskId: string, noteId: string, input: Omit<NoteInput, "say"> & { say?: string }, wanted?: string): Promise<Saved> {
  const tab = await fullTab(taskId, wanted, true);
  return saveNote(tab, changeNote(tab.elements, noteId, input), input.agent);
}

// ── Proposals ─────────────────────────────────────────────────────────────

export interface Proposal { say: string; shapes: Shape[] }

export interface Proposed {
  /** null: only tried, nothing is on his board. */
  proposal_id: string | null;
  tab: string;
  round: number | null;
  parts: string[];
  warnings: string[];
  next: string;
  png: string | null;
}

export async function propose(taskId: string, input: Proposal, opts: { agent: string; tab?: string; newTab?: string; trial?: boolean }): Promise<Proposed> {
  if (typeof input?.say !== "string" || !input.say.trim()) throw new Error('"say" is missing: one line on what you suggest. He reads it above the drawing.');
  if (input.say.trim().length > 200) throw new Error('"say" is 200 characters at most.');
  if (opts.tab && opts.newTab) throw new Error("An existing tab or a new one, not both.");
  if (opts.newTab !== undefined && (!opts.newTab.trim() || opts.newTab.trim().length > 40)) throw new Error("A tab's name is 1 to 40 characters.");
  const tab = opts.newTab === undefined ? await fullTab(taskId, opts.tab, true) : { ...emptyTab(taskId), name: opts.newTab.trim() };
  const { parts, warnings } = compile(input.shapes, tab.elements, opts.agent);
  const picture = await toPng(tab.elements, parts);
  const said = parts.map((p) => `${p.key}: ${p.label}`);
  if (opts.trial) return { proposal_id: null, tab: tab.name, round: null, parts: said, warnings, png: picture?.png ?? null, next: "Only tried, he can't see it. Look at the picture, fix what's off, then send it without --try." };
  const row = await sbRpc<ProposalRow>("sketch_propose", {
    p_task_id: taskId, p_tab: opts.newTab === undefined ? tab.id : null, p_new_tab: opts.newTab?.trim() ?? null, p_agent: opts.agent, p_say: input.say.trim(), p_parts: parts,
  });
  return {
    proposal_id: row.id, tab: tab.name, round: row.round, parts: said, warnings, png: picture?.png ?? null,
    next: `It is on his drawing now, for him to accept or reject. Tell him on the card: td work ${taskId} --agent "${opts.agent}" --ready --thread "Sketch" --say "${input.say.trim().replaceAll('"', "'")}" --needs "Look at my suggestion in the sketch"`,
  };
}

export interface ProposalState {
  proposal_id: string;
  task_id: string;
  tab: string;
  by: string;
  say: string;
  round: number;
  state: string;
  his_words: string | null;
  accepted: string[];
  rejected: string[];
  open: string[];
  next: string;
  png: string | null;
}

/** By its own id, or a card's newest one. */
export async function readProposal(by: { id?: string; taskId?: string }): Promise<ProposalState | null> {
  const [row] = await sbSelect<ProposalRow>("task_sketch_proposals", by.id ? `id=eq.${encodeURIComponent(by.id)}` : `task_id=eq.${by.taskId}&limit=1`, by.id ? undefined : "created_at.desc");
  if (!row) return null;
  const [tab] = await sbSelect<TabRow>("sketch_tabs", `id=eq.${row.tab_id}`);
  const list = (state: Part["state"]) => row.parts.filter((p) => p.state === state).map((p) => `${p.key}: ${p.label}`);
  const picture = await toPng(tab?.elements ?? [], row.status === "open" ? row.parts : []);
  return {
    proposal_id: row.id, task_id: row.task_id, tab: tab?.name ?? "?", by: row.agent, say: row.say, round: row.round, state: stateOf(row), his_words: row.feedback,
    accepted: list("accepted"), rejected: list("rejected"), open: list("open"), png: picture?.png ?? null,
    next: row.status === "open" && row.asked_at
      ? "Make the next round with td sketch propose, same tab. It takes the place of the open parts. What he accepted is part of the drawing now, so don't propose it again; td sketch lists it with its new ids. Leave out what he rejected."
      : row.status === "open" ? "Wait for him. A new round of yours would take this one's place." : "Nothing is waiting here.",
  };
}
