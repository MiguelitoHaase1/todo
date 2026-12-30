# A recap that grows every hour (b20c49a9)

**Asked:** "after 2 pm, every hour, you should do a little recap: just append a little bit more to that recap so you always have the data available" and "a copy context button" (#router, 2026-12-30). No audio.

**Shipped:** launchd `com.haase.day-recap` runs `src/day-recap.ts` at 14:00 and every hour to 23:00. It reads task changes, mail, meeting notes (Wispr Flow) and Discord since the last look, and adds one update to `brew_days.recap_log`. The first one covers the day from midnight. The Recap tab shows the updates and copies the whole day: goal, calendar, done, open, every update, his own notes.

**Choices:** a quiet hour adds no text, only the time. `#my-money` and `#system` are never read, and the prompt leaves out private money amounts, because he pastes the text into other chats. A source that was down is read from where it was last seen, and the page names it.

**Found:** Supabase returns times with `+00:00`. Unescaped in a query that is a 400, so only the second run of a day failed.

**Not covered:** after 23:00. Conversations in claude.ai or ChatGPT. The old 18:00 recap (public page, with audio) stays paused.

**Log:** `~/Library/Logs/day-recap.log`. Run by hand: `bin/day-recap.sh --now`.
