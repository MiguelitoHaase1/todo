#!/bin/bash
# launchd runs this at 14:00 and every hour after. It adds what is new to today's recap (src/day-recap.ts).
cd "$(dirname "$0")/.." || exit 1
unset SUPABASE_URL SUPABASE_KEY
set -a; . ./.env; set +a
exec /opt/homebrew/bin/node --import tsx src/day-recap.ts "$@"
