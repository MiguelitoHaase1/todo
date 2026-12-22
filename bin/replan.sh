#!/bin/bash
# launchd keeps this running. It loads the board's settings and waits for what Michael says about a plan (src/replan.ts).
cd "$(dirname "$0")/.." || exit 1
unset SUPABASE_URL SUPABASE_KEY
set -a; . ./.env; set +a
exec /opt/homebrew/bin/node --import tsx src/replan.ts "$@"
