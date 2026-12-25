/**
 * What the iPhone day widget shows (card 17d9b101): the day's headline, one small line and the
 * calendar. Copied into mcp-server for the tool `day_view`. Pure, so both sides can test it.
 */
import type { BrewBrief, BrewEvent } from "./brew.ts";

export interface WidgetDay {
  date: string;
  /** null = no plan for this day yet. */
  headline: string | null;
  line: string | null;
  events: { title: string; short: string; start: string; end: string; place: string | null; link: string | null; routine: boolean }[];
}

const ZONE = "Europe/Copenhagen";

/** A clock time on a day in Copenhagen, as a moment. */
export function moment(date: string, time: string): string {
  const utc = Date.parse(`${date}T${time}:00Z`);
  const there = Date.parse(`${new Date(utc).toLocaleString("sv-SE", { timeZone: ZONE }).replace(" ", "T")}Z`);
  return new Date(utc - (there - utc)).toISOString();
}

/** An iPhone widget refuses to load when one link goes to a host it doesn't list. So: these three, or none. */
export function callLink(link: string | undefined): string | null {
  if (!link || !URL.canParse(link)) return null;
  const u = new URL(link);
  if (u.protocol !== "https:") return null;
  // A company's own Zoom address opens the same meeting on zoom.us.
  if (/(^|\.)zoom\.us$/.test(u.hostname) && /^\/j\/\d+$/.test(u.pathname)) return `https://zoom.us${u.pathname}${u.search}`;
  if (u.hostname === "meet.google.com" && /^\/[a-z-]+$/.test(u.pathname)) return `https://meet.google.com${u.pathname}`;
  if (u.hostname === "teams.microsoft.com" && /^\/(meet|l\/meetup-join)\//.test(u.pathname)) return u.href;
  return null;
}

/** One word for a narrow column. The planning run writes a better one; this is for events added later. */
export function shortName(title: string): string {
  const mail = title.match(/([\p{L}]+)[\w.+-]*@/u)?.[1];
  const word = mail ?? title.split(/[\s,:/|<>–—-]+/).find((w) => w && !/^(meet|meeting|call|møde|med|with|michael|the)$/i.test(w)) ?? title;
  return (word[0].toUpperCase() + word.slice(1)).slice(0, 11);
}

export function dayForWidget(row: { brief: BrewBrief | null; events: BrewEvent[] | null } | null, date: string): WidgetDay {
  if (!row) return { date, headline: null, line: null, events: [] };
  return {
    date,
    headline: row.brief?.headline?.trim() || row.brief?.goal?.trim() || null,
    line: row.brief?.line?.trim() || null,
    events: [...(row.events ?? [])].sort((a, b) => a.start.localeCompare(b.start)).map((e) => ({
      title: e.title,
      short: e.short?.trim() || shortName(e.title),
      start: moment(date, e.start),
      end: moment(date, e.end),
      place: e.place?.trim() || null,
      link: callLink(e.link),
      routine: e.kind === "routine",
    })),
  };
}
