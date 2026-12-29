-- =====================================================================
-- BSS-Auftragsbuch: E-Mail bei neuem Online-Auftrag
--
-- Voraussetzungen:
--   1. online-auftraege.sql wurde ausgeführt.
--   2. Der Resend-Schlüssel liegt im Supabase Vault unter dem Namen
--      bss_resend_key. Den Schlüssel NIE in diese Datei schreiben.
--
-- Im Supabase SQL Editor ausführen («Run»). Am Schluss geht eine
-- Testnachricht an die Adresse aus «Online», «Konditionen und Texte».
-- Mehrmals ausführen schadet nicht. Bestehende Daten bleiben unverändert.
--
-- Die Nachricht enthält bewusst keinen Namen und keine Handy-Nummer.
-- Wieder abschalten:  drop trigger if exists bss_web_mail on public.docs;
-- =====================================================================

begin;

do $$
begin
  if to_regprocedure('bss_private.meta()') is null then
    raise exception 'Bitte zuerst online-auftraege.sql ausführen.';
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Der Supabase Vault ist nicht eingeschaltet (Integrations, Vault).';
  end if;
  if not exists (select 1 from vault.decrypted_secrets where btrim(name, E' \t\r\n') = 'bss_resend_key') then
    raise exception 'Im Vault fehlt der Resend-Schlüssel: Es gibt keinen Eintrag mit dem Namen bss_resend_key.';
  end if;
  if not exists (select 1 from vault.decrypted_secrets where btrim(name, E' \t\r\n') = 'bss_resend_key' and btrim(decrypted_secret, E' \t\r\n') like 're\_%') then
    raise exception 'Der Eintrag bss_resend_key ist da, aber sein Wert beginnt nicht mit re_. Bitte den Schlüssel von Resend nochmals einfügen.';
  end if;
  if to_regnamespace('net') is null then create extension if not exists pg_net with schema extensions; end if;
end $$;

-- Eine Nachricht an die Geschäftsadresse senden
create or replace function bss_private.web_mail(p_subject text, p_text text) returns bigint language plpgsql volatile security definer
set search_path = '' as $$
declare v_key text; v_to text; v_id bigint;
begin
  select btrim(decrypted_secret, E' \t\r\n') into v_key from vault.decrypted_secrets where btrim(name, E' \t\r\n') = 'bss_resend_key' and btrim(decrypted_secret, E' \t\r\n') like 're\_%' limit 1;
  if v_key is null then return null; end if;
  v_to := coalesce(nullif(trim(bss_private.meta()->'web'->>'mail'), ''), 'bellafioresportservices@gmail.com');
  select net.http_post(
    url := 'https://api.resend.com/emails',
    body := jsonb_build_object('from', 'BSS Auftragsbuch <onboarding@resend.dev>', 'to', jsonb_build_array(v_to), 'subject', p_subject, 'text', p_text),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    timeout_milliseconds := 8000) into v_id;
  return v_id;
end $$;

create or replace function bss_private.web_mail_neu() returns trigger language plpgsql volatile security definer
set search_path = '' as $$
declare d jsonb := new.data; v_n int;
begin
  if new.owner is distinct from (select owner from bss_private.web_owner) or d->>'st' is distinct from 'neu' then return null; end if;
  v_n := jsonb_array_length(d->'r');
  perform bss_private.web_mail(
    'Neuer Online-Auftrag Nr. ' || (d->>'no'),
    concat_ws(E'\n',
      'Ein Kunde hat online einen Auftrag erfasst.', '',
      'Auftrag: Nr. ' || (d->>'no'),
      'Schläger: ' || v_n,
      'Total: CHF ' || to_char((d->>'total')::numeric, 'FM999990.00'),
      'Bringt: ' || to_char((d->>'bring')::date, 'DD.MM.YYYY'),
      'Holt ab: ' || to_char((d->>'hol')::date, 'DD.MM.YYYY'),
      'Bezahlung: ' || case d->>'pay' when 'twint' then 'TWINT im Voraus' when 'hol_twint' then 'TWINT bei der Abholung' when 'hol_bar' then 'bar bei der Abholung' else 'bei der Abholung' end, '',
      'Bitte im Auftragsbuch unter «Online» auf «WhatsApp senden» tippen:',
      'https://juicyfruitaccount.github.io/BSS-Auftragsbuch/', '',
      'Die Plätze sind drei Tage reserviert.'));
  return null;
exception when others then
  raise warning 'BSS: Benachrichtigung nicht gesendet (%)', sqlerrm;  -- der Auftrag selbst darf nie daran scheitern
  return null;
end $$;

revoke all on function bss_private.web_mail(text, text), bss_private.web_mail_neu() from public, anon, authenticated;

drop trigger if exists bss_web_mail on public.docs;
create trigger bss_web_mail after insert on public.docs for each row when (new.col = 'web') execute function bss_private.web_mail_neu();

commit;

select case when bss_private.web_mail('Test: Benachrichtigung für Online-Aufträge', E'Das hat geklappt.\n\nAb jetzt erhältst du bei jedem neuen Online-Auftrag eine E-Mail.') is null
  then 'Der Schlüssel fehlt im Vault.' else 'Fertig. Eine Testnachricht ist unterwegs, bitte auch den Spam-Ordner prüfen.' end as ergebnis;
