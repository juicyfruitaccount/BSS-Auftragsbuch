-- =====================================================================
-- BSS-Auftragsbuch: automatischer Testauftrag für «Fritzli Müller»
-- Alle 5 Tage wird ein vollständiger, unbezahlter Testauftrag angelegt.
-- Einmal im Supabase SQL Editor ausführen («Run»).
-- =====================================================================

create extension if not exists pg_cron;

-- Eigenes Schema, das NICHT über die App-Schnittstelle erreichbar ist
create schema if not exists bss_private;
revoke all on schema bss_private from public, anon, authenticated;

-- Legt einen Testauftrag an (bei Bedarf auch den Kunden und seinen Schläger)
create or replace function bss_private.testauftrag()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner   uuid;
  v_users   int;
  v_today   date := (now() at time zone 'Europe/Zurich')::date;
  v_cust    jsonb;
  v_racket  jsonb;
  v_model   jsonb;
  v_str     jsonb;
  v_cross   jsonb;
  v_og      jsonb;
  v_meta    jsonb;
  v_no      int;
  v_labor   numeric;
  v_price   numeric;
  v_tmain   int;
  v_tcross  int;
  v_items   jsonb := '[]'::jsonb;
  v_order   jsonb;
  v_id      text := 'auto' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
begin
  -- Konto: das einzige Login im Projekt
  select count(*) into v_users from auth.users;
  if v_users <> 1 then
    raise exception 'Erwartet genau 1 Benutzer in Authentication, gefunden: %', v_users;
  end if;
  select id into v_owner from auth.users limit 1;

  -- Kunde suchen oder anlegen
  select data into v_cust from docs
   where owner = v_owner and col = 'customers' and lower(trim(data->>'name')) = 'fritzli müller'
   limit 1;
  if v_cust is null then
    v_cust := jsonb_build_object(
      'id', 'c' || substr(md5(random()::text), 1, 9),
      'name', 'Fritzli Müller', 'phone', '', 'email', '', 'address', '',
      'notes', 'Testkunde für automatische Testaufträge', 'test', true,
      'rackets', '[]'::jsonb);
  end if;

  -- Schläger: vorhandenen nehmen oder einen aus den Stammdaten anlegen
  v_racket := v_cust->'rackets'->0;
  if v_racket is null then
    select data into v_model from docs where owner = v_owner and col = 'models' order by random() limit 1;
    v_racket := jsonb_build_object(
      'id', 'r' || substr(md5(random()::text), 1, 9),
      'modelId', coalesce(v_model->>'id', ''),
      'brand', coalesce(v_model->>'brand', 'Wilson'),
      'model', coalesce(v_model->>'model', 'Blade 98 v9'),
      'pattern', coalesce(v_model->>'pattern', '16x19'),
      'head', coalesce(v_model->>'head', '98'),
      'specs', jsonb_build_object('measured', 'unbesaitet', 'weight', '305.0', 'balance', '320.0', 'sw', '290.0', 'grip', 'L2 (4 1/4)', 'ra', '64'),
      'tuning', jsonb_build_object('wanted', false, 'weight', '', 'balance', '', 'sw', '', 'grip', '', 'notes', ''),
      'pref', jsonb_build_object('main', '', 'cross', '', 'tMain', '', 'tCross', '', 'prestretch', '0%', 'knots', '4', 'notes', ''));
    v_cust := jsonb_set(v_cust, '{rackets}', coalesce(v_cust->'rackets', '[]'::jsonb) || jsonb_build_array(v_racket));
  end if;

  -- Saite aus dem Katalog, manchmal als Hybrid
  select data into v_str from docs
   where owner = v_owner and col = 'strings' and coalesce(data->>'price', '') ~ '^[0-9]+(\.[0-9]+)?$' and (data->>'price')::numeric > 0
   order by random() limit 1;
  if v_str is null then
    v_str := jsonb_build_object('name', 'Wilson NXT', 'price', 24);
  end if;
  v_price := (v_str->>'price')::numeric;
  if random() < 0.3 then
    select data into v_cross from docs
     where owner = v_owner and col = 'strings' and data->>'name' <> v_str->>'name'
       and coalesce(data->>'price', '') ~ '^[0-9]+(\.[0-9]+)?$' and (data->>'price')::numeric > 0
     order by random() limit 1;
    if v_cross is not null then
      v_price := round(round(((v_price + (v_cross->>'price')::numeric) / 2) * 20) / 20, 2);  -- auf 5 Rappen
    end if;
  end if;
  v_tmain  := 21 + floor(random() * 5)::int;              -- 21 bis 25 kg
  v_tcross := v_tmain - floor(random() * 2)::int;         -- gleich oder 1 kg weniger

  -- In der Hälfte der Fälle ein neues Overgrip
  if random() < 0.5 then
    select data into v_og from docs
     where owner = v_owner and col = 'materials'
       and (coalesce(data->>'cat', '') ilike '%overgrip%' or coalesce(data->>'name', '') ilike '%overgrip%')
     order by random() limit 1;
    if v_og is not null then
      v_items := jsonb_build_array(jsonb_build_object('materialId', v_og->>'id', 'name', v_og->>'name', 'price', (v_og->>'price')::numeric, 'qty', 1));
    end if;
  end if;

  -- Arbeitspreis und Auftragsnummer aus den Einstellungen
  select data into v_meta from docs where owner = v_owner and col = 'meta' and id = 'app';
  v_labor := coalesce(nullif(v_meta->'settings'->>'labor', '')::numeric, 25);
  select greatest(
           coalesce((v_meta->>'nextNo')::int, 1),
           coalesce(max((data->>'no')::int), 0) + 1)
    into v_no
    from docs where owner = v_owner and col = 'orders';

  v_order := jsonb_build_object(
    'id', v_id, 'no', v_no, 'status', 'angenommen', 'test', true,
    'customerId', v_cust->>'id', 'racketId', v_racket->>'id', 'racketNote', '',
    'main', v_str->>'name', 'cross', coalesce(v_cross->>'name', ''),
    'tMain', v_tmain::text, 'tCross', v_tcross::text,
    'prestretch', (array['0%','5%','10%'])[1 + floor(random() * 3)::int], 'knots', '4',
    'receivedAt', to_char(v_today, 'YYYY-MM-DD'), 'dueAt', to_char(v_today + 2, 'YYYY-MM-DD'),
    'labor', v_labor, 'stringPrice', v_price, 'paid', false, 'paidAt', '',
    'notes', 'Testauftrag (automatisch)', 'items', v_items, 'discount', null);

  -- Vorlieben des Schlägers wie in der App aktualisieren
  v_cust := jsonb_set(v_cust, '{rackets,0,pref}',
    coalesce(v_cust#>'{rackets,0,pref}', '{}'::jsonb) || jsonb_build_object(
      'main', v_order->>'main', 'cross', v_order->>'cross', 'tMain', v_order->>'tMain', 'tCross', v_order->>'tCross'));

  insert into docs (owner, col, id, data, updated_at)
  values (v_owner, 'customers', v_cust->>'id', v_cust, now())
  on conflict (owner, col, id) do update set data = excluded.data, updated_at = now();

  insert into docs (owner, col, id, data, updated_at)
  values (v_owner, 'orders', v_id, v_order, now());

  if v_meta is not null then
    update docs set data = jsonb_set(data, '{nextNo}', to_jsonb(v_no + 1)), updated_at = now()
     where owner = v_owner and col = 'meta' and id = 'app';
  end if;

  return format('Testauftrag #%s für Fritzli Müller angelegt', v_no);
end;
$$;

-- Täglich prüfen: nur wenn der letzte Testauftrag 5 oder mehr Tage alt ist
create or replace function bss_private.testauftrag_faellig()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_last date;
begin
  select max((data->>'receivedAt')::date) into v_last
    from docs where col = 'orders' and (data->>'test')::boolean is true;
  if v_last is null or (now() at time zone 'Europe/Zurich')::date - v_last >= 5 then
    return bss_private.testauftrag();
  end if;
  return 'Noch nicht fällig (letzter Testauftrag am ' || to_char(v_last, 'DD.MM.YYYY') || ')';
end;
$$;

-- Niemand ausser der Datenbank selbst darf die Funktionen aufrufen
revoke all on function bss_private.testauftrag() from public, anon, authenticated;
revoke all on function bss_private.testauftrag_faellig() from public, anon, authenticated;

-- Zeitplan: jeden Morgen um 07:00 UTC (08:00 Winterzeit, 09:00 Sommerzeit) prüfen
select cron.unschedule(jobid) from cron.job where jobname = 'bss-testauftrag';
select cron.schedule('bss-testauftrag', '0 7 * * *', $cron$select bss_private.testauftrag_faellig()$cron$);

-- Gleich jetzt den ersten Testauftrag anlegen
select bss_private.testauftrag_faellig() as ergebnis;
