/*
 * TWINT-Betragsanfrage beim «Kunde informieren».
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useBrowser, openApp, dbRows, customer, order, TODAY } from './helpers.mjs';

useBrowser();
// Auftrag mit Material und Rabatt: 25 + 24 + 12 − 10 % = 54.90
const rows = (over = {}, settings = {}) => dbRows({
  customers: [customer(over)],
  orders: [order({ status: 'fertig', items: [{ materialId: 'm1', name: 'Wilson Pro Overgrip (3 Stk.)', price: 12, qty: 1 }], discount: { type: 'pct', value: 10 } })],
  settings,
});
const openMessage = async app => { await app.act('message', 'o1'); await app.page.waitForSelector('#msgtxt'); };
const waText = async app => decodeURIComponent((await app.page.getAttribute('#walink', 'href')).split('text=')[1]);

test('TWINT-Anfrage ist optional und zuerst nicht angekreuzt', async () => {
  const app = await openApp({ rows: rows() });
  await openMessage(app);
  assert.equal(await app.page.isChecked('#tw-on'), false);
  assert.equal(await app.page.isVisible('#tw-box'), false);
  assert.doesNotMatch(await app.page.inputValue('#msgtxt'), /TWINT/);
  await app.close();
});

test('angekreuzt: Betrag laut Rechnung, Nummer und Hinweis in der Nachricht', async () => {
  const app = await openApp({ rows: rows() });
  await openMessage(app);
  await app.page.check('#tw-on');
  assert.equal(await app.page.innerText('#tw-amount'), 'CHF 54.90');
  assert.equal(await app.page.innerText('#tw-phone'), '076 288 10 54');
  assert.equal(await app.page.innerText('#tw-reason'), 'Besaitung Auftrag #1');
  const msg = await app.page.inputValue('#msgtxt');
  assert.match(msg, /\nIch schicke dir gleich eine TWINT-Anfrage über CHF 54\.90\.$/);
  assert.equal(await waText(app), msg, 'WhatsApp bekommt denselben Text');
  await app.page.uncheck('#tw-on');
  assert.doesNotMatch(await app.page.inputValue('#msgtxt'), /TWINT/);
  assert.doesNotMatch(await waText(app), /TWINT/);
  await app.close();
});

test('Betrag kopieren markiert den Auftrag als «TWINT angefragt»', async () => {
  const app = await openApp({ rows: rows(), clipboard: true });
  await openMessage(app);
  await app.page.check('#tw-on');
  await app.act('twCopy', 'amount');
  assert.equal(await app.ev(() => navigator.clipboard.readText()), '54.90');
  await app.act('twCopy', 'phone');
  assert.equal(await app.ev(() => navigator.clipboard.readText()), '0762881054');
  assert.equal(await app.ev(() => S.orders[0].twintAt), TODAY);
  assert.match(await app.page.innerText('#tw-status'), /TWINT angefragt/);
  await app.act('close');
  assert.equal(await app.page.locator('article.order .pill.p-twint').count(), 1);
  await app.saved();
  assert.equal((await app.db()).find(x => x.id === 'o1').data.twintAt, TODAY, 'online gespeichert');
  await app.act('markPaid', 'o1');
  assert.equal(await app.page.locator('article.order .pill.p-twint').count(), 0, 'nach dem Bezahlen weg');
  await app.close();
});

test('WhatsApp mit angekreuzter Anfrage markiert ebenfalls', async () => {
  const app = await openApp({ rows: rows() });
  await openMessage(app);
  await app.page.check('#tw-on');
  await app.page.evaluate(() => { document.querySelector('#walink').removeAttribute('target'); document.querySelector('#walink').addEventListener('click', e => e.preventDefault()); });
  await app.page.click('#walink');
  assert.equal(await app.ev(() => S.orders[0].twintAt), TODAY);
  await app.close();
});

test('ohne Häkchen wird nichts markiert', async () => {
  const app = await openApp({ rows: rows() });
  await openMessage(app);
  await app.act('copyMsg');
  assert.equal(await app.ev(() => S.orders[0].twintAt), undefined);
  await app.close();
});

test('selbst geänderter Text geht auch an WhatsApp', async () => {
  const app = await openApp({ rows: rows() });
  await openMessage(app);
  await app.page.fill('#msgtxt', 'Hoi Sandra, fertig!');
  assert.equal(await waText(app), 'Hoi Sandra, fertig!');
  await app.page.check('#tw-on');
  assert.equal(await app.page.inputValue('#msgtxt'), 'Hoi Sandra, fertig!\nIch schicke dir gleich eine TWINT-Anfrage über CHF 54.90.');
  await app.close();
});

test('ohne Handynummer: Hinweis statt Anfrage', async () => {
  const app = await openApp({ rows: rows({ phone: '' }) });
  await openMessage(app);
  await app.page.check('#tw-on');
  assert.match(await app.page.innerText('#tw-box'), /keine Handynummer hinterlegt/);
  assert.equal(await app.page.locator('[data-act="twCopy"]').count(), 0);
  await app.close();
});

test('Einstellungen: standardmässig ankreuzen und eigener Text', async () => {
  const app = await openApp({ rows: rows({}, { twintDefault: true, twintMsg: 'TWINT-Anfrage über {betrag} folgt.' }) });
  await openMessage(app);
  assert.equal(await app.page.isChecked('#tw-on'), true);
  assert.match(await app.page.inputValue('#msgtxt'), /\nTWINT-Anfrage über CHF 54\.90 folgt\.$/);
  await app.act('close');
  await app.act('go', 'einstellungen');
  await app.page.uncheck('#s-twintDefault');
  await app.page.fill('#s-twintMsg', 'Anfrage kommt: {betrag}');
  await app.page.click('[data-submit="saveSettings"] button.primary');
  assert.deepEqual(await app.ev(() => [S.settings.twintDefault, S.settings.twintMsg]), [false, 'Anfrage kommt: {betrag}']);
  await app.close();
});
