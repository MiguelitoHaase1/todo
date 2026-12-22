-- Agent work you can listen to, 2026-12-22 (hypothesis de8f61a1).
--
-- Michael: "every time an agent has acted in an individual card … it adds a little
-- audio podcast version of what it's done that I can always listen to within the
-- card". The agent writes listen_script (td … --listen file), or bin/card-audio.mjs
-- on the Mac mini writes one. That job renders it with the local voice and puts
-- the file in the private task-files bucket.

alter table public.agent_actions
  add column if not exists listen_script text check (length(listen_script) <= 8000),
  add column if not exists audio_path    text,
  add column if not exists audio_seconds int,
  -- when the job took it, so a crash can't make it try for ever
  add column if not exists audio_tried_at timestamptz;

notify pgrst, 'reload schema';
