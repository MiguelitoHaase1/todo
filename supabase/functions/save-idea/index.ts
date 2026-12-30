// Takes one idea from the iPhone shortcut and puts it in public.ideas.
//
// POST {"text": "...", "source": "iphone"} with the header x-idea-token.
// The token is `ideas_token` in Supabase Vault. verify_jwt is off (see config.toml): the phone holds this one
// token and no Supabase key.

import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const UNIQUE_VIOLATION = "23505";

Deno.serve((req) =>
  handle(req, {
    async tokenOk(candidate) {
      const { data, error } = await supabase.rpc("ideas_token_ok", { candidate });
      if (error) throw new Error(error.message);
      return data === true;
    },
    async save(idea) {
      const { error } = await supabase.from("ideas").insert({ description: idea.text, source: idea.source });
      if (error && error.code !== UNIQUE_VIOLATION) throw new Error(`${error.code} ${error.message}`);
    },
  })
);
