-- Arena clocks are standard minute|increment controls: a whole number of base
-- minutes (at least one) plus increment seconds. Existing sub-minute test
-- arenas are lifted to the standard 1|0 control; the category trigger then
-- recomputes their category from the normalized clock.

update public.arena_events
   set time_control_ms = 60000
 where time_control_ms < 60000
    or time_control_ms % 60000 <> 0;

alter table public.arena_events
  drop constraint if exists arena_events_time_control_ms_check;
alter table public.arena_events
  add constraint arena_events_time_control_ms_check
  check (time_control_ms between 60000 and 7200000 and time_control_ms % 60000 = 0);
