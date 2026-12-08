-- The browser's user-agent string is personal data with no debugging value that
-- the event's own fingerprint and route do not already carry. It was stored for
-- thirty days; it is dropped instead, and the telemetry endpoint stops sending it.
alter table public.client_events drop column if exists user_agent;

notify pgrst, 'reload schema';
