-- =====================================================================
-- BSS-Auftragsbuch: Online-Aufträge
-- Kunden erfassen Bespannungsaufträge auf der öffentlichen Seite und
-- bestätigen sie über einen Link, den Giusi per WhatsApp verschickt.
--
-- Einmal im Supabase SQL Editor ausführen («Run»). Mehrmals ausführen
-- schadet nicht. Bestehende Daten werden nicht verändert.
--
-- Sicherheit: Die öffentliche Seite hat KEINEN Zugriff auf die Tabelle
-- docs. Sie kann nur diese vier Funktionen aufrufen:
--   web_catalog()          Preise, Auswahllisten und freie Plätze lesen
--   web_submit(auftrag)    einen Auftrag senden (liefert nur Nummer und Total)
--   web_order(token)       genau einen Auftrag lesen (geheimer Link)
--   web_answer(token, ja)  diesen Auftrag bestätigen oder ablehnen
-- Preise und freie Plätze rechnet immer die Datenbank, nie der Browser.
-- =====================================================================

begin;

-- Voraussetzungen prüfen, bevor etwas angelegt wird
do $$
declare v_n int;
begin
  if to_regclass('public.docs') is null then
    raise exception 'Die Tabelle docs fehlt. Bitte im Projekt des BSS-Auftragsbuchs ausführen.';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.docs'::regclass) then
    raise exception 'STOPP: Bei der Tabelle docs ist der Zugriffsschutz (Row Level Security) ausgeschaltet. Bitte zuerst einschalten.';
  end if;
  if has_table_privilege('anon', 'public.docs', 'select') then
    set local role anon;
    select count(*) into v_n from public.docs;
    reset role;
    if v_n > 0 then
      raise exception 'STOPP: Die Tabelle docs ist ohne Anmeldung lesbar (% Zeilen). Bitte zuerst die Zugriffsregeln korrigieren.', v_n;
    end if;
  end if;
end $$;

-- Eigenes Schema, das NICHT über die App-Schnittstelle erreichbar ist
create schema if not exists bss_private;
revoke all on schema bss_private from public, anon, authenticated;

-- Merkt sich, welches Login das Geschäftskonto ist
create table if not exists bss_private.web_owner (
  one   boolean primary key default true check (one),
  owner uuid not null
);
revoke all on bss_private.web_owner from public, anon, authenticated;

do $$
declare v_n int;
begin
  if not exists (select 1 from bss_private.web_owner) then
    select count(*) into v_n from auth.users;
    if v_n <> 1 then
      raise exception 'Erwartet genau 1 Benutzer in Authentication, gefunden: %. Bitte überzählige Benutzer prüfen.', v_n;
    end if;
    insert into bss_private.web_owner (owner) select id from auth.users;
  end if;
end $$;

create sequence if not exists bss_private.web_no start 1001;
revoke all on sequence bss_private.web_no from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Hilfsfunktionen
-- ---------------------------------------------------------------------
create or replace function bss_private.today() returns date language sql stable
set search_path = '' as $$ select (now() at time zone 'Europe/Zurich')::date $$;

-- Zahl aus Text, ungültige Werte ergeben 0
create or replace function bss_private.n(t text) returns numeric language sql immutable
set search_path = '' as $$
  select case when replace(trim(coalesce(t, '')), ',', '.') ~ '^[0-9]{1,6}(\.[0-9]{1,4})?$'
              then replace(trim(t), ',', '.')::numeric else 0 end $$;

-- Text aufräumen: Steuerzeichen weg, Länge begrenzen
create or replace function bss_private.t(v text, maxlen int) returns text language sql immutable
set search_path = '' as $$
  select left(trim(regexp_replace(coalesce(v, ''), '[[:cntrl:]]+', ' ', 'g')), maxlen) $$;

create or replace function bss_private.d(v text) returns date language plpgsql immutable
set search_path = '' as $$
begin
  if coalesce(v, '') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then return null; end if;
  return v::date;
exception when others then return null;
end $$;

-- Handynummer vereinheitlichen: 079 123 45 67 -> +41791234567
create or replace function bss_private.tel(v text) returns text language sql immutable
set search_path = '' as $$
  select case when s like '00%' then '+' || substr(s, 3)
              when s like '0%'  then '+41' || substr(s, 2)
              else s end
  from (select regexp_replace(coalesce(v, ''), '[^0-9+]', '', 'g') s) x $$;

-- Kurzer geheimer Schlüssel für den Bestätigungslink: 12 Zeichen, 60 Bit Zufall, ohne verwechselbare Zeichen
create or replace function bss_private.tok() returns text language sql volatile
set search_path = '' as $$
  select string_agg(substr('23456789abcdefghijkmnpqrstuvwxyz', (get_byte(u, i) & 31) + 1, 1), '')
    from (select uuid_send(gen_random_uuid()) u) x, unnest(array[0,1,2,3,4,5,10,11,12,13,14,15]) i $$;

-- Telefonnummern aus der Adresse entfernen: Sie steht auf der Quittung, soll aber nicht auf die Webseite
create or replace function bss_private.no_phone(v text) returns text language sql immutable
set search_path = '' as $$
  select trim(E' \t\r\n,;' from regexp_replace(regexp_replace(coalesce(v, ''),
    '[ \t,;·|]*((tel|telefon|mobile?|natel|handy|phone)[.: \t]*)?(\+|00|\m0)[0-9][0-9 ()/.''-]{7,}[0-9]', '', 'gi'), '(\r?\n)[ \t]*(\r?\n)+', E'\n', 'g')) $$;

create or replace function bss_private.meta() returns jsonb language sql stable security definer
set search_path = '' as $$
  select coalesce((select data->'settings' || jsonb_build_object('address', bss_private.no_phone(data->'settings'->>'address')) from public.docs
                    where owner = (select owner from bss_private.web_owner) and col = 'meta' and id = 'app'), '{}'::jsonb) $$;

-- Plätze an einem Tag: einzelner Tag vor Wochenplan, sonst 0
create or replace function bss_private.cap(web jsonb, d date) returns int language sql immutable
set search_path = '' as $$
  select least(99, bss_private.n(coalesce(web->'day'->>to_char(d, 'YYYY-MM-DD'),
                                          web->'week'->>(extract(dow from d)::int)::text, '0')))::int $$;

-- Belegte Plätze pro Tag: Aufträge im Auftragsbuch (planAt = geplanter Bespannungstag, sonst Abholtag)
-- plus reservierte Online-Aufträge (plan = ein Bespannungstag pro Schläger)
create or replace function bss_private.used(p_day date, p_except text default '') returns int language sql stable security definer
set search_path = '' as $$
  with o as (select owner from bss_private.web_owner)
  select ((select count(*) from public.docs, o
            where docs.owner = o.owner and col = 'orders' and coalesce(nullif(data->>'planAt', ''), data->>'dueAt') = to_char(p_day, 'YYYY-MM-DD')
              and coalesce(data->>'test', '') <> 'true')
        + (select count(*) from public.docs, o, jsonb_array_elements(data->'r') with ordinality as x(r, i)
            where docs.owner = o.owner and col = 'web' and coalesce(data->'plan'->>(i::int - 1), data->>'hol') = to_char(p_day, 'YYYY-MM-DD')
              and data->>'st' in ('neu', 'gesendet') and (data->>'holdUntil')::timestamptz > now()
              and docs.id <> p_except))::int $$;

-- Schläger auf Tage verteilen: vom Abholtag rückwärts, damit frühe Tage für eilige Aufträge frei bleiben.
-- Liefert einen Tag pro Schläger (früheste zuerst) oder null, wenn die Plätze nicht reichen.
create or replace function bss_private.plan(w jsonb, p_bring date, p_hol date, p_n int, p_except text default '') returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v jsonb := '[]'::jsonb; d date := p_hol; f int;
begin
  while d >= p_bring + bss_private.n(w->>'min')::int and jsonb_array_length(v) < p_n loop
    f := bss_private.cap(w, d) - bss_private.used(d, p_except);
    if d = p_hol and f < 1 then return null; end if;
    for i in 1..least(greatest(f, 0), p_n - jsonb_array_length(v)) loop v := jsonb_build_array(to_char(d, 'YYYY-MM-DD')) || v; end loop;
    d := d - 1;
  end loop;
  return case when jsonb_array_length(v) = p_n then v end;
end $$;

-- Artikel aus den Stammdaten, die online angeboten werden (Preis vorhanden, nicht ausgeblendet)
create or replace function bss_private.item(p_kind text, p_id text) returns jsonb language sql stable security definer
set search_path = '' as $$
  select data from public.docs
   where owner = (select owner from bss_private.web_owner)
     and col = case when p_kind = 'string' then 'strings' else 'materials' end
     and id = p_id and bss_private.n(data->>'price') > 0
     and coalesce(bss_private.meta()->'web'->'off'->>id, '') <> 'true'
     and case p_kind
           when 'string' then true
           when 'over'   then concat(data->>'cat', ' ', data->>'name') ~* 'overgrip'
           when 'basic'  then concat(data->>'cat', ' ', data->>'name') ~* '(griffband|basic)' and concat(data->>'cat', ' ', data->>'name') !~* 'overgrip'
           else false end
   limit 1 $$;

create or replace function bss_private.fail(msg text) returns void language plpgsql
set search_path = '' as $$ begin raise exception using errcode = 'P0001', message = 'BSS: ' || msg; end $$;

-- ---------------------------------------------------------------------
-- 1. Angebot lesen
-- ---------------------------------------------------------------------
create or replace function public.web_catalog() returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_owner uuid; s jsonb := bss_private.meta(); w jsonb; v_t date := bss_private.today();
begin
  select owner into v_owner from bss_private.web_owner;
  w := coalesce(s->'web', '{}'::jsonb);
  if coalesce(w->>'active', '') <> 'true' then
    return jsonb_build_object('active', false, 'name', coalesce(s->>'name', ''), 'mail', coalesce(w->>'mail', ''));
  end if;
  return jsonb_build_object(
    'active', true, 'today', v_t, 'pays', jsonb_build_array('twint', 'hol_twint', 'hol_bar'),
    'name', coalesce(s->>'name', ''), 'address', coalesce(s->>'address', ''), 'mail', coalesce(w->>'mail', ''),
    'labor', bss_private.n(s->>'labor'), 'cond', coalesce(w->>'cond', ''), 'min', bss_private.n(w->>'min')::int,
    'strings', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'gauge', data->>'gauge', 'price', bss_private.n(data->>'price')) order by lower(data->>'name')), '[]'::jsonb)
                  from public.docs where owner = v_owner and col = 'strings' and bss_private.item('string', id) is not null),
    'over', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'price', bss_private.n(data->>'price')) order by lower(data->>'name')), '[]'::jsonb)
                  from public.docs where owner = v_owner and col = 'materials' and bss_private.item('over', id) is not null),
    'basic', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'price', bss_private.n(data->>'price')) order by lower(data->>'name')), '[]'::jsonb)
                  from public.docs where owner = v_owner and col = 'materials' and bss_private.item('basic', id) is not null),
    'models', (select coalesce(jsonb_agg(jsonb_build_array(data->>'brand', data->>'model') order by lower(data->>'brand'), lower(data->>'model')), '[]'::jsonb)
                  from public.docs where owner = v_owner and col = 'models'),
    -- nur offene Tage: Datum -> freie Plätze
    'days', (select coalesce(jsonb_object_agg(to_char(d, 'YYYY-MM-DD'), greatest(0, bss_private.cap(w, d) - bss_private.used(d))), '{}'::jsonb)
                  from (select v_t + i as d from generate_series(0, 120) i) x where bss_private.cap(w, d) > 0));
end $$;

-- ---------------------------------------------------------------------
-- 2. Auftrag senden
-- ---------------------------------------------------------------------
create or replace function public.web_submit(p jsonb) returns jsonb language plpgsql volatile security definer
set search_path = '' as $$
declare
  v_owner uuid; s jsonb := bss_private.meta(); w jsonb; v_t date := bss_private.today();
  v_vor text; v_nach text; v_tel text; v_pay text; v_bring date; v_hol date; v_n int; v_no int; v_id text;
  r jsonb; x jsonb; it jsonb; a jsonb; b jsonb; v_rs jsonb := '[]'::jsonb; v_items jsonb; v_labor numeric; v_sp numeric; v_price numeric; v_total numeric := 0;
  v_plan jsonb; v_main text; v_cross text; v_tm numeric; v_tc numeric; v_same boolean; v_kinds text[];
begin
  select owner into v_owner from bss_private.web_owner;
  w := coalesce(s->'web', '{}'::jsonb);
  if coalesce(w->>'active', '') <> 'true' then perform bss_private.fail('Zurzeit werden keine Online-Aufträge angenommen.'); end if;
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 20000 then perform bss_private.fail('Der Auftrag ist ungültig.'); end if;
  if coalesce(p->>'website', '') <> '' then perform bss_private.fail('Der Auftrag ist ungültig.'); end if;  -- Falle für automatische Absender

  -- Immer nur ein Auftrag gleichzeitig, damit kein Platz doppelt vergeben wird
  perform pg_advisory_xact_lock(727401);

  v_vor := bss_private.t(p->>'vor', 60); v_nach := bss_private.t(p->>'nach', 60); v_tel := bss_private.tel(p->>'tel');
  if v_vor = '' or v_nach = '' then perform bss_private.fail('Bitte Vorname und Nachname eingeben.'); end if;
  if v_tel !~ '^\+[1-9][0-9]{8,14}$' or (v_tel like '+41%' and v_tel !~ '^\+417[0-9]{8}$') then
    perform bss_private.fail('Bitte eine gültige Handy-Nummer eingeben.'); end if;
  v_pay := p->>'pay';
  if v_pay is null or v_pay not in ('twint', 'hol_twint', 'hol_bar', 'hol') then perform bss_private.fail('Bitte die Bezahlung wählen.'); end if;
  if jsonb_typeof(p->'r') is distinct from 'array' then perform bss_private.fail('Bitte mindestens einen Schläger erfassen.'); end if;
  v_n := jsonb_array_length(p->'r');
  if v_n < 1 or v_n > 10 then perform bss_private.fail('Pro Auftrag sind 1 bis 10 Schläger möglich.'); end if;

  -- Schutz vor Massenaufträgen
  if (select count(*) from public.docs where owner = v_owner and col = 'web' and data->>'tel' = v_tel and data->>'st' in ('neu', 'gesendet')
        and (data->>'holdUntil')::timestamptz > now()) >= 3 then
    perform bss_private.fail('Für diese Handy-Nummer sind bereits mehrere Aufträge unbestätigt. Bitte zuerst diese bestätigen.'); end if;
  if (select count(*) from public.docs where owner = v_owner and col = 'web' and (data->>'createdAt')::timestamptz > now() - interval '1 hour') >= 20 then
    perform bss_private.fail('Im Moment gehen sehr viele Aufträge ein. Bitte versuche es in einer Stunde nochmals.'); end if;

  v_labor := bss_private.n(s->>'labor');
  for r in select * from jsonb_array_elements(p->'r') loop
    v_same := coalesce(r->>'same', '') = 'true';
    v_tm := bss_private.n(r->>'kgM'); v_tc := case when v_same then v_tm else bss_private.n(r->>'kgC') end;
    if v_tm < 10 or v_tm > 40 or v_tc < 10 or v_tc > 40 then perform bss_private.fail('Die Härte muss zwischen 10 und 40 kg liegen.'); end if;
    a := null; b := null;
    if r->>'main' = 'own' then v_main := concat('Eigene Saite', ' (' || nullif(bss_private.t(r->>'mainOwn', 80), '') || ')');
    else a := bss_private.item('string', r->>'main');
      if a is null then perform bss_private.fail('Eine gewählte Saite ist nicht mehr verfügbar. Bitte lade die Seite neu.'); end if;
      v_main := a->>'name'; end if;
    if v_same then v_cross := v_main; b := a;
    elsif r->>'cross' = 'own' then v_cross := concat('Eigene Saite', ' (' || nullif(bss_private.t(r->>'crossOwn', 80), '') || ')');
    else b := bss_private.item('string', r->>'cross');
      if b is null then perform bss_private.fail('Eine gewählte Saite ist nicht mehr verfügbar. Bitte lade die Seite neu.'); end if;
      v_cross := b->>'name'; end if;
    -- Preisregel wie im Auftragsbuch: bei zwei Saiten der Mittelwert, eigene Saite kostet nichts
    v_sp := round((bss_private.n(a->>'price') + bss_private.n(b->>'price')) / 2 * 20) / 20;
    v_price := v_labor + v_sp;

    v_items := '[]'::jsonb; v_kinds := '{}';
    if jsonb_typeof(r->'svc') = 'array' then
      for x in select * from jsonb_array_elements(r->'svc') loop
        if x->>'k' is null or x->>'k' not in ('over', 'basic') or x->>'k' = any(v_kinds) then perform bss_private.fail('Eine Dienstleistung ist ungültig.'); end if;
        v_kinds := v_kinds || (x->>'k');
        it := bss_private.item(x->>'k', x->>'v');
        if it is null then perform bss_private.fail('Ein gewähltes Griffband ist nicht mehr verfügbar. Bitte lade die Seite neu.'); end if;
        v_items := v_items || jsonb_build_array(jsonb_build_object('materialId', x->>'v', 'name', it->>'name', 'price', bss_private.n(it->>'price'), 'qty', 1));
        v_price := v_price + bss_private.n(it->>'price');
      end loop;
    end if;
    v_total := v_total + v_price;
    v_rs := v_rs || jsonb_build_array(jsonb_build_object('model', bss_private.t(r->>'model', 80), 'main', v_main, 'cross', case when v_cross = v_main then '' else v_cross end,
      'tMain', trim_scale(v_tm)::text, 'tCross', trim_scale(v_tc)::text, 'labor', v_labor, 'stringPrice', trim_scale(v_sp), 'items', v_items, 'price', trim_scale(v_price)));
  end loop;

  v_bring := bss_private.d(p->>'bring'); v_hol := bss_private.d(p->>'hol');
  if v_bring is null or v_hol is null or v_bring < v_t or v_hol > v_t + 120 or bss_private.cap(w, v_bring) = 0
     or v_hol < v_bring + bss_private.n(w->>'min')::int then perform bss_private.fail('Bitte Abgabetag und Abholtag neu wählen.'); end if;
  v_plan := bss_private.plan(w, v_bring, v_hol, v_n);
  if v_plan is null then perform bss_private.fail('Bis zum gewählten Abholtag hat es nicht mehr genug freie Plätze. Bitte wähle einen späteren Tag.'); end if;

  v_no := nextval('bss_private.web_no'); v_id := 'w' || replace(gen_random_uuid()::text, '-', '');
  insert into public.docs (owner, col, id, data, updated_at) values (v_owner, 'web', v_id, jsonb_build_object(
    'id', v_id, 'no', v_no, 'tok', bss_private.tok(), 'st', 'neu',
    'createdAt', now(), 'holdUntil', now() + interval '3 days',
    'vor', v_vor, 'nach', v_nach, 'tel', v_tel, 'note', bss_private.t(p->>'note', 500), 'pay', v_pay,
    'bring', to_char(v_bring, 'YYYY-MM-DD'), 'hol', to_char(v_hol, 'YYYY-MM-DD'),
    'plan', v_plan, 'r', v_rs, 'total', trim_scale(v_total), 'cond', coalesce(w->>'cond', '')), now());

  -- Nicht zustande gekommene Aufträge nach 90 Tagen löschen
  delete from public.docs where owner = v_owner and col = 'web' and data->>'st' <> 'best' and (data->>'createdAt')::timestamptz < now() - interval '90 days';

  return jsonb_build_object('no', v_no, 'total', trim_scale(v_total));
end $$;

-- ---------------------------------------------------------------------
-- 3. Einen Auftrag über den geheimen Link lesen
-- ---------------------------------------------------------------------
create or replace function public.web_order(p_tok text) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare d jsonb; s jsonb := bss_private.meta();
begin
  if coalesce(p_tok, '') !~ '^([0-9a-f]{32}|[2-9a-km-np-z]{12})$' then return null; end if;
  select data into d from public.docs where owner = (select owner from bss_private.web_owner) and col = 'web' and data->>'tok' = p_tok;
  if d is null then return null; end if;
  return (d - 'id' - 'tok' - 'holdUntil' - 'createdAt' - 'orderIds' - 'plan') || jsonb_build_object('name', coalesce(s->>'name', ''), 'address', coalesce(s->>'address', ''), 'mail', coalesce(s->'web'->>'mail', ''));
end $$;

-- ---------------------------------------------------------------------
-- 4. Bestätigen (Aufträge im Auftragsbuch anlegen) oder ablehnen
-- ---------------------------------------------------------------------
create or replace function public.web_answer(p_tok text, p_yes boolean) returns jsonb language plpgsql volatile security definer
set search_path = '' as $$
declare
  v_owner uuid; w jsonb; d jsonb; v_id text; v_cust jsonb; v_name text; r jsonb; v_meta jsonb; v_no int; v_oid text; v_ids jsonb := '[]'::jsonb;
  v_rid text; v_hits int; v_notes text; v_i int := 0; v_day text;
begin
  if coalesce(p_tok, '') !~ '^([0-9a-f]{32}|[2-9a-km-np-z]{12})$' or p_yes is null then perform bss_private.fail('Der Link ist ungültig.'); end if;
  perform pg_advisory_xact_lock(727401);
  select owner into v_owner from bss_private.web_owner;
  select id, data into v_id, d from public.docs where owner = v_owner and col = 'web' and data->>'tok' = p_tok for update;
  if d is null then perform bss_private.fail('Der Link ist ungültig.'); end if;
  if d->>'st' = 'best' then return public.web_order(p_tok); end if;          -- doppelt getippt: nichts mehr tun
  if d->>'st' = 'abgelehnt' then perform bss_private.fail('Dieser Auftrag wurde bereits abgelehnt.'); end if;

  if not p_yes then
    update public.docs set data = d || jsonb_build_object('st', 'abgelehnt', 'at', now()), updated_at = now() where owner = v_owner and col = 'web' and id = v_id;
    return public.web_order(p_tok);
  end if;

  if bss_private.d(d->>'bring') < bss_private.today() then perform bss_private.fail('Der Abgabetag ist bereits vorbei. Bitte erfasse einen neuen Auftrag.'); end if;
  w := coalesce(bss_private.meta()->'web', '{}'::jsonb);
  if (d->>'holdUntil')::timestamptz <= now() then
    d := d || jsonb_build_object('plan', bss_private.plan(w, bss_private.d(d->>'bring'), bss_private.d(d->>'hol'), jsonb_array_length(d->'r'), v_id));
    if jsonb_typeof(d->'plan') = 'null' then perform bss_private.fail('Die Reservation ist abgelaufen und der Abholtag inzwischen ausgebucht. Bitte erfasse einen neuen Auftrag.'); end if;
  end if;

  -- Kunde: gleiche Handynummer und gleicher Name, sonst neu anlegen
  v_name := concat(d->>'vor', ' ', d->>'nach');
  select data into v_cust from public.docs
   where owner = v_owner and col = 'customers' and bss_private.tel(data->>'phone') = d->>'tel' and lower(trim(data->>'name')) = lower(v_name) limit 1;
  if v_cust is null then
    v_cust := jsonb_build_object('id', 'c' || left(replace(gen_random_uuid()::text, '-', ''), 12), 'name', v_name,
      'phone', d->>'tel', 'email', '', 'address', '', 'notes', '', 'rackets', '[]'::jsonb);
    insert into public.docs (owner, col, id, data, updated_at) values (v_owner, 'customers', v_cust->>'id', v_cust, now());
  end if;

  select data into v_meta from public.docs where owner = v_owner and col = 'meta' and id = 'app' for update;
  select greatest(bss_private.n(v_meta->>'nextNo')::int, coalesce(max(bss_private.n(data->>'no')::int), 0) + 1, 1) into v_no
    from public.docs where owner = v_owner and col = 'orders';

  v_notes := concat_ws(' · ', 'Online-Auftrag ' || (d->>'no'), case d->>'pay' when 'twint' then 'zahlt per TWINT im Voraus' when 'hol_twint' then 'zahlt per TWINT bei Abholung' when 'hol_bar' then 'zahlt bar bei Abholung' else 'zahlt bei Abholung' end, nullif(d->>'note', ''));
  for r in select * from jsonb_array_elements(d->'r') loop
    -- Schläger zuordnen, wenn der Kunde genau einen mit diesem Modell hat. Sonst nur als Notiz, ohne Eintrag in den Stammdaten.
    select count(*), min(k->>'id') into v_hits, v_rid from jsonb_array_elements(coalesce(v_cust->'rackets', '[]'::jsonb)) k
     where r->>'model' <> '' and lower(concat(k->>'brand', ' ', k->>'model')) = lower(r->>'model');
    if v_hits <> 1 then v_rid := ''; end if;
    v_day := d->'plan'->>v_i; v_i := v_i + 1;
    v_oid := 'o' || left(replace(gen_random_uuid()::text, '-', ''), 12);
    insert into public.docs (owner, col, id, data, updated_at) values (v_owner, 'orders', v_oid, jsonb_build_object(
      'id', v_oid, 'no', v_no, 'status', 'angenommen', 'customerId', v_cust->>'id', 'racketId', v_rid, 'racketNote', case when v_rid = '' then r->>'model' else '' end,
      'main', r->>'main', 'cross', r->>'cross', 'tMain', r->>'tMain', 'tCross', r->>'tCross', 'prestretch', '0%', 'knots', '4',
      'receivedAt', d->>'bring', 'dueAt', d->>'hol', 'labor', r->'labor', 'stringPrice', r->'stringPrice', 'items', r->'items', 'discount', null,
      'paid', false, 'paidAt', '', 'notes', v_notes, 'web', bss_private.n(d->>'no')::int, 'webPay', d->>'pay')
      || case when v_day <> d->>'hol' then jsonb_build_object('planAt', v_day) else '{}'::jsonb end, now());
    v_ids := v_ids || to_jsonb(v_oid); v_no := v_no + 1;
  end loop;
  if v_meta is not null then
    update public.docs set data = jsonb_set(data, '{nextNo}', to_jsonb(v_no)), updated_at = now() where owner = v_owner and col = 'meta' and id = 'app';
  end if;

  update public.docs set data = d || jsonb_build_object('st', 'best', 'at', now(), 'orderIds', v_ids), updated_at = now() where owner = v_owner and col = 'web' and id = v_id;
  return public.web_order(p_tok);
end $$;

-- ---------------------------------------------------------------------
-- Nur für Giusi (angemeldet): Nachricht als gesendet markieren
-- ---------------------------------------------------------------------
create or replace function public.web_sent(p_id text) returns void language plpgsql volatile security definer
set search_path = '' as $$
begin
  if auth.uid() is null or auth.uid() is distinct from (select owner from bss_private.web_owner) then
    raise exception 'Nicht erlaubt' using errcode = '42501'; end if;
  update public.docs set data = data || jsonb_build_object('st', 'gesendet', 'sentAt', now(), 'holdUntil', now() + interval '3 days'), updated_at = now()
   where owner = auth.uid() and col = 'web' and id = p_id and data->>'st' in ('neu', 'gesendet');
end $$;

create index if not exists docs_web_tok on public.docs ((data->>'tok')) where col = 'web';

-- Zugriffsrechte: zuerst alles sperren, dann einzeln freigeben
revoke all on all functions in schema bss_private from public, anon, authenticated;
revoke all on function public.web_catalog(), public.web_submit(jsonb), public.web_order(text), public.web_answer(text, boolean), public.web_sent(text) from public, anon, authenticated;
grant execute on function public.web_catalog(), public.web_submit(jsonb), public.web_order(text), public.web_answer(text, boolean) to anon, authenticated;
grant execute on function public.web_sent(text) to authenticated;

commit;

notify pgrst, 'reload schema';
select 'Fertig. Online-Aufträge sind eingerichtet und noch ausgeschaltet. Einschalten im Auftragsbuch unter «Online».' as ergebnis;
