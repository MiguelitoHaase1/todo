# Agents learn from one tap per result (c3e49aae)

**Asked:** "Create a flow whereby I give feedback on the agents as they're doing my work in the to-do and they continuously improve how they act", then "just go ahead and build" (card d2bdd351, #todo, 2026-12-23).

**Shipped:** steps 1 and 2 of the plan in the card's doc. "Used it" and "Not quite" on finished work, with four reasons or his own words. Agent edits get "Not quite" next to Good and Undo. `td show --json`, `td work` and the connector hand over `learned`. `td lesson` saves a rule he stated. The Agenda lists every lesson with Keep and Drop. Migration `20261223220000_agent_learning.sql`.

**Not built, as the plan says:** the nightly lesson writer and the Sunday review (wait for about 30 taps), earning the right to act alone (his question in the doc is open), and weak signals such as opened links.

**Checked:** 269 board tests, 175 td tests, the database test with a rollback, and every new button in a browser on an offline copy at 390px, plus sideways scroll at 320px. A review found seven points around quick taps and dates, all fixed. The live connector returns `learned`.

**Not checked:** his iPhone, the signed-in live board, the new line on the Agenda in a browser, and an agent using a real answer.
