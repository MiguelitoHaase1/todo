#!/bin/bash
# launchd runs this every half hour in the day. It puts calendar changes into today's plan (src/day-calendar.ts).
cd "$(dirname "$0")/.." || exit 1
unset SUPABASE_URL SUPABASE_KEY
set -a; . ./.env; set +a
exec /opt/homebrew/bin/node --import tsx src/day-calendar.ts
