-- Arena clocks may be sub-minute and may carry fractional-second increments:
-- the stored value is milliseconds and the standard display is minute|second,
-- e.g. 0.25|1 for 15s + 1s and 0.5|0.5 for 30s + 0.5s.

alter table public.arena_events
  drop constraint if exists arena_events_time_control_ms_check;
alter table public.arena_events
  add constraint arena_events_time_control_ms_check
  check (time_control_ms between 15000 and 7200000);

update public.arena_events
   set time_control_ms = 15000
 where title like 'آرنای تست%'
   and time_control_ms = 60000
   and increment_ms = 0;
