#!/bin/bash
# launchd starts this every minute. It loads the board's settings and renders one waiting listen, if there is one.
cd "$(dirname "$0")/.." || exit 1
unset SUPABASE_URL SUPABASE_KEY
set -a; . ./.env; set +a
exec /opt/homebrew/bin/node bin/card-audio.mjs
