-- chess.com has no OAuth for ordinary third-party sites. Ownership is proved by a
-- one-time code placed in the public profile's location field and read back through
-- the PubAPI, so the link needs a method name for that proof rather than being
-- recorded as an unverified username claim.

alter table public.account_links
  drop constraint if exists account_links_verification_method_check;

alter table public.account_links
  add constraint account_links_verification_method_check
  check (verification_method = any (array['oauth'::text, 'username_only'::text, 'profile_token'::text]));

notify pgrst, 'reload schema';
