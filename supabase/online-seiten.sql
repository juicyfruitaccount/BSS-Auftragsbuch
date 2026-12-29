-- BSS-Auftragsbuch: Texte für die Seiten «Saiten» und «Über tennisandmore.ch»
-- Nach einer Aktualisierung einfach nochmals ausführen.
-- Einmal im Supabase SQL Editor ausführen, nach online-auftraege.sql.
-- Liest nur die Texte und die Saiten mit Preis. Kundendaten bleiben gesperrt.
create or replace function public.web_pages() returns jsonb language sql stable security definer
set search_path = '' as $$
  with s as (select bss_private.meta() j), t as (select coalesce(j->'web'->'texts', '{}'::jsonb) x from s)
  select jsonb_build_object(
    'name', coalesce(s.j->>'name', ''), 'address', coalesce(s.j->>'address', ''), 'mail', coalesce(s.j->'web'->>'mail', ''),
    'titles', coalesce(t.x->'t', '{}'::jsonb),
    'intro', left(coalesce(t.x->>'intro', ''), 2000), 'about', left(coalesce(t.x->>'about', ''), 8000),
    'strings', (select coalesce(jsonb_agg(jsonb_build_object('name', data->>'name', 'gauge', data->>'gauge', 'type', data->>'type',
        'price', bss_private.n(data->>'price'), 'text', left(coalesce(t.x->'s'->>id, ''), 2000)) order by lower(data->>'name')), '[]'::jsonb)
      from public.docs where owner = (select owner from bss_private.web_owner) and col = 'strings' and bss_private.item('string', id) is not null))
  from s, t $$;
revoke all on function public.web_pages() from public, anon, authenticated;
grant execute on function public.web_pages() to anon, authenticated;
notify pgrst, 'reload schema';
select 'Fertig. Die Seiten «Saiten» und «Über tennisandmore.ch» sind bereit.' as ergebnis;
