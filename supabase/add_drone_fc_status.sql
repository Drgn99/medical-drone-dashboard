-- Live flight-controller status on the drones row, written by the Pi (pi/bridge.py) every 3 s
-- between missions and every 2 s during a mission. Run once in the Supabase SQL editor.
-- battery_pct, current_lat/lng/alt and last_seen already exist.
alter table public.drones
  add column if not exists battery_voltage numeric,      -- volts, from SYS_STATUS
  add column if not exists battery_current numeric,      -- amps, null without a current sensor
  add column if not exists gps_fix smallint,             -- 0-1 none, 2 = 2D, 3 = 3D, 4+ = DGPS/RTK
  add column if not exists gps_sats smallint,
  add column if not exists flight_mode text,             -- STABILIZE, GUIDED, RTL, ...
  add column if not exists armed boolean,
  add column if not exists heading_deg numeric,
  add column if not exists speed_ms numeric,
  add column if not exists fc_seen_at timestamptz;       -- last time the Pi heard the flight controller
