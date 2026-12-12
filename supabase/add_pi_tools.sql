-- Lets the website's "Pi tools" buttons (logs, status, restart, reboot) through the drone_commands
-- command_type check. Keeps every existing value (see add_servo_commands.sql). Run once.
begin;

alter table public.drone_commands drop constraint drone_commands_command_type_check;
alter table public.drone_commands add constraint drone_commands_command_type_check
  check (command_type = any (array['takeoff','goto','land','rtl','unlock_payload','abort',
                                   'servo_open','servo_close','servo_test',
                                   'pi_logs','pi_status','pi_restart_bridge','pi_reboot']));

commit;
