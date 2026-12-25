/**
 * Keeps today's meetings right after the 06:30 plan (card 17d9b101). launchd com.haase.day-calendar
 * runs it every half hour in the day.
 *
 * Claude Code has the calendar connector, this script has not. So a small model makes one call,
 * `list_events`, the only tool it is allowed. We read the tool's own answer, never the model's words.
 * Only what changed in the calendar since the last look changes in the plan: the good names from the
 * morning stay, and so does what Michael said on the page ("that one is off").
 */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrewEvent } from "./brew.ts";
import { sbSelect, sbUpdate } from "./supabase.ts";

const ZONE = "Europe/Copenhagen";
const CALENDAR = "haase210482@gmail.com";
const TOOL = "mcp__claude_ai_Google_Calendar__list_events";
const SEEN = join(homedir(), ".local/state/day-calendar");

export interface RawEvent { id: string; title: string; start: string; end: string; others: boolean; link?: string; place?: string }
interface GoogleEvent {
  id: string; status?: string; summary?: string; location?: string; eventType?: string; hangoutLink?: string;
  start?: { dateTime?: string }; end?: { dateTime?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
}

const day = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: ZONE });
const clock = (d: Date) => d.toLocaleTimeString("sv-SE", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" });
const same = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start === b.start && a.end === b.end;

/** The timed events of one day that he is going to. Throws when this isn't a calendar answer. */
export function rawEvents(answer: unknown, date: string): RawEvent[] {
  const d = answer as { timeZone?: string; events?: GoogleEvent[]; nextPageToken?: string } | null;
  // Google leaves an empty list out, but always names the time zone.
  if (!d?.timeZone || d.nextPageToken || (d.events !== undefined && !Array.isArray(d.events))) throw new Error("the calendar gave no usable list");
  const out: RawEvent[] = [];
  for (const e of d.events ?? []) {
    if (!e.start?.dateTime || !e.end?.dateTime || e.status === "cancelled" || /^(cancell?ed|aflyst)\b/i.test(e.summary ?? "")) continue;
    if (e.eventType === "workingLocation" || e.attendees?.some((a) => a.self && a.responseStatus === "declined")) continue;
    const from = new Date(e.start.dateTime), to = new Date(e.end.dateTime);
    if (day(from) !== date) continue;
    const link = e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? e.location?.match(/https:\/\/\S*zoom\.us\/j\/\S+/)?.[0];
    const place = e.location && !/https?:/.test(e.location) ? e.location.split(",")[0].trim() : "";
    out.push({
      id: e.id, title: e.summary?.trim() || "Busy", start: clock(from), end: day(to) === date ? clock(to) : "23:59",
      others: !!e.attendees?.some((a) => !a.self), ...(link ? { link } : {}), ...(place ? { place } : {}),
    });
  }
  return out;
}

/** The plan's events with the calendar's changes since the last look. */
export function applyCalendar(plan: BrewEvent[], before: RawEvent[], now: RawEvent[]): BrewEvent[] {
  let events = [...plan];
  const added: RawEvent[] = [];
  // The same meeting is often in twice: his own copy and the invite. The invite is the one that moves.
  const invites = (list: RawEvent[], at: RawEvent) => list.filter((e) => same(e, at));
  const find = (old: RawEvent) => events.find((e) => same(e, old) && e.title === old.title) ?? events.find((e) => same(e, old));

  for (const old of before) {
    const next = now.find((e) => e.id === old.id);
    if (next && same(next, old)) continue;
    const mine = find(old);
    const copyStays = invites(now, old).some((e) => e.id !== old.id);
    if (next) {
      if (mine && (old.others || !copyStays)) events = events.map((e) => (e === mine ? { ...e, start: next.start, end: next.end } : e));
      else if (!mine && !events.some((e) => same(e, next))) added.push(next);
    } else if (mine && (old.others || !copyStays)) events = events.filter((e) => e !== mine);
  }
  for (const e of now) if (!before.some((b) => b.id === e.id)) added.push(e);
  // The one with other people in it first: it has the link.
  for (const e of added.sort((a, b) => Number(b.others) - Number(a.others))) {
    if (events.some((x) => same(x, e))) continue;
    events.push({
      title: e.title, start: e.start, end: e.end, kind: e.others || e.place ? "fixed" : "routine",
      ...(e.place ? { place: e.place } : {}), ...(e.link ? { link: e.link } : {}),
    });
  }
  return events.sort((a, b) => a.start.localeCompare(b.start));
}

/** The answer of list_events out of Claude Code's stream. */
export function readCalendar(stream: string): unknown {
  let id = "";
  let found: unknown;
  for (const line of stream.split("\n")) {
    if (!line.trim()) continue;
    const content = JSON.parse(line).message?.content;
    for (const c of Array.isArray(content) ? content : []) {
      if (c.type === "tool_use" && c.name === TOOL) id = c.id;
      if (c.type === "tool_result" && id && c.tool_use_id === id) {
        if (c.is_error) throw new Error(`calendar: ${JSON.stringify(c.content).slice(0, 200)}`);
        const text = typeof c.content === "string" ? c.content : c.content?.map((p: { text?: string }) => p.text ?? "").join("");
        found = JSON.parse(text);
      }
    }
  }
  if (!found) throw new Error("the calendar was not read");
  return found;
}

function askCalendar(date: string): Promise<string> {
  const next = new Date(Date.parse(`${date}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10);
  const prompt = `Call the Google Calendar list_events tool once: calendarId "${CALENDAR}", startTime "${date}T00:00:00", endTime "${next}T00:00:00", timeZone "${ZONE}", pageSize 100. Then answer only: done`;
  return new Promise((resolve, reject) => {
    // dontAsk refuses every tool that isn't named here, so an invite's text can't make it do anything.
    const child = execFile(`${homedir()}/.local/bin/claude`, ["-p", "--model", "claude-haiku-5-5", "--tools", "ToolSearch", "--permission-mode", "dontAsk",
      "--allowedTools", `ToolSearch,${TOOL}`, "--disable-slash-commands", "--no-session-persistence", "--output-format", "stream-json", "--verbose"],
    { timeout: 90_000, maxBuffer: 8_000_000 }, (err, stdout) => (err ? reject(new Error(`claude: ${err.message.slice(0, 200)}`)) : resolve(stdout)));
    child.stdin?.end(prompt);
  });
}

export async function refresh(date: string, ask = askCalendar): Promise<string> {
  const now = rawEvents(readCalendar(await ask(date)), date);
  // Read after the slow call, so a plan he changed meanwhile isn't overwritten with an old one.
  const [row] = await sbSelect<{ events: BrewEvent[]; planned_at: string }>("brew_days", `date=eq.${date}`, undefined, "events,planned_at");
  if (!row) return "no plan yet";
  const file = join(SEEN, `${date}.json`);
  let before: RawEvent[] | null = null;
  try { before = JSON.parse(readFileSync(file, "utf8")); } catch { /* the first look today */ }
  const events = before ? applyCalendar(row.events, before, now) : row.events;
  const changed = JSON.stringify(events) !== JSON.stringify(row.events);
  if (changed && !(await sbUpdate("brew_days", `date=eq.${date}&planned_at=eq.${encodeURIComponent(row.planned_at)}`, { events }))) return "the plan changed meanwhile, next time";
  mkdirSync(SEEN, { recursive: true });
  writeFileSync(file, JSON.stringify(now));
  return changed ? `updated: ${events.length} events` : `no change: ${now.length} in the calendar`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(new Date().toISOString(), await refresh(day(new Date()))); } catch (e) { console.error(new Date().toISOString(), (e as Error).message); process.exitCode = 1; }
}
