/*
 * Online-Aufträge: Das echte SQL-Skript läuft hier in einer eingebauten
 * PostgreSQL-Datenbank (PGlite). Geprüft werden Preise, Plätze, Bestätigung
 * und vor allem, dass Besucher keine fremden Daten sehen können.
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const SQL = await readFile(new URL('../supabase/online-auftraege.sql', import.meta.url), 'utf8');
const ME = '11111111-1111-1111-1111-111111111111', OTHER = '22222222-2222-2222-2222-222222222222';
let db, D;
const add = n => { const d = new Date(D + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const q = async (s, p) => (await db.query(s, p)).rows;
const as = async (role, uid, fn) => {
  await db.exec(`set role ${role}; select set_config('test.uid','${uid || ''}',false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('test.uid','',false);`); }
};
const anon = (s, p) => as('anon', '', () => q(s, p));
const call = async (fn, ...a) => (await anon(`select ${fn}(${a.map((_, i) => '$' + (i + 1)).join(',')}) v`, a))[0].v;
const doc = async (col, id) => (await q('select data from docs where owner=$1 and col=$2 and id=$3', [ME, col, id]))[0]?.data;
const docs = async col => (await q('select data from docs where owner=$1 and col=$2 order by data->>\'no\'', [ME, col])).map(r => r.data);
const put = (col, id, data, owner = ME) => q('insert into docs values($1,$2,$3,$4,now()) on conflict(owner,col,id) do update set data=excluded.data', [owner, col, id, data]);

const WEB = () => ({ active: true, week: { 0: 4, 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4 }, day: {}, min: 1, mail: 'x@example.ch', cond: 'Text', off: {} });
const settings = web => put('meta', 'app', { settings: { name: 'BSS Test', address: 'Teststrasse 1', labor: 25, web }, nextNo: 7 });
const R = (o = {}) => ({ model: 'Wilson Blade 98 v9', main: 's1', kgM: '23.5', same: true, svc: [], ...o });
const P = (o = {}) => ({ vor: 'Anna', nach: 'Muster', tel: '079 555 01 23', pay: 'twint', note: '', bring: add(1), hol: add(3), r: [R()], ...o });
const tokOf = async no => (await q(`select data->>'tok' t from docs where col='web' and (data->>'no')::int=$1`, [no]))[0].t;

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    create table public.docs(owner uuid not null, col text not null, id text not null, data jsonb not null, updated_at timestamptz default now(), primary key(owner,col,id));
    alter table public.docs enable row level security;
    grant all on public.docs to anon, authenticated;
    create policy eigene on public.docs for all using (owner = auth.uid()) with check (owner = auth.uid());
    insert into auth.users values ('${ME}');`);
  await db.exec(SQL); await db.exec(SQL); // zweimal ausführen darf nichts kaputt machen
  D = (await q(`select to_char(bss_private.today(),'YYYY-MM-DD') d`))[0].d;
});
beforeEach(async () => {
  await db.exec('delete from docs'); await settings(WEB());
  await put('strings', 's1', { id: 's1', name: 'Babolat RPM Blast', gauge: '1.25', price: 22 });
  await put('strings', 's2', { id: 's2', name: 'Luxilon ALU Power', gauge: '1.25', price: 24.1 });
  await put('strings', 's0', { id: 's0', name: 'Multiful', price: 0 });
  await put('materials', 'm1', { id: 'm1', name: 'Wilson Pro Overgrip', cat: 'Overgrip', price: 12 });
  await put('materials', 'm2', { id: 'm2', name: 'Syntec Pro', cat: 'Griffband', price: 16 });
  await put('materials', 'm3', { id: 'm3', name: 'Dämpfer', cat: 'Dämpfer', price: 3 });
  await put('models', 'md', { id: 'md', brand: 'Wilson', model: 'Blade 98 v9' });
});

test('Angebot: nur Artikel mit Preis, keine Kundendaten', async () => {
  await put('customers', 'c1', { id: 'c1', name: 'Geheim Person', phone: '079 111 22 33', rackets: [] });
  const c = await call('web_catalog');
  assert.deepEqual(c.strings.map(s => s.name), ['Babolat RPM Blast', 'Luxilon ALU Power']);
  assert.deepEqual([c.over.length, c.basic.length, c.models.length, c.labor], [1, 1, 1, 25]);
  assert.equal(c.days[add(3)], 4);
  assert.doesNotMatch(JSON.stringify(c), /Geheim|079 111/);
});
test('Telefonnummer der Quittung erscheint nicht auf der Webseite', async () => {
  for (const [a, b] of [['Teststrasse 15\n5442 Ort\n079 555 01 23', 'Teststrasse 15\n5442 Ort'], ['Teststrasse 15\nTel. +41 79 555 01 23\n5442 Ort', 'Teststrasse 15\n5442 Ort'], ['Weg 100, 5442 Ort, Telefon: 056/555.01.23', 'Weg 100, 5442 Ort'], ['Weg 1\n5442 Ort', 'Weg 1\n5442 Ort'], ['', '']]) {
    await put('meta', 'app', { settings: { name: 'BSS', address: a, labor: 25, web: WEB() }, nextNo: 7 }); assert.equal((await call('web_catalog')).address, b, a);
  }
});
test('Ausgeschaltet: kein Angebot und keine Aufträge', async () => {
  await settings({ ...WEB(), active: false });
  assert.equal((await call('web_catalog')).active, false);
  await assert.rejects(call('web_submit', P()), /keine Online-Aufträge/);
});
test('Ausgeblendete Artikel sind nicht wählbar', async () => {
  await settings({ ...WEB(), off: { s1: true } });
  assert.deepEqual((await call('web_catalog')).strings.map(s => s.id), ['s2']);
  await assert.rejects(call('web_submit', P()), /nicht mehr verfügbar/);
});
test('Preise rechnet die Datenbank: Hybrid, eigene Saite, Griffbänder', async () => {
  const r = await call('web_submit', P({ total: 1, r: [
    R({ price: 1 }), R({ same: false, cross: 's2', kgC: '22' }), R({ main: 'own', mainOwn: 'Naturdarm', same: false, cross: 's1', kgC: '22' }),
    R({ main: 'own', svc: [{ k: 'over', v: 'm1' }, { k: 'basic', v: 'm2' }] })] }));
  const w = (await docs('web'))[0];
  assert.deepEqual(w.r.map(x => x.price), [47, 48.05, 36, 53]);
  assert.equal(r.total, 184.05); assert.equal(w.r[2].main, 'Eigene Saite (Naturdarm)');
  assert.deepEqual(Object.keys(r).sort(), ['no', 'total'], 'der geheime Link darf nicht zurückkommen');
});
test('Ungültige Angaben werden abgelehnt', async () => {
  for (const [o, re] of [[{ vor: ' ' }, /Vorname/], [{ tel: '056 123 45 67' }, /Handy/], [{ tel: '12' }, /Handy/], [{ pay: 'x' }, /Bezahlung/], [{ r: [] }, /Schläger/], [{ r: 'x' }, /Schläger/],
    [{ r: [R({ kgM: '5' })] }, /Härte/], [{ r: [R({ kgM: 'NaN' })] }, /Härte/], [{ r: [R({ main: 's0' })] }, /verfügbar/], [{ r: [R({ main: 'c1' })] }, /verfügbar/], [{ r: [R({ svc: [{ k: 'over', v: 'm3' }] })] }, /Griffband/],
    [{ r: [R({ svc: [{ v: 'm1' }] })] }, /Dienstleistung/], [{ website: 'spam' }, /ungültig/], [{ bring: add(-1) }, /Abgabetag/], [{ hol: add(1) }, /Abgabetag/], [{ hol: add(500) }, /Abgabetag/], [{ hol: '2027-02-31' }, /Abgabetag/], [{ note: 'x'.repeat(30000) }, /ungültig/]])
    await assert.rejects(call('web_submit', P(o)), re, JSON.stringify(o).slice(0, 80));
  assert.equal((await docs('web')).length, 0);
});
test('Plätze: Auftragsbuch und Reservationen zählen, voll ist voll', async () => {
  await settings({ ...WEB(), day: { [add(2)]: 0 } }); await put('orders', 'o1', { id: 'o1', no: 1, dueAt: add(3) });
  await put('orders', 'o2', { id: 'o2', no: 2, dueAt: add(3), test: true });
  await call('web_submit', P({ r: [R(), R()] }));
  assert.equal((await call('web_catalog')).days[add(3)], 1);
  await assert.rejects(call('web_submit', P({ r: [R(), R()] })), /freie Plätze/);
  await call('web_submit', P());
  assert.equal((await call('web_catalog')).days[add(3)], 0);
});
test('Mehrere Schläger verteilen sich auf mehrere Tage, wenn genug Vorlauf da ist', async () => {
  const one = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, 1])), days = async () => (await call('web_catalog')).days;
  await settings({ ...WEB(), week: one, day: { [add(3)]: 0 } });
  await assert.rejects(call('web_submit', P({ hol: add(2), r: [R(), R()] })), /späteren Tag/, 'zu wenig Vorlauf');
  await assert.rejects(call('web_submit', P({ hol: add(3) })), /freie Plätze/, 'geschlossener Abholtag');
  const { no } = await call('web_submit', P({ hol: add(5), r: [R(), R(), R()] })), w = (await docs('web'))[0];
  assert.deepEqual(w.plan, [add(2), add(4), add(5)]); let d = await days(); assert.deepEqual([d[add(1)], d[add(2)], d[add(4)], d[add(5)], d[add(6)]], [1, 0, 0, 0, 1]);
  const tok = await tokOf(no); assert.equal((await call('web_order', tok)).plan, undefined);
  await assert.rejects(call('web_submit', P({ hol: add(5) })), /freie Plätze/);
  await call('web_answer', tok, true); const o = await docs('orders');
  assert.deepEqual(o.map(x => [x.planAt, x.dueAt]), [[add(2), add(5)], [add(4), add(5)], [undefined, add(5)]]);
  d = await days(); assert.deepEqual([d[add(2)], d[add(4)], d[add(5)], d[add(6)]], [0, 0, 0, 1]);
});
test('Abgelaufene Reservation mit mehreren Schlägern wird neu verteilt', async () => {
  await settings({ ...WEB(), week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, 1])) });
  const { no } = await call('web_submit', P({ hol: add(5), r: [R(), R()] })); await db.exec(`update docs set data=jsonb_set(data,'{holdUntil}',to_jsonb(now()-interval '1 hour')) where col='web'`);
  await put('orders', 'x', { id: 'x', no: 1, dueAt: add(4) }); await call('web_answer', await tokOf(no), true);
  assert.deepEqual((await docs('orders')).filter(o => o.web).map(o => o.planAt || o.dueAt), [add(3), add(5)]);
});
test('Einzelner Tag hat Vorrang, geschlossene Tage fehlen', async () => {
  await settings({ ...WEB(), day: { [add(3)]: 1, [add(4)]: 0 } });
  const c = await call('web_catalog');
  assert.equal(c.days[add(3)], 1); assert.equal(add(4) in c.days, false);
  await assert.rejects(call('web_submit', P({ hol: add(4) })), /freie Plätze/);
});
test('Bestätigen legt Kunde und Aufträge an, doppelt tippen ändert nichts', async () => {
  const { no } = await call('web_submit', P({ note: 'Bitte <b>straff</b>', r: [R({ svc: [{ k: 'over', v: 'm1' }] }), R({ model: 'Völkl V1', same: false, cross: 's2', kgC: '22' })] }));
  const tok = await tokOf(no), v = await call('web_order', tok);
  assert.equal(v.vor, 'Anna'); assert.equal(v.tok, undefined); assert.equal(v.id, undefined);
  await call('web_answer', tok, true); await call('web_answer', tok, true);
  const o = await docs('orders'), c = await docs('customers');
  assert.equal(o.length, 2); assert.equal(c.length, 1);
  assert.deepEqual([c[0].name, c[0].phone, o[0].no, o[1].no], ['Anna Muster', '+41795550123', 7, 8]);
  assert.deepEqual([o[1].racketNote, o[1].main, o[1].cross, o[1].tMain, o[1].tCross, o[1].status, o[1].dueAt], ['Völkl V1', 'Babolat RPM Blast', 'Luxilon ALU Power', '23.5', '22', 'angenommen', add(3)]);
  assert.equal(o[0].items[0].price, 12); assert.match(o[0].notes, /TWINT im Voraus/);
  assert.equal((await doc('meta', 'app')).nextNo, 9); assert.equal((await docs('models')).length, 1);
  assert.equal((await call('web_catalog')).days[add(3)], 2, 'bestätigte Aufträge dürfen nicht doppelt zählen');
});
test('Zahlungsarten: TWINT im Voraus, TWINT oder bar bei der Abholung', async () => {
  assert.deepEqual((await call('web_catalog')).pays, ['twint', 'hol_twint', 'hol_bar']);
  for (const [pay, re] of [['hol_twint', /per TWINT bei Abholung/], ['hol_bar', /bar bei Abholung/], ['hol', /zahlt bei Abholung/]]) {
    const { no } = await call('web_submit', P({ pay })); await call('web_answer', await tokOf(no), true);
    const o = (await docs('orders')).find(x => x.web === no); assert.match(o.notes, re); assert.equal(o.webPay, pay);
  }
});
test('Bestehender Kunde wird erkannt und nicht verändert', async () => {
  const c = { id: 'c1', name: 'anna muster', phone: '079 555 01 23', notes: 'x', rackets: [{ id: 'r1', brand: 'Wilson', model: 'Blade 98 v9' }] };
  await put('customers', 'c1', c);
  const { no } = await call('web_submit', P()); await call('web_answer', await tokOf(no), true);
  assert.deepEqual(await docs('customers'), [c]);
  const o = (await docs('orders'))[0]; assert.deepEqual([o.customerId, o.racketId, o.racketNote], ['c1', 'r1', '']);
});
test('Ablehnen gibt die Plätze frei und lässt sich nicht mehr bestätigen', async () => {
  const { no } = await call('web_submit', P()), tok = await tokOf(no);
  assert.equal((await call('web_answer', tok, false)).st, 'abgelehnt');
  assert.equal((await call('web_catalog')).days[add(3)], 4);
  await assert.rejects(call('web_answer', tok, true), /bereits abgelehnt/); assert.equal((await docs('orders')).length, 0);
});
test('Abgelaufene Reservation: nur bestätigen, wenn noch Platz ist', async () => {
  const { no } = await call('web_submit', P()), tok = await tokOf(no);
  await db.exec(`update docs set data=jsonb_set(data,'{holdUntil}',to_jsonb(now()-interval '1 hour')) where col='web'`);
  await settings({ ...WEB(), day: { [add(3)]: 0 } });
  await assert.rejects(call('web_answer', tok, true), /ausgebucht/);
  await settings(WEB()); assert.equal((await call('web_answer', tok, true)).st, 'best');
});
test('Falsche oder geratene Links liefern nichts', async () => {
  await call('web_submit', P());
  for (const t of ['', 'x', '0'.repeat(32), "' or 1=1 --", null]) { assert.equal(await call('web_order', t), null); await assert.rejects(call('web_answer', t, true), /ungültig/); }
});
test('Massenaufträge werden gebremst', async () => {
  await settings({ ...WEB(), week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, 99])) });
  for (let i = 0; i < 3; i++) await call('web_submit', P());
  await assert.rejects(call('web_submit', P()), /mehrere Aufträge unbestätigt/);
  for (let i = 0; i < 17; i++) await call('web_submit', P({ tel: '07955502' + String(i).padStart(2, '0') }));
  await assert.rejects(call('web_submit', P({ tel: '0795559999' })), /sehr viele Aufträge/);
});
test('Zugriffsschutz: Besucher und fremde Logins kommen nicht an Daten', async () => {
  const { no } = await call('web_submit', P()), id = (await docs('web'))[0].id;
  assert.equal((await anon('select * from docs')).length, 0);
  await assert.rejects(anon(`insert into docs values('${ME}','orders','x','{}',now())`), /row-level security/);
  for (const s of ['select * from bss_private.web_owner', 'select bss_private.meta()', 'select bss_private.used(current_date)', `select web_sent('${id}')`]) await assert.rejects(anon(s), /permission denied/, s);
  assert.equal((await as('authenticated', OTHER, () => q('select * from docs'))).length, 0);
  await assert.rejects(as('authenticated', OTHER, () => q('select web_sent($1)', [id])), /Nicht erlaubt/);
  await as('authenticated', ME, () => q('select web_sent($1)', [id])); assert.equal((await doc('web', id)).st, 'gesendet'); assert.ok(no);
});
test('Skript stoppt, wenn docs öffentlich lesbar ist', async () => {
  await db.exec('create policy offen on docs for select using (true)');
  await assert.rejects(db.exec(SQL), /STOPP/); await db.exec('rollback; drop policy offen on docs');
});

test('E-Mail bei neuem Auftrag: ohne Kundendaten, Fehler blockieren den Auftrag nie', async () => {
  const MAIL = await readFile(new URL('../supabase/online-benachrichtigung.sql', import.meta.url), 'utf8');
  await db.exec(`create schema vault; create table vault.decrypted_secrets(name text, decrypted_secret text); create schema net; create table net.sent(url text, body jsonb, headers jsonb);
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 2000) returns bigint language plpgsql as
      $$ begin insert into net.sent values(url, body, headers); return 1; end $$;`);
  await assert.rejects(db.exec(MAIL), /fehlt der Resend-Schlüssel/); await db.exec('rollback');
  await db.exec(`insert into vault.decrypted_secrets values('bss_resend_key ','falsch')`); await assert.rejects(db.exec(MAIL), /beginnt nicht mit re_/); await db.exec('rollback');
  await db.exec(`update vault.decrypted_secrets set decrypted_secret=E'\\n re_test \\n'`); await db.exec(MAIL); await db.exec(MAIL); await db.exec('delete from net.sent');
  const { no } = await call('web_submit', P({ r: [R(), R()] }));
  let m = await q('select * from net.sent'); assert.equal(m.length, 1);
  assert.deepEqual([m[0].url, m[0].body.to, m[0].headers.Authorization], ['https://api.resend.com/emails', ['x@example.ch'], 'Bearer re_test']);
  assert.match(m[0].body.text, /Schläger: 2\nTotal: CHF 94\.00/); assert.doesNotMatch(JSON.stringify(m[0].body), /Anna|Muster|79555/);
  await call('web_answer', await tokOf(no), true); await put('orders', 'oX', { id: 'oX', no: 99 });
  assert.equal((await q('select * from net.sent')).length, 1, 'nur neue Online-Aufträge lösen eine E-Mail aus');
  await assert.rejects(anon(`select bss_private.web_mail('a','b')`), /permission denied/);
  await db.exec('drop table net.sent'); assert.ok((await call('web_submit', P())).no > no);
});

test('Seiten: Texte und Saiten sind öffentlich, sonst nichts', async () => {
  await db.exec(await readFile(new URL('../supabase/online-seiten.sql', import.meta.url), 'utf8'));
  await put('customers', 'c1', { id: 'c1', name: 'Geheim Person' });
  await settings({ ...WEB(), active: false, off: { s2: true }, texts: { intro: 'Hallo', about: 'Ich', s: { s1: 'Viel Spin', s2: 'versteckt' } } });
  const p = await call('web_pages');
  assert.deepEqual(p.strings, [{ id: 's1', img: false, name: 'Babolat RPM Blast', gauge: '1.25', type: null, price: 22, text: 'Viel Spin' }]);
  assert.deepEqual([p.intro, p.about], ['Hallo', 'Ich']); assert.doesNotMatch(JSON.stringify(p), /Geheim|versteckt/);
  await settings(WEB()); assert.equal((await call('web_pages')).about, '');
});

test('Bilder der Saiten: nur angebotene Saiten und nur echte Bilddaten', async () => {
  const ok = 'data:image/jpeg;base64,/9j/4AAQ=='; await settings({ ...WEB(), off: { s2: true } }); await put('strings', 's3', { id: 's3', name: 'Dritte', price: 9 });
  await put('webimg', 's1', { img: ok }); await put('webimg', 's2', { img: ok }); await put('webimg', 's3', { img: 'data:image/svg+xml;base64,AAAA' }); await put('webimg', 'c1', { img: ok });
  assert.deepEqual(await call('web_images'), { s1: ok }); assert.deepEqual((await call('web_pages')).strings.map(x => [x.id, x.img]), [['s1', true], ['s3', false]]);
  await assert.rejects(anon(`select bss_private.web_img('s2')`), /permission denied/);
});
