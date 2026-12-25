// The server can wrap its JSON: give back what the tool's text holds.
{ const call = connector.call, json = t => { try { const x = typeof t === "string" ? JSON.parse(t) : t; return typeof x === "object" ? x : null; } catch {} }, inner = d => (d && Object.keys(d).join() === "result" ? json(d.result) : null); connector.call = async (tool, input) => { const r = await call(tool, input), d = inner(r.data) ?? json(r.text) ?? (r.text[0] === "{" ? json("[" + r.text.replace(/\}\s*\n\{/g, "},{") + "]") : null) ?? r.data; return { text: r.text, data: d?.result === null && Object.keys(d).length === 1 ? null : inner(d) ?? d }; }; }
// Load by tap, for a phone that thinks this tool changes things (an old tool list, or the connector set to ask first). The guide's version
// stayed that way for good. This one tries by itself at each load, and one answer without a second tap ends it.
const read = async (ctx, tool, input) => {
  const s = ctx.state, second = s.tapUntil > ctx.now;
  if (second && !ctx.isTap) return null;
  if (second) input = s.tapInput;
  try { const r = await connector.call(tool, input); s.tapUntil = 0; if (!second) s.byTap = s.tapInput = null; return s.byTap && !r.text && !r.data ? null : r; }
  catch (e) {
    if (e.confirm) { if (ctx.isTap) { s.tapUntil = ctx.now + 20000; s.tapInput = input; } } else if (!e.message.endsWith("only in an action, after a tap")) throw e;
    s.byTap = true; return null; } };

const EVERY = 30, DAY_PAGE = "https://pwa-seven-rosy.vercel.app/day", CALL = /^https:\/\/(meet\.google\.com|zoom\.us|teams\.microsoft\.com)\/[^\s\\]+$/;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayKey = (ms, ctx) => formatOf("sv-SE", { timeZone: ctx.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
const clock = (ms, ctx) => formatOf("en-GB", { timeZone: ctx.timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(ms)).replace(/^0/, "");
const dateOf = (ctx, month = "short") => formatOf("en-GB", { timeZone: ctx.timeZone, weekday: month, day: "numeric", month }).format(new Date(ctx.now));

// A front page: white paper, a serif headline, one thin rule, the times in small type under it. Coral marks the next one.
const PAPER = { light: "#FFFDF8", dark: "#1B1815" }, INK = { light: "#1D1A16", dark: "#F3EEE4" }, GRAY = { light: "#1D1A16B3", dark: "#F3EEE4B3" }, MUTED = { light: "#1D1A169E", dark: "#F3EEE48C" }, CORAL = { light: "#B24A28", dark: "#F0946F" };
const FULL = { maxWidth: "infinity", maxHeight: "infinity" }, LEFT = { maxWidth: "infinity", frameAlign: "leading" }, P = { privacy: true };
const t = (s, font, weight = "regular", o = {}) => Text(String(s), { font, weight, color: INK, lineLimit: 1, ...o });
const page = { containerBackground: { linear: [PAPER, PAPER] }, tint: CORAL, color: INK, padding: 4, ...FULL };
const rule = () => Rectangle({ fill: INK, height: 1, maxWidth: "infinity" });

// A habit that is done (Meditate) makes room for the rest of the day.
const today = ctx => { const s = ctx.state; if (s.date === dayKey(ctx.now, ctx)) { const rest = s.events.filter(e => !(e.routine && e.b <= ctx.now)); return { headline: s.headline, line: s.line, events: rest }; } return { headline: null, line: null, events: [] }; };
const isPast = (e, ctx) => e.b <= ctx.now;
// The one to look at: what runs now, or the next one from 10 minutes before it starts.
const pick = (list, now) => { const on = list.findLast(e => e.a <= now && e.b > now), next = list.find(e => e.a > now); return on && !(next && next.a - now <= 600000 && now - on.a >= 600000) ? on : next; };
const title = ctx => today(ctx).headline ?? (ctx.state.at ? "Today's headline comes at 6:30" : "Your day at a glance");
const target = e => (e.link && CALL.test(e.link) ? e.link : DAY_PAGE);
const nameColor = (e, it, ctx) => (isPast(e, ctx) ? MUTED : e === it ? CORAL : INK);

const refresh = ctx => { const s = ctx.state, waits = s.tapUntil > ctx.now, load = s.byTap;
  return Button({ action: "refresh" }, waits || load ? t(waits ? "Tap again" : "Load", 13, "semibold", { color: CORAL, width: 72, height: 32, frameAlign: "topTrailing" })
    : Icon("arrow-clockwise", { label: "Refresh", font: 17, color: GRAY, width: 32, height: 32, frameAlign: "topTrailing" })); };
// The date and what fills the time around the meetings.
const kicker = (ctx, month) => { const line = today(ctx).line; return HStack({ spacing: 8, height: 18, padding: { trailing: ctx.state.byTap ? 80 : 40 }, ...LEFT }, t(dateOf(ctx, month), 15, "semibold", { color: CORAL, fixedSize: true }), line ? t(line, 15, "regular", { color: GRAY, ...P, ...LEFT }) : Spacer()); };
const headline = (ctx, font, lines, o = {}) => t(title(ctx), font, "bold", { design: "serif", lineLimit: lines, minScale: 0.8, textAlign: "leading", accentable: true, height: Math.ceil(font * 1.22) * lines, maxWidth: "infinity", frameAlign: "topLeading", ...P, ...o });
const none = ctx => t(today(ctx).headline ? "Nothing in the calendar" : ctx.state.at ? "No plan yet" : "Opening", 13, "regular", { color: GRAY });
const call = (e, font = 17) => Icon("video-camera", { label: "Video call", font, style: "fill", color: "accent" });

// Small shows 1 event and medium 4. The arrow turns to the rest, and the next one is always in the first picture.
const turned = (ctx, n) => { const all = today(ctx).events, it = pick(all, ctx.now), i = Math.max(0, it ? all.indexOf(it) : 0), pages = Math.ceil(all.length / n), start = n === 1 ? i : Math.floor(i / n), p = (start + (ctx.state.turn[ctx.family] ?? 0)) % Math.max(1, pages); return all.slice(p * n, p * n + n); };
const more = (ctx, n) => (today(ctx).events.length > n ? Button({ action: "turn" }, Icon("caret-right", { label: "More of the day", font: 17, color: GRAY, width: 32, height: 32, frameAlign: "trailing" })) : null);
const column = (e, it, ctx, w) => Link(target(e), VStack({ align: "leading", spacing: 2, width: w, height: 40, frameAlign: "leading" }, HStack({ spacing: 5, height: 20 }, t(clock(e.a, ctx), 13, "regular", { color: isPast(e, ctx) ? MUTED : GRAY, monospacedDigit: true, ...P }), e.link && !isPast(e, ctx) ? call(e) : null),
  t(e.short, 13, "semibold", { color: nameColor(e, it, ctx), minScale: 0.7, width: w - 6, frameAlign: "leading", ...P })));
const row = (e, it, h, ctx) => Link(target(e), HStack({ spacing: 0, height: h, ...LEFT }, t(clock(e.a, ctx), 15, "regular", { color: isPast(e, ctx) ? MUTED : GRAY, monospacedDigit: true, width: 52, frameAlign: "leading", ...P }),
  t(e.title, 15, "semibold", { color: nameColor(e, it, ctx), ...LEFT, ...P }),
  isPast(e, ctx) ? null : e.link ? t("Join", 15, "semibold", { color: CORAL, fixedSize: true, padding: { leading: 8 } }) : e.place && e.place.length + e.title.length < 27 ? t(e.place, 15, "regular", { color: GRAY, fixedSize: true, padding: { leading: 8 }, ...P }) : null));
const rows = (ctx, room, max) => { const all = today(ctx).events, it = pick(all, ctx.now); if (!all.length) return VStack({ ...FULL, frameAlign: "topLeading", padding: { top: 10 } }, none(ctx));
  const n = Math.min(max, all.length), h = all.length > max ? Math.floor((room - 24) / (max - 1)) : Math.min(44, Math.floor(room / n)); return List({ id: "day", spacing: 0 }, all.map(e => row(e, it, h, ctx))); };
// The day as a line from 7 to 21: how full it is, and where the air is.
const strip = (ctx, w) => { const at = h => { const d = new Date(ctx.now); d.setHours(h, 0, 0, 0); return d.getTime(); }, from = at(7), span = at(21) - from, x = ms => Math.max(0, Math.min(1, (ms - from) / span)) * w, it = pick(today(ctx).events, ctx.now);
  return VStack({ align: "leading", spacing: 6, width: w }, ZStack({ align: "leading", width: w, height: 20, label: "The day from 7 to 21" }, Rectangle({ fill: { color: INK, opacity: 0.15 }, width: w, height: 2 }),
    today(ctx).events.map(e => Rectangle({ fill: e === it ? CORAL : INK, opacity: isPast(e, ctx) ? 0.35 : 1, width: Math.max(4, x(e.b) - x(e.a) - 2), height: 16, offset: { x: x(e.a), y: 0 }, ...P }))),
    HStack({ spacing: 0, width: w }, t("7:00", 13, "regular", { color: MUTED }), Spacer(), t("14:00", 13, "regular", { color: MUTED }), Spacer(), t("21:00", 13, "regular", { color: MUTED }))); };
const top = (ctx, kid) => ZStack({ ...page, align: "topTrailing" }, kid, refresh(ctx));

widget = {
  layout: 2,
  initialState: { date: null, headline: null, line: null, events: [], at: 0, turn: {}, byTap: null, tapUntil: 0, tapInput: null },
  refreshMinutes: EVERY,
  async load(ctx) {
    const r = await read(ctx, "day_view", { date: dayKey(ctx.now, ctx) });
    if (!r) return;
    const d = r.data;
    if (!d || typeof d.date !== "string" || !Array.isArray(d.events)) throw new Error("day_view gave another shape");
    const text = v => (typeof v === "string" && v ? v : null);
    Object.assign(ctx.state, { turn: {}, date: d.date, headline: text(d.headline), line: text(d.line), at: ctx.now, events: d.events.map(e => ({ title: text(e?.title) ?? "Busy", short: text(e?.short) ?? "Busy", a: Date.parse(e?.start), b: Date.parse(e?.end), place: text(e?.place), link: CALL.test(e?.link ?? "") ? e.link : null, routine: e?.routine === true })).filter(e => e.b > e.a).sort((x, y) => x.a - y.a).slice(0, 14) });
  },
  timeline(ctx) { const s = ctx.state, d = new Date(ctx.now), at = today(ctx).events.filter(e => e.b > ctx.now).slice(0, 6).flatMap(e => [e.a - 600000, e.a, e.b]);
    return [...new Set([...at, s.tapUntil || 0, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() + 1000])].filter(x => x > ctx.now).sort((x, y) => x - y).slice(0, 20).map(at => ({ at, state: {} })); },
  leftOut: { small: ["refresh"], large: ["turn"], extraLarge: ["turn"] },
  relevantNow(ctx) { return today(ctx).events.some(e => e.link && ctx.now >= e.a - 600000 && ctx.now < e.a + 600000); },
  actions: { async refresh(ctx) { ctx.isTap = true; return widget.load(ctx); }, async turn(ctx) { ctx.state.turn[ctx.family] = (ctx.state.turn[ctx.family] ?? 0) + 1; } },
  render(ctx) {
    const f = ctx.family, all = today(ctx).events, it = pick(all, ctx.now);
    if (f === "small") {
      const s = ctx.state, e = turned(ctx, 1)[0], foot = s.byTap ? refresh(ctx) : e && (it || s.turn.small) ? HStack({ spacing: 0, height: 44, ...LEFT }, Link(target(e), VStack({ align: "leading", spacing: 4, height: 44, ...LEFT }, t(e.a <= ctx.now && !isPast(e, ctx) ? "Now" : clock(e.a, ctx), 15, "regular", { color: isPast(e, ctx) ? MUTED : GRAY, ...P }), HStack({ spacing: 4, height: 20 }, e.link && !isPast(e, ctx) ? call(e) : null, t(e.short, 15, "semibold", { color: nameColor(e, it, ctx), ...P })))), more(ctx, 1)) : HStack({ spacing: 0, height: 44, ...LEFT }, t(all.length ? "All done" : today(ctx).headline ? "No meetings" : dateOf(ctx), 15, "regular", { color: GRAY, ...LEFT }), more(ctx, 1));
      return VStack({ ...page, align: "leading", spacing: 0 }, headline(ctx, 17, 3), Spacer({ minLength: 0 }), rule(), HStack({ height: 44, ...LEFT, frameAlign: "bottomLeading" }, foot));
    }
    if (f === "medium") return top(ctx, VStack({ align: "leading", spacing: 0, ...FULL }, kicker(ctx), headline(ctx, 20, 2, { margin: { top: 4 }, padding: { trailing: 28 } }), Spacer({ minLength: 0 }), rule(),
      all.length ? HStack({ spacing: 0, padding: { top: 8 }, ...LEFT }, turned(ctx, 4).map(e => column(e, it, ctx, all.length > 4 ? 67 : 75)), Spacer({ minLength: 0 }), more(ctx, 4)) : HStack({ height: 48, ...LEFT }, none(ctx))));
    if (f === "extraWide") { const w = Math.floor((ctx.width - 72) / 2); return top(ctx, HStack({ align: "top", spacing: 32, ...FULL }, VStack({ align: "leading", spacing: 0, width: w, maxHeight: "infinity", frameAlign: "topLeading" }, kicker(ctx, "long"), headline(ctx, 34, 4, { margin: { top: 8 } }), Spacer(), strip(ctx, w)), VStack({ align: "leading", spacing: 0, padding: { top: 32 }, ...FULL }, rule(), rows(ctx, 280, 7)))); }
    const big = f === "extraLarge", w = ctx.width - 40;
    return top(ctx, VStack({ align: "leading", spacing: 0, ...FULL }, kicker(ctx), headline(ctx, big ? 34 : 28, 3, { margin: { top: 6, bottom: 8 } }), big ? VStack({ padding: { bottom: 14 } }, strip(ctx, w)) : null, rule(), rows(ctx, big ? 294 : 180, big ? 8 : 5)));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    rectangular: ctx => { const it = pick(today(ctx).events, ctx.now); return VStack({ align: "leading", spacing: 0, ...LEFT }, t(title(ctx), 15, "semibold", { lineLimit: it ? 2 : 3, minScale: 0.75, color: "primary", ...P }), it ? t(clock(it.a, ctx) + " " + it.short, 15, "regular", { color: "secondary", ...P }) : null); },
    inline: ctx => { const it = pick(today(ctx).events, ctx.now); return Text(it ? clock(it.a, ctx) + " " + it.short : "Day is clear", { privacy: true }); },
    circular: ctx => { const it = pick(today(ctx).events, ctx.now); return VStack({ spacing: 0 }, t(it ? "Next" : "Free", 13, "regular", { color: "secondary" }), it ? t(clock(it.a, ctx), 15, "semibold", { minScale: 0.6, color: "primary", ...P }) : Icon("check", { label: "Nothing more today", font: 17 })); },
  },
};
