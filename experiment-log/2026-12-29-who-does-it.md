# Who does a card: him, AI first, or AI alone (fe10ca3e)

**Asked:** "group tasks in the to-do list into tasks that have to be done by me, tasks that can be prepared by an AI, and then tasks that the AI can do fully end-to-end. Perhaps just give them different colors and a filtering function" (#todo, 2026-12-29).

**Shipped:** `tasks.who` (`me`, `prep`, `ai`) and `tasks.who_fixed`. `bin/card-who.mjs` fills in empty ones with Sonnet, started every minute by `card-topics.sh`. He corrects it on the card under "Who does it", or an agent does with `td edit <id> --who`. Both set `who_fixed`, and those cards are the sorter's examples. The board shows a coloured strip per card and a filter row above the Kanban, also on the map.

**Choices:** sending, paying, booking and choosing are his, so such a card is `prep`, never `ai`. The filter is not remembered. A card not sorted yet shows under every filter. A drag under a filter keeps the hidden cards in place.

**Not checked:** his iPhone and the signed-in live board. The checks ran on an offline copy at 390px, 320px and 1280px.
