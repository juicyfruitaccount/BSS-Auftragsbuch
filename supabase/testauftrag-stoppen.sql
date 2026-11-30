-- BSS-Auftragsbuch: automatische Testaufträge stoppen
select cron.unschedule(jobid) from cron.job where jobname = 'bss-testauftrag';

-- Optional: alle Testaufträge und den Testkunden «Fritzli Müller» löschen.
-- Die zwei Striche am Anfang der nächsten Zeile entfernen, dann nochmals «Run».
-- delete from public.docs where col in ('orders', 'customers') and (data->>'test')::boolean is true;
