# System map

A Claude artifact that shows guests how the to-do list, the ideas and the agents fit together. Made for New Year's Eve 2026.

- Live, private to Michael: https://claude.ai/artifact/9CMNPV6FQ5kZLR8zYvzHMg (slug `425ed7eb-abe7-41dc-93ac-b46b388b0847`, version `1798718558-6510`)
- Edit `page.html`, then `node build.mjs` and `node check.mjs [folder for pictures]`.
- Publish: copy `dist/system-map.html` to `/tmp`, then use the artifact tool with the slug and `base_version`. If the session
  lacks that tool, start `claude` in tmux in `~/AI/PA/wide`, which has it.
- The three stories are true, with times from `agent_actions`, `task_asks` and `ideas`. Keep it so. No names, money or mail in it.
