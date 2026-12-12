-- A tag is a short label, not an identity: two clubs may share one. Names stay
-- unique through clubs_normalized_name_key, and create_club/update_club still
-- translate a name collision into CLUB_NAME_OR_TAG_TAKEN.
drop index if exists public.clubs_tag_key;
