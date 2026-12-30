// The rules of save-idea, without the database, so they can be tested.
//
// Every answer is one short line of plain text: the iPhone shortcut shows it as it is.

export const MAX_CHARS = 20_000;

export interface Deps {
  tokenOk(candidate: string): Promise<boolean>;
  /** Saving words that are already there must succeed and add nothing. */
  save(idea: { text: string; source: string }): Promise<void>;
}

const say = (line: string, status: number) =>
  new Response(line, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return say("Not saved: use POST", 405);
  try {
    const token = (req.headers.get("x-idea-token") ?? "").trim();
    if (!token || !(await deps.tokenOk(token))) return say("Not saved: wrong token", 401);

    const body = await req.json().catch(() => null);
    if (typeof body?.text !== "string") return say("Not saved: no text field", 400);
    const text = body.text.trim();
    if (!text) return say("Not saved: no text came through", 400);
    if (text.length > MAX_CHARS) return say("Not saved: too long", 413);

    const source = typeof body.source === "string" ? body.source.trim().slice(0, 40) : "";
    await deps.save({ text, source: source || "iphone" });
    return say("Saved", 200);
  } catch (e) {
    // The idea's own words stay out of the log.
    console.error("save-idea failed:", e instanceof Error ? e.message : JSON.stringify(e));
    return say("Not saved: server error, try again", 500);
  }
}
