# A card's work as yarn (9ef54b09)

**Asked:** "The yarn - but the logic needs to make sense --- and a great design of the actual thread when clicking one is also needed" (#todo, 2026-12-23). Before that: always a Copy context button with guidance for a voice talk.

**Shipped:** board `yarn.js` + `yarn.css` (pwa b450faa), `--thread`, `--from`, `--needs` on `td act`/`td work` and the MCP connector, migration `20261223163000_card_threads.sql`.

**The logic:** one strand is one topic. A knot is his prompt or an agent's work. The end says who moves next: loose is him, a ball of yarn is an agent, a bow is nobody. A strand grows out of another only when an agent said so.

**Checked:** 257 board tests and 172 td tests. Every button in a browser on a copy with made-up data, at 390px and 1280px, and the thread view for sideways scroll at 320px. A review found eight bugs, all fixed.

**Not checked:** his iPhone, the signed-in live board, and an agent naming a thread in a real job.
