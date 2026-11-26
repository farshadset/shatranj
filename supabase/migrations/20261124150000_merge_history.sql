-- Letting imported games count as the player's own on this site.
--
-- With `merge_history` on, a link's games are read as part of the player's history and
-- their ratings are folded into the profile's rating cards. It is opt-in because the two
-- things it changes are the two a reader is most likely to want to keep separate: what
-- the profile says they have played, and how strong it says they are.
--
-- The flag is per link rather than per owner so a reader can keep one platform separate
-- (a casual chess.com account, say) while merging the one they care about.

alter table public.account_links
  add column if not exists merge_history boolean not null default false;
