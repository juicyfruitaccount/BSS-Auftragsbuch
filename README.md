# BSS-Auftragsbuch

Auftrags- und Kundenverwaltung für den BSS-Besaitungsservice.

- Läuft als Webseite über GitHub Pages, auf Computer und Handy.
- Daten liegen in einer eigenen Supabase-Datenbank, Zugriff nur mit Login.
- Dieses Repository enthält nur den Programmcode und die Stammdaten-Vorlage (`seed.json`), keine Kundendaten.

## Automatische Testaufträge

`supabase/testauftrag.sql` legt in Supabase alle 5 Tage einen unbezahlten Testauftrag
für den Kunden «Fritzli Müller» an (Kunde und Schläger werden bei Bedarf erstellt).
Testaufträge sind in der App mit «Test» markiert und zählen nicht in Umsatz, Reports
und Kassabuch. Stoppen mit `supabase/testauftrag-stoppen.sql`.

## Tests

Die automatischen Tests laden die App in einem unsichtbaren Chromium-Browser und
klicken sich durch die Abläufe. Statt der echten Datenbank verwenden sie eine
simulierte (`tests/fake-supabase.js`), echte Kundendaten werden also nie gelesen
oder verändert.

| Datei | Was geprüft wird |
| --- | --- |
| `tests/berechnungen.test.mjs` | Preise, Material, Rabatte, Saitenpreise (auch Hybrid), Formate, WhatsApp-Links |
| `tests/auftraege.test.mjs` | Auftrag in vier Schritten, Status, Kunde informieren, Abrechnung, Quittung, Löschen |
| `tests/schnellauftrag.test.mjs` | Schnellauftrag unterwegs und Nacherfassen am Computer |
| `tests/stammdaten.test.mjs` | Schlägermodelle, Schläger der Kunden, Spezifikation, Tuning, Saiten, Material, Einstellungen, Sicherung |
| `tests/einkauf-kassabuch.test.mjs` | Materialeinkauf mit MWST-Berechnung und Kassabuch |
| `tests/tuning-reports.test.mjs` | Tuning-Report (Werte, WhatsApp, Drucken) sowie Reports und Umsatz |
| `tests/handy.test.mjs` | Handy-Ansicht: Menü verdeckt keine Knöpfe (mit simulierter iPhone-Statusleiste) |
| `tests/testauftraege.test.mjs` | Automatische Testaufträge: Anzeige, kein Einfluss auf Umsatz, Reports und Kassabuch |
| `tests/twint.test.mjs` | TWINT-Betragsanfrage beim «Kunde informieren» |
| `tests/sync.test.mjs` | Anmeldung, Laden und Speichern, Verbindungsfehler, Änderungen von einem anderen Gerät |

Die Tests laufen bei jeder Änderung automatisch auf GitHub (Reiter «Actions»).

Lokal ausführen (Node.js 22 oder neuer):

```sh
npm install
npx playwright install chromium
npm test
```
