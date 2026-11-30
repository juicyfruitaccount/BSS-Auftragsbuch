/*
 * Automatische Testaufträge für «Fritzli Müller» (siehe supabase/testauftrag.sql).
 * Die Fixture-Datei enthält Daten, die die SQL-Funktion in einer echten
 * Postgres-Datenbank erzeugt hat.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { useBrowser, openApp, dbRows, customer, order } from './helpers.mjs';

useBrowser();
const fixture = JSON.parse(await readFile(new URL('./fixture-testauftrag.json', import.meta.url)));
const rows = () => {
  const base = dbRows({
    customers: [customer()],
    orders: [order({ id: 'echt', no: 1, receivedAt: '2026-11-05', receiptAt: '2026-11-05', paid: true, paidAt: '2026-11-05' })],
  });
  // Testaufträge mit Eingang im aktuellen Monat, einer davon bezahlt
  const extra = fixture.map(r => r.col === 'orders' ? { ...r, data: { ...r.data, receivedAt: '2026-11-06', receiptAt: '2026-11-06' } } : r);
  extra.find(r => r.col === 'orders').data.paid = true;
  extra.find(r => r.col === 'orders').data.paidAt = '2026-11-06';
  return base.concat(extra);
};

test('Testaufträge aus der Datenbank werden geladen und angezeigt', async () => {
  const app = await openApp({ rows: rows() });
  const r = await app.ev(() => ({ n: S.orders.filter(o => o.test).length, c: S.customers.find(c => c.name === 'Fritzli Müller'), totals: S.orders.filter(o => o.test).map(o => total(o)) }));
  assert.equal(r.n, 3);
  assert.ok(r.c, 'Kunde Fritzli Müller ist da');
  assert.equal(r.c.rackets.length, 1);
  assert.ok(r.totals.every(t => t > 0), 'Preise sind berechenbar');
  await app.act('filter', 'test');
  assert.equal(await app.page.locator('article.order').count(), 3);
  assert.equal(await app.page.locator('article.order .pill.p-test').count(), 3);
  assert.match(await app.mainText(), /Testauftrag \(automatisch\)/);
  await app.saved();
  await app.close();
});

test('Testaufträge zählen nicht in Umsatz, Reports und Kassabuch', async () => {
  const app = await openApp({ rows: rows() });
  assert.deepEqual(await app.ev(() => repRows().map(o => o.id)), ['echt']);
  await app.ev(() => { ui.rep.only = false; });
  assert.deepEqual(await app.ev(() => repRows().map(o => o.id)), ['echt']);
  assert.deepEqual(await app.ev(() => kbRows().map(x => x.ref)), ['Q-1']);
  await app.act('go', 'reports');
  await app.act('repKind', 'kassabuch');
  assert.doesNotMatch(await app.mainText(), /Noch nicht bezahlte Aufträge/);
  await app.act('go', 'umsatz');
  const t = await app.mainText();
  assert.ok(t.includes(await app.ev(() => money(49))), 'nur der echte Auftrag');
  assert.match(t, /Alles bezahlt/);
  await app.close();
});

test('Testauftrag lässt sich wie ein normaler Auftrag bearbeiten', async () => {
  const app = await openApp({ rows: rows() });
  const id = await app.ev(() => S.orders.find(o => o.test).id);
  await app.act('advance', id);
  assert.equal(await app.ev(id => S.orders.find(o => o.id === id).status, id), 'in_arbeit');
  await app.saved();
  await app.close();
});
