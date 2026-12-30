# The evening talk, and it saves itself (ed03c529, 9bbe025a)

**Asked:** "I'm going to put on the audio mode and talk about the day based on this context", every evening: success, gratitude, learnings, goals for tomorrow. Then: "use the MCP to actually write it in ... just by saying it" (#todo, 2026-12-30).

**Shipped:** the text from Copy context opens with a guide for the talk (`talk` in `pwa/day.js`). On "wrap up", "save my day" or "make the recap" Claude calls `day_recap_save` on the todo connector. It writes `brew_days.recap_note` and `tomorrow_note`, which the 06:30 plan reads. Without the tool he gets one text to paste.

**Choices:** if something is written for that day already, the tool changes nothing and hands it back, so the two get put together. Only today or yesterday. An open Recap page now shows text saved elsewhere; before, its old empty box would have covered it.

**Checked:** a written test talk with Claude Code through his live connector, with one correction. **Not checked:** voice mode on his iPhone, and whether it asks for approval there.
