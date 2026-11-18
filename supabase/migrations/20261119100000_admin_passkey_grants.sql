-- The passkey table was created by an early migration without data grants, and RLS with
-- no policies does not substitute for them: the service role bypasses RLS but still needs
-- SELECT/INSERT/UPDATE/DELETE at the table level. Every passkey read and write was
-- therefore failing with "permission denied for table admin_passkeys" while the routes
-- around it treated the empty result as "no passkeys".
--
-- 20251027_admin_webauthn.sql only created the table and enabled RLS. This is the grant
-- that migration should have carried.
grant select, insert, update, delete on table public.admin_passkeys to service_role;

-- Nothing browser-facing may touch the rows directly. The public auth options route goes
-- through the service role on the server; the anon key does not need this table at all.
revoke all on table public.admin_passkeys from anon, authenticated;

-- Make the running PostgREST pick the change up without waiting for its next DDL event.
notify pgrst, 'reload schema';
