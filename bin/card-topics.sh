#!/bin/bash
# launchd starts this every minute. It loads the board's settings and gives new cards their place on the map.
cd "$(dirname "$0")/.." || exit 1
unset SUPABASE_URL SUPABASE_KEY
set -a; . ./.env; set +a
exec /opt/homebrew/bin/node bin/card-topics.mjs
