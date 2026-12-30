/*
 * Online-Aufträge von Anfang bis Schluss: Die Kundenseite läuft im echten
 * Browser gegen das echte SQL-Skript (PGlite), danach wird der Bereich
 * «Online» im Auftragsbuch geprüft.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PGlite } from '@electric-sql/pglite';
import { useBrowser, openApp, dbRows, order, customer } from './helpers.mjs';

useBrowser();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ME = '11111111-1111-1111-1111-111111111111';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
let db, browser;
before(async () => {
  browser = await chromium.launch(); db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; insert into auth.users values('${ME}');
    create table public.docs(owner uuid,col text,id text,data jsonb,updated_at timestamptz,primary key(owner,col,id)); alter table public.docs enable row level security;`);
  await db.exec(await readFile(path.join(ROOT, 'supabase/online-auftraege.sql'), 'utf8'));
  const web = { active: true, week: { 0: 4, 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4 }, day: {}, min: 1, mail: 'info@example.ch', cond: 'Bezahlung per TWINT.', off: {} };
  for (const r of [...dbRows({ settings: { web, address: 'Teststrasse 1\n5442 Fislisbach\nTel. 079 555 01 23' } }), { col: 'materials', id: 'm9', data: { id: 'm9', name: 'Griff', cat: 'Griffband', price: 16 } }, { col: 'strings', id: 'sx', data: { id: 'sx', name: '<img src=x onerror=boom()>', price: 30 } }])
    await db.query('insert into docs values($1,$2,$3,$4,now())', [ME, r.col, r.id, r.data]);
});
after(() => browser.close());

async function site(hash = '', viewport = { width: 375, height: 800 }) {
  const ctx = await browser.newContext({ viewport, locale: 'de-CH', timezoneId: 'Europe/Zurich' }), page = await ctx.newPage(), problems = [];
  page.on('pageerror', e => problems.push(String(e))); page.on('console', m => { if (/Content Security|Refused/.test(m.text())) problems.push(m.text()); });
  await page.route('**/*', async route => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (rq.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
      const b = JSON.parse(rq.postData() || '{}'), k = Object.keys(b), fn = u.pathname.split('/').pop();
      try { await db.exec('set role anon'); const r = await db.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) v`, Object.values(b)); return route.fulfill({ status: 200, headers: h, json: r.rows[0].v }); }
      catch (e) { return route.fulfill({ status: 400, headers: h, json: { message: e.message } }); } finally { await db.exec('reset role'); }
    }
    if (u.origin !== 'https://bss.test') { problems.push('Fremde Adresse: ' + u.href); return route.abort(); }
    const f = u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname;
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(f)], body: await readFile(path.join(ROOT, f)) });
  });
  await page.goto('https://bss.test/auftrag/' + hash); await page.waitForSelector('h2');
  return { page, problems, next: () => page.click('[data-a=next]'), close: async () => { assert.deepEqual(problems, []); await ctx.close(); } };
}
const row = async col => (await db.query('select data from docs where col=$1 order by data->>\'no\'', [col])).rows.map(r => r.data);
const wide = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('Kunde erfasst zwei Schläger, bestätigt über den Link, Auftrag steht im Auftragsbuch', async () => {
  const a = await site(), p = a.page;
  assert.equal(await p.isVisible('#impressum p'), false); await p.click('#impressum summary'); assert.match(await p.innerText('#impressum'), /Bellafiore Sport Services[\s\S]*5442 Fislisbach[\s\S]*@gmail\.com[\s\S]*CHE-153\.129\.839/); assert.ok(await wide(p));
  await a.next(); assert.equal(await p.locator('.e').count(), 3);
  await p.fill('#i-d-vor', 'Anna'); await p.fill('#i-d-nach', '<b>Test</b>'); await p.fill('#i-d-tel', '079 555 01 23'); assert.ok(await wide(p)); await a.next();
  await p.selectOption('#i-d-r-0-model', 'Wilson Blade 98 v9'); await p.selectOption('#i-d-r-0-main', 's1'); await p.fill('#i-d-r-0-kgM', '23,5'); await p.check('#i-d-r-0-same');
  assert.deepEqual(await p.locator('.eq input').evaluateAll(x => x.map(i => i.value)), ['gleich wie längs', 'gleich wie längs']);
  await p.click('[data-a=addsvc][data-v=over]'); await p.selectOption('#i-d-r-0-svc-0-v', 'm1');
  await p.click('[data-a=dupr]'); await p.selectOption('#i-d-r-1-main', 'own'); await p.fill('#i-d-r-1-mainOwn', 'Naturdarm'); assert.ok(await wide(p));
  assert.match(await p.innerText('.tot'), /96\.00/); await a.next();                     // 25+22+12 + 25+0+12
  await p.locator('.cal button:enabled').first().click();
  if (!await p.locator('.cal button.n:enabled').count()) await p.click('[data-a=mon][data-v="1"]');
  assert.match(await p.locator('.cal button.n:enabled').first().innerText(), /4 frei/);
  await p.locator('.cal button.n:enabled').first().click(); assert.ok(await wide(p)); await a.next();
  await p.click('[data-a=send]'); assert.match(await p.innerText('.e'), /Bezahlung/);
  assert.deepEqual(await p.locator('#i-d-pay option').allInnerTexts(), ['Bitte wählen', 'Per TWINT im Voraus', 'Per TWINT bei der Abholung', 'Bar bei der Abholung']);
  await p.selectOption('#i-d-pay', 'twint'); await p.click('[data-a=send]'); await p.waitForSelector('text=Jetzt fehlt nur noch');
  await a.close();

  const w = (await row('web'))[0]; assert.equal(w.total, 96); assert.match(w.tok, /^[2-9a-z]{12}$/);
  const b = await site('#' + w.tok), q = b.page;
  assert.match(await q.innerText('main'), /<b>Test<\/b>/, 'Eingaben erscheinen als Text'); assert.match(await q.innerText('main'), /CHF 96\.00/);
  await q.click('[data-a=yes]'); assert.match(await q.innerText('.e'), /Konditionen/); assert.ok(await wide(q));
  await q.check('#agree'); await q.click('[data-a=yes]'); await q.waitForSelector('text=ist bestätigt'); assert.match(await q.innerText('main'), /Teststrasse 1/);
  await b.close();
  const o = await row('orders'); assert.equal(o.length, 2); assert.equal(o[1].main, 'Eigene Saite (Naturdarm)');
});
test('Seiten: ohne Skript keine Tabs, mit Skript Saiten und Über, Eingaben bleiben erhalten', async () => {
  const x = await site(); assert.equal(await x.page.isVisible('#nav'), false); await x.close();
  await db.exec(await readFile(path.join(ROOT, 'supabase/online-seiten.sql'), 'utf8'));
  const y = await site(); assert.deepEqual(await y.page.locator('#nav a').allInnerTexts(), ['Auftrag erfassen', 'Saiten']); await y.close();
  await db.exec(`update docs set data=jsonb_set(data,'{settings,web,texts}','{"about":"Hallo <b>du</b>\\n\\n## Titel **x**\\nEin **fetter** und *kursiver <i>* Text, 2 * 3 * 4\\n- eins\\n- zwei","s":{"s1":"Viel Spin"}}') where col='meta'`);
  const a = await site('', { width: 360, height: 800 }), p = a.page; await p.fill('#i-d-vor', 'Anna');
  await p.click('text=Saiten'); await p.waitForSelector('.strs'); assert.match(await p.innerText('.strs'), /Viel Spin/); assert.ok(await wide(p));
  await p.click('#nav >> text=Über'); await p.waitForSelector('.wide'); assert.match(await p.innerText('.wide'), /<b>du<\/b>/); assert.equal(await p.locator('.wide p').count(), 2);
  assert.deepEqual(await p.locator('.wide').evaluate(e => [...e.querySelectorAll('h3,strong,em,li,i,b')].map(x => x.tagName + ':' + x.textContent)), ['H3:Titel x', 'STRONG:x', 'STRONG:fetter', 'EM:kursiver <i>', 'LI:eins', 'LI:zwei']);
  assert.ok(await p.evaluate(() => { const n = document.querySelector('#nav'); return n.scrollWidth <= n.clientWidth; }), 'alle Tabs passen auf ein schmales Handy');
  await p.click('#nav >> text=Auftrag'); await p.waitForSelector('#i-d-vor'); assert.equal(await p.inputValue('#i-d-vor'), 'Anna'); await a.close();
});
test('Versionen in index.html passen zu den Dateien, damit Handys Änderungen sofort laden', async () => {
  const html = await readFile(path.join(ROOT, 'auftrag/index.html'), 'utf8');
  for (const f of ['app.js', 'style.css']) { const h = createHash('sha256').update(await readFile(path.join(ROOT, 'auftrag', f))).digest('hex').slice(0, 8); assert.ok(html.includes(`${f}?v=${h}"`), `In auftrag/index.html muss ${f}?v=${h} stehen`); }
});
test('Handy: Auswahlfelder bleiben bei einer Auswahl bestehen und öffnen sich nicht nochmals', async () => {
  const a = await site(), p = a.page; await p.fill('#i-d-vor', 'A'); await p.fill('#i-d-nach', 'B'); await p.fill('#i-d-tel', '0795550123'); await a.next();
  await p.click('[data-a=addsvc][data-v=over]'); await a.next(); assert.ok(await p.locator('.e').count() >= 4);
  assert.equal(await p.locator('label select').count(), 0, 'Auswahlfelder dürfen nicht im Label liegen (iPhone)'); assert.equal(await p.getByLabel('Saite längs').count(), 1);
  for (const [id, v] of [['model', '__other'], ['main', 'own'], ['cross', 's1'], ['svc-0-v', 'm1']]) {
    const el = await p.$('#i-d-r-0-' + id); await p.evaluate(() => { window.refocus = 0; document.activeElement.blur(); document.addEventListener('focusin', () => window.refocus++); });
    await el.evaluate((e, v) => { e.value = v; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); }, v); await p.waitForTimeout(50);
    assert.ok(await el.evaluate(e => e.isConnected), id + ' darf nicht ersetzt werden'); assert.equal(await p.evaluate(() => window.refocus), 0); assert.equal(await el.getAttribute('aria-invalid'), null);
  }
  assert.ok(await p.isVisible('#i-d-r-0-other')); assert.ok(await p.isVisible('#i-d-r-0-mainOwn')); assert.equal(await p.isVisible('#i-d-r-0-crossOwn'), false);
  await p.selectOption('#i-d-r-0-main', 's1'); assert.equal(await p.isVisible('#i-d-r-0-mainOwn'), false); assert.match(await p.innerText('.tot'), /CHF/); await a.close();
});
test('Seiten: eigene Titel, leere Felder fallen auf den Standard zurück', async () => {
  await db.exec(`update docs set data=jsonb_set(data,'{settings,web,texts,t}','{"saiten":{"m":"Meine <i>Saiten","h":"Welche Saite passt?","s":""},"ueber":{"h":" "},"auftrag":{"h":"Schläger bespannen"}}') where col='meta'`);
  const a = await site('#saiten'), p = a.page; await p.waitForSelector('.strs'); assert.deepEqual([await p.innerText('#ti'), await p.innerText('#su')], ['Welche Saite passt?', '']);
  assert.deepEqual(await p.locator('#nav a').allInnerTexts(), ['Auftrag erfassen', 'Meine <i>Saiten', 'Über tennisandmore.ch']); assert.ok(await wide(p));
  await p.click('#nav >> text=Über'); await p.waitForSelector('.wide'); assert.equal(await p.innerText('#ti'), 'Über tennisandmore.ch');
  await p.click('#nav >> text=Auftrag'); await p.waitForSelector('.steps'); assert.equal(await p.innerText('#ti'), 'Schläger bespannen'); assert.match(await p.innerText('#su'), /Drei kurze Schritte/); await a.close();
});
test('Kapazität 1 pro Tag: zwei Schläger sind mit genug Vorlauf buchbar', async () => {
  await db.exec(`delete from docs where col in ('orders','web'); update docs set data=jsonb_set(data,'{settings,web,week}','{"0":1,"1":1,"2":1,"3":1,"4":1,"5":1,"6":1}') where col='meta'`);
  const a = await site(), p = a.page; await p.fill('#i-d-vor', 'A'); await p.fill('#i-d-nach', 'B'); await p.fill('#i-d-tel', '0795550199'); await a.next();
  await p.selectOption('#i-d-r-0-main', 's1'); await p.fill('#i-d-r-0-kgM', '23'); await p.check('#i-d-r-0-same'); await p.click('[data-a=dupr]'); await a.next();
  const D = (await row('meta')).length && (await db.query(`select to_char(bss_private.today()+i,'YYYY-MM-DD') d from generate_series(0,3) i`)).rows.map(r => r.d);
  await p.click(`[data-v="${D[0]}"]`); assert.match(await p.innerText('main'), new RegExp('Frühester Abholtag: .*' + D[2].slice(8) + '\\.' + D[2].slice(5, 7)));
  const pick = async d => { const m = async () => p.locator(`[data-v="${d}"]`).count(); if (!await m()) await p.click('[data-a=mon][data-v="1"]'); return p.locator(`[data-v="${d}"]`); };
  if (D[1].slice(0, 7) === D[2].slice(0, 7)) assert.ok(await (await pick(D[1])).isDisabled(), 'ein Tag reicht nicht für zwei Schläger');
  await (await pick(D[2])).click(); await a.next(); await p.selectOption('#i-d-pay', { label: 'Bar bei der Abholung' }); await p.click('[data-a=send]'); await p.waitForSelector('text=Jetzt fehlt nur noch');
  assert.deepEqual((await row('web'))[0].plan, [D[1], D[2]]); await a.close();
});
test('Telefonnummer der Quittung bleibt auch ohne neues Skript unsichtbar', async () => {
  const def = (await db.query(`select pg_get_functiondef('bss_private.no_phone(text)'::regprocedure) d`)).rows[0].d;
  await db.exec(`create or replace function bss_private.no_phone(v text) returns text language sql immutable as $$ select v $$`);
  const a = await site(); assert.equal(await a.page.innerText('#fo'), 'BSS Test, Teststrasse 1, 5442 Fislisbach'); await a.close(); await db.exec(def);
});
test('Seite Saiten zeigt die Bilder, andere Seiten laden sie nicht', async () => {
  const jpg = await browser.newPage().then(async p => { const d = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 60; c.height = 40; return c.toDataURL('image/jpeg'); }); await p.close(); return d; });
  await db.query('insert into docs values($1,$2,$3,$4,now())', [ME, 'webimg', 's1', { img: jpg }]);
  const a = await site(), p = a.page, calls = []; p.on('request', r => calls.push(r.url())); await p.click('#nav a:nth-child(2)'); await p.waitForSelector('.pic img');
  assert.equal(await p.locator('.pic').count(), 1); assert.equal(await p.locator('.pic img').evaluate(e => e.decode().then(() => e.naturalWidth)), 60); assert.ok(await wide(p));
  assert.equal(calls.filter(u => u.endsWith('web_images')).length, 1); await a.close();
});
test('Falscher Link und ausgeschaltete Seite zeigen eine klare Meldung', async () => {
  const a = await site('#b=' + '0'.repeat(32)); assert.match(await a.page.innerText('main'), /gibt es nicht mehr/); await a.close();
  await db.exec(`update docs set data=jsonb_set(data,'{settings,web,active}','false') where col='meta'`);
  const b = await site(); assert.match(await b.page.innerText('main'), /keine Aufträge/); await b.close();
});

const web = (o = {}) => ({ id: 'w1', no: 1001, tok: 'a'.repeat(32), st: 'neu', holdUntil: '2026-11-10T10:00:00Z', vor: 'Anna', nach: 'Muster', tel: '+41795550123', note: '', pay: 'twint', bring: '2026-11-09', hol: '2026-11-11', total: 47,
  r: [{ model: 'Völkl V1', main: 'Babolat RPM Blast', cross: '', tMain: '23.5', tCross: '23.5', labor: 25, stringPrice: 22, items: [], price: 47 }], ...o });
test('Auftragsbuch: Eingang, WhatsApp-Link, Löschen', async () => {
  const app = await openApp({ rows: [...dbRows(), { col: 'web', id: 'w1', data: web() }] });
  assert.equal(await app.page.innerText('#web-n'), '1'); await app.act('go', 'online');
  assert.match(await app.mainText(), /Anna Muster[\s\S]*Völkl V1/);
  await app.act('webMsg', 'w1'); const href = new URL(await app.page.getAttribute('#web-wa', 'href'));
  assert.equal(href.pathname, '/41795550123'); assert.match(href.searchParams.get('text'), new RegExp('https://bss.test/auftrag/#' + 'a'.repeat(32)));
  await app.act('webCopy', 'w1'); await app.page.waitForFunction(() => WEB[0].st === 'gesendet'); assert.equal(await app.page.isVisible('#web-n'), false);
  assert.equal((await app.writes()).filter(x => x.col === 'web').length, 0, 'App schreibt Online-Aufträge nie selbst');
  await app.act('close'); await app.act('webDel', 'w1'); await app.act('confirmYes'); await app.page.waitForFunction(() => !WEB.length);
  assert.equal((await app.db()).filter(x => x.col === 'web').length, 0); await app.close();
});
test('Auftragsbuch: Plätze pro Tag, Wochenplan, Ferien, Auswahllisten', async () => {
  const app = await openApp({ rows: [...dbRows({ customers: [customer()], orders: [order({ dueAt: '2026-11-11' })] }), { col: 'web', id: 'w1', data: web() }], viewport: { width: 375, height: 800 } });
  await app.act('go', 'online'); await app.act('webTab', 'plaetze'); await app.act('webDay', '2026-11-11');
  assert.match(await app.mainText(), /2 belegt, 2 frei/); await app.act('webCapAdd', '1'); assert.equal(await app.page.innerText('#web-cap'), '5');
  await app.act('webStd'); assert.equal(await app.page.innerText('#web-cap'), '4');
  await app.page.fill('#ww-6', '2'); await app.page.locator('#ww-6').blur(); assert.equal(await app.ev(() => webCap('2026-11-14')), 2);
  await app.page.fill('#wr-a', '2026-12-24'); await app.page.fill('#wr-b', '2027-01-03'); await app.page.click('[data-submit=webRange] button'); assert.equal(await app.ev(() => webCap('2026-12-29')), 0);
  assert.ok(await app.ev(() => document.documentElement.scrollWidth <= innerWidth));
  await app.act('webTab', 'angebot'); await app.page.uncheck('#wo-s1'); await app.act('webActive'); await app.saved();
  const m = (await app.db()).find(x => x.col === 'meta').data.settings; assert.equal(m.web.active, true); assert.deepEqual(m.web.off, { s1: true }); assert.equal(m.labor, 25);
  await app.act('go', 'einstellungen'); await app.page.click('[data-submit=saveSettings] button.primary'); assert.equal(await app.ev(() => webCfg().active), true); await app.close();
});
test('Auftragsbuch: verteilte Schläger zählen am Bespannungstag, neuer Abholtermin hebt die Planung auf', async () => {
  const r = web().r[0], app = await openApp({ rows: [...dbRows({ customers: [customer()], orders: [order({ racketId: '', dueAt: '2026-11-13', planAt: '2026-11-12' })] }), { col: 'web', id: 'w1', data: web({ r: [r, r], plan: ['2026-11-10', '2026-11-11'] }) }] });
  assert.deepEqual(await app.ev(() => ['10', '11', '12', '13'].map(d => webUsed('2026-11-' + d))), [1, 1, 1, 0]); assert.match(await app.mainText(), /Bespannen Do 12\.11\./);
  await app.act('go', 'online'); assert.match(await app.mainText(), /Bespannen 1× Di 10\.11\., 1× Mi 11\.11\./);
  await app.act('go', 'auftraege'); await app.act('editOrder', 'o1'); await app.page.fill('#o-due', '2026-11-16'); await app.page.click('[data-submit=saveOrder] button.primary'); assert.equal(await app.ev(() => webUsed('2026-11-16')), 1); await app.close();
});
test('Eigene Saite eines Online-Auftrags landet nicht in den Stammdaten', async () => {
  const app = await openApp({ rows: dbRows({ customers: [customer()], orders: [order({ racketId: '', racketNote: 'Völkl V1', main: 'Eigene Saite (Naturdarm)', stringPrice: 0, web: 1001, webPay: 'twint' })] }) });
  assert.match(await app.mainText(), /Online[\s\S]*TWINT im Voraus[\s\S]*Völkl V1/);
  await app.act('editOrder', 'o1'); await app.page.click('[data-submit=saveOrder] button.primary'); assert.equal(await app.ev(() => S.strings.length), 3); await app.close();
});
test('Auftragsbuch: Texte der Webseite, Entwurf übersteht einen eingehenden Auftrag', async () => {
  const app = await openApp({ rows: dbRows() }); await app.act('go', 'online'); await app.act('webTab', 'seiten');
  await app.page.fill('#wt-about', 'Meine Geschichte'); await app.ev(() => render()); assert.equal(await app.page.inputValue('#wt-about'), 'Meine Geschichte');
  await app.page.fill('#wt-t_saiten_m', 'Meine Saiten'); await app.page.fill('#wt-t_saiten_s', ''); await app.page.fill('#wt-t_ueber_h', ' ');
  await app.page.fill('#wt-s_s1', 'Viel Spin'); await app.page.click('[data-submit=webTexts] button.primary'); await app.saved();
  const w = (await app.db()).find(x => x.col === 'meta').data.settings.web; assert.deepEqual(w.texts, { t: { auftrag: {}, saiten: { m: 'Meine Saiten', s: '' }, ueber: {} }, intro: '', about: 'Meine Geschichte', s: { s1: 'Viel Spin' } });
  assert.equal(w.active, false); await app.close();
});
test('Auftragsbuch: Formatierknöpfe setzen und entfernen, Vorschau zeigt das Ergebnis', async () => {
  const app = await openApp({ rows: dbRows(), viewport: { width: 375, height: 800 } }), p = app.page; await app.act('go', 'online'); await app.act('webTab', 'seiten');
  const pick = (a, b) => p.evaluate(([a, b]) => { const t = document.querySelector('#wt-about'); t.focus(); t.setSelectionRange(a, b); }, [a, b]), val = () => p.inputValue('#wt-about');
  await p.fill('#wt-about', 'Ich spiele gerne'); await pick(4, 11); await app.act('webFmt', 'b|about'); assert.equal(await val(), 'Ich **spiele** gerne');
  assert.equal(await p.innerText('#wp-about strong'), 'spiele'); await app.act('webFmt', 'i|about'); assert.equal(await val(), 'Ich ***spiele*** gerne'); assert.equal(await p.innerText('#wp-about em'), 'spiele');
  await app.act('webFmt', 'i|about'); await app.act('webFmt', 'b|about'); assert.equal(await val(), 'Ich spiele gerne');
  await app.act('webFmt', 'l|about'); assert.equal(await val(), '- Ich spiele gerne'); await app.act('webFmt', 'l|about'); await app.act('webFmt', 'h|about'); assert.equal(await p.innerText('#wp-about h3'), 'Ich spiele gerne');
  assert.equal(await app.ev(() => ui.webT.about), '## Ich spiele gerne'); assert.ok(await app.ev(() => document.documentElement.scrollWidth <= innerWidth)); await app.close();
});
test('Auftragsbuch: Bild einer Saite verkleinern, speichern, entfernen; getippter Text bleibt', async () => {
  const app = await openApp({ rows: dbRows() }), p = app.page; await app.act('go', 'online'); await app.act('webTab', 'seiten'); await p.fill('#wt-about', 'Entwurf');
  const png = Buffer.from(await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 2000; c.height = 1000; c.getContext('2d').fillRect(0, 0, 500, 500); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  await p.setInputFiles('#wi-s1', { name: 'x.png', mimeType: 'image/png', buffer: png }); await p.waitForSelector('.wpic img');
  assert.deepEqual(await p.locator('.wpic img').evaluate(e => e.decode().then(() => [e.naturalWidth, e.naturalHeight])), [640, 320]); assert.equal(await p.inputValue('#wt-about'), 'Entwurf');
  const r = (await app.db()).find(x => x.col === 'webimg'); assert.equal(r.id, 's1'); assert.match(r.data.img, /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/); assert.ok(r.data.img.length < 110000);
  await p.setInputFiles('#wi-s2', { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('kein Bild') }); await p.waitForSelector('text=kann nicht gelesen werden');
  await app.act('webImgDel', 's1'); await app.act('confirmYes'); await p.waitForFunction(() => !Object.keys(WIMG).length); assert.equal((await app.db()).filter(x => x.col === 'webimg').length, 0); await app.close();
});
