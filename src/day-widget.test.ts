/** The day widget (card 17d9b101): what it shows, and how the calendar stays right after 06:30. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dayForWidget } from "./day-widget.ts";
import { applyCalendar, readCalendar, rawEvents, type RawEvent } from "./day-calendar.ts";
import { planProblems, type BrewEvent } from "./brew.ts";

const brief = { goal: "Meet four people", about: "x", left_out: null, headline: "Four good talks, then the kids", line: "Replies in between" };
const peter: BrewEvent = { title: "Peter Rafn, e-conomic", short: "Peter", start: "13:00", end: "14:00", kind: "fixed", link: "https://meet.google.com/abc-defg-hij" };

describe("the widget's day", () => {
  it("gives the headline, the small line and the events in order, as moments", () => {
    const d = dayForWidget({ brief, events: [peter, { title: "Meditate", start: "09:00", end: "09:20", kind: "routine" }] }, "2026-12-15");
    assert.equal(d.headline, "Four good talks, then the kids");
    assert.equal(d.line, "Replies in between");
    assert.deepEqual(d.events.map((e) => e.short), ["Meditate", "Peter"]);
    assert.equal(d.events[1].start, "2026-12-15T12:00:00.000Z"); // 13:00 in Copenhagen, winter
    assert.equal(d.events[1].routine, false);
  });
  it("knows summer time", () => {
    assert.equal(dayForWidget({ brief, events: [peter] }, "2027-07-01").events[0].start, "2027-07-01T11:00:00.000Z");
  });
  it("uses the goal when a plan has no headline, and says when there is no plan", () => {
    assert.equal(dayForWidget({ brief: { goal: "Rest", about: "x" }, events: [] }, "2026-12-15").headline, "Rest");
    assert.deepEqual(dayForWidget(null, "2026-12-15"), { date: "2026-12-15", headline: null, line: null, events: [] });
  });
  it("makes a short name when none is given", () => {
    const short = (title: string) => dayForWidget({ brief, events: [{ ...peter, short: undefined, title }] }, "2026-12-15").events[0].short;
    assert.equal(short("Meet Michael — jacob@appliedfutures.io"), "Jacob");
    assert.equal(short("Tennis"), "Tennis");
    assert.equal(short("Metamorphic and Mike"), "Metamorphic");
  });
  it("only passes on links a widget may open", () => {
    const link = (l: string) => dayForWidget({ brief, events: [{ ...peter, link: l }] }, "2026-12-15").events[0].link;
    assert.equal(link("https://meet.google.com/abc-defg-hij"), "https://meet.google.com/abc-defg-hij");
    assert.equal(link("https://legora.zoom.us/j/991?pwd=a1"), "https://zoom.us/j/991?pwd=a1");
    assert.equal(link("https://teams.microsoft.com/meet/369?p=x"), "https://teams.microsoft.com/meet/369?p=x");
    assert.equal(link("https://evil.com/meet.google.com/abc-defg-hij"), null);
    assert.equal(link("https://zoom.us.evil.com/j/1"), null);
  });
});

describe("a plan for the widget", () => {
  const p = (b: object, e: BrewEvent[] = []) => planProblems({ brief: { ...brief, ...b }, events: e, slots: [] }, [], "2026-12-15");
  it("needs a short headline", () => {
    assert.deepEqual(p({}), []);
    assert.match(p({ headline: "" })[0], /headline/);
    assert.match(p({ headline: "x".repeat(45) })[0], /headline/);
    assert.match(p({ line: "x".repeat(37) })[0], /line/);
    assert.match(p({}, [{ ...peter, short: "Peter from e-conomic" }])[0], /short/);
  });
});

const raw = (over: Partial<RawEvent> = {}): RawEvent => ({ id: "1", title: "Kaffe", start: "13:00", end: "14:00", others: true, ...over });

describe("the calendar after 06:30", () => {
  it("changes nothing when the calendar didn't change", () => {
    assert.deepEqual(applyCalendar([peter], [raw()], [raw()]), [peter]);
  });
  it("moves a meeting and keeps the good name", () => {
    assert.deepEqual(applyCalendar([peter], [raw()], [raw({ start: "15:00", end: "15:30" })]), [{ ...peter, start: "15:00", end: "15:30" }]);
  });
  it("moves a meeting that is in twice only once, and only when no copy stays behind", () => {
    const a = raw(), b = raw({ id: "2", title: "Peter Rafn, e-conomic", others: false });
    assert.deepEqual(applyCalendar([peter], [a, b], [{ ...a, start: "15:00", end: "16:00" }, b]).map((e) => e.start), ["15:00"]);
  });
  it("adds a new one and drops a cancelled one", () => {
    const now = applyCalendar([peter], [raw()], [raw({ id: "9", title: "Anna", start: "10:00", end: "10:30", link: "https://meet.google.com/a-b-c" })]);
    assert.deepEqual(now, [{ title: "Anna", start: "10:00", end: "10:30", kind: "fixed", link: "https://meet.google.com/a-b-c" }]);
  });
  it("leaves alone what Michael said about the plan", () => {
    const busy: BrewEvent = { title: "Dentist", start: "08:00", end: "09:00", kind: "routine" };
    // Kaffe was taken out of the plan by him, Dentist put in. The calendar itself is unchanged.
    assert.deepEqual(applyCalendar([busy], [raw()], [raw()]), [busy]);
  });
  it("doesn't add a second copy of a meeting that is there", () => {
    assert.deepEqual(applyCalendar([peter], [raw()], [raw(), raw({ id: "2", title: "Peter", others: false })]), [peter]);
  });
});

describe("reading the calendar", () => {
  const g = (over: object = {}) => ({ id: "x", status: "confirmed", summary: "Kaffe", start: { dateTime: "2026-12-15T13:00:00+01:00" }, end: { dateTime: "2026-12-15T14:00:00+01:00" }, ...over });
  it("takes timed events of that day, with the call link and who else is there", () => {
    const [e] = rawEvents({ timeZone: "Europe/Copenhagen", events: [g({ hangoutLink: "https://meet.google.com/abc-defg-hij", attendees: [{ self: true }, { email: "p@x.dk" }] })] }, "2026-12-15");
    assert.deepEqual(e, { id: "x", title: "Kaffe", start: "13:00", end: "14:00", others: true, link: "https://meet.google.com/abc-defg-hij" });
  });
  it("skips cancelled, declined, all-day and other days", () => {
    const list = [g({ status: "cancelled" }), g({ summary: "Cancelled: Heyra" }), g({ attendees: [{ self: true, responseStatus: "declined" }] }),
      g({ start: { date: "2026-12-15" }, end: { date: "2026-12-16" } }), g({ start: { dateTime: "2026-12-14T13:00:00+01:00" } })];
    assert.deepEqual(rawEvents({ timeZone: "Europe/Copenhagen", events: list }, "2026-12-15"), []);
  });
  it("an empty calendar is empty, anything else that is odd is an error", () => {
    assert.deepEqual(rawEvents({ timeZone: "Europe/Copenhagen" }, "2026-12-15"), []);
    assert.throws(() => rawEvents({ error: "sign in" }, "2026-12-15"));
    assert.throws(() => rawEvents({ timeZone: "x", events: [], nextPageToken: "p" }, "2026-12-15"));
  });
  it("reads the tool's own answer, never the model's words", () => {
    const line = (c: object, type = "user") => JSON.stringify({ type, message: { content: [c] } });
    const use = line({ type: "tool_use", id: "t1", name: "mcp__claude_ai_Google_Calendar__list_events", input: {} }, "assistant");
    const ok = line({ type: "tool_result", tool_use_id: "t1", content: '{"timeZone":"Europe/Copenhagen"}' });
    assert.deepEqual(readCalendar([use, ok, ""].join("\n")), { timeZone: "Europe/Copenhagen" });
    assert.throws(() => readCalendar(line({ type: "text", text: '{"timeZone":"x"}' }, "assistant")));
    assert.throws(() => readCalendar([use, line({ type: "tool_result", tool_use_id: "t1", is_error: true, content: "no" })].join("\n")));
  });
});
