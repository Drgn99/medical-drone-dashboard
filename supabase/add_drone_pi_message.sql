-- Last important message from the drone's Raspberry Pi (pi/bridge.py), shown on the Drones page:
-- pre-flight failures, mission steps, errors. Run once in the Supabase SQL editor.
alter table public.drones
  add column if not exists pi_message text,
  add column if not exists pi_message_level text,    -- info | warn | error
  add column if not exists pi_message_at timestamptz;
