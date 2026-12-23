-- Views run with the owner's rights and therefore bypass the row level security on the
-- tables they read. The publishable key grants anon/authenticated access to these view
-- objects, so without this every table they join would be readable through PostgREST
-- even though each table has RLS on and no policies. Some views arrive with newer
-- migrations than the hosted project has yet, so each is guarded.
do $$
declare
  v text;
begin
  foreach v in array array[
    'club_rating_averages',
    'club_hub_rating_averages',
    'confirmed_clean_games'
  ] loop
    if to_regclass('public.' || v) is not null then
      execute format('revoke all on public.%I from anon, authenticated', v);
      execute format('alter view public.%I set (security_invoker = true)', v);
    end if;
  end loop;
end
$$;
