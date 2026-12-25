// Анонимные отзывы на настоящем сервере: что видят все, что видит автор, что видит админка, и обновление базы с уже оставленными отзывами.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(import.meta.dirname, '..'), UA = 'reviews-test', ANON = 'Анонимный покупатель';
const probe = net.createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port, base = `http://127.0.0.1:${port}`;
await new Promise(done => probe.close(done));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaigame-reviews-')), file = path.join(dir, 'shop.db');
let server;
async function boot() {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: ROOT, stdio: 'ignore',
    env: { PATH: process.env.PATH, HOME: dir, HOST: '127.0.0.1', PORT: String(port), DB_PATH: file, PAYMENT_MODE: 'test', INDEXNOW: 'off' } });
  for (let i = 0; !(await fetch(base + '/api/health').then(r => r.ok, () => false)); i++) {
    assert.ok(i < 100 && server.exitCode === null, 'сервер не запустился');
    await new Promise(done => setTimeout(done, 100));
  }
}
const stop = async () => { server.kill(); await once(server, 'exit'); };
await boot();
test.after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

const sql = (text, ...a) => { const db = new DatabaseSync(file, { timeout: 5000 }); try { return db.prepare(text)[/^\s*(select|pragma \w+$)/i.test(text) ? 'all' : 'run'](...a); } finally { db.close(); } };
// Лимит — 10 отзывов в минуту с одного адреса, поэтому у покупателя адрес каждый раз новый; вход в админку привязан к сети — у неё он один.
let addr = 0;
const send = (sid, url, body) => fetch(base + '/api/' + url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', 'X-Vaigame': '1', 'User-Agent': UA, ...(!url.startsWith('admin/') && { 'X-Forwarded-For': `192.0.2.${++addr}` }), ...(sid && { Cookie: sid }) } });
async function enter(email, name) {
  const r = await send('', 'auth/enter', { email, password: 'надёжный-пароль', create: true, consent: true });
  sql('UPDATE users SET name=?, avatar=? WHERE email=?', name, name + '.webp', email);
  return r.headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
}
const ask = async (sid, url, body) => { const r = await send(sid, url, body), data = await r.json(); assert.equal(r.status, 200, `${url}: ${JSON.stringify(data)}`); return data; };
async function done(sid) {
  const { order } = await ask(sid, 'orders', { gameId: 'roblox', packageId: 'r500', account: 'ivan@example.test', payMethod: 'SBP' });
  sql(`UPDATE orders SET status='done' WHERE id=?`, order.id);
  return order.id;
}
const listed = async text => (await ask('', 'reviews?game=roblox')).reviews.find(r => r.text === text);
const buyer = await enter('ivan@example.test', 'ИванПетров');

test('Анонимный отзыв: в общий список не уходит ничего об авторе, оценка считается как обычно', async () => {
  const id = await done(buyer);
  const { review } = await ask(buyer, `orders/${id}/review`, { rating: 5, text: id, anonymous: true });
  assert.equal(review.anonymous, true);
  const { id: uid } = sql('SELECT id FROM users WHERE email=?', 'ivan@example.test')[0];
  for (const url of ['reviews', 'reviews?game=roblox', 'reviews?limit=6']) {
    const data = await ask('', url), r = data.reviews[0], raw = JSON.stringify(data);
    assert.deepEqual([r.userName, r.avatar, r.anonymous, r.rating, data.avg], [ANON, null, true, 5, 5]);
    for (const secret of ['ИванПетров', 'ivan@', '.webp']) assert.ok(!raw.includes(secret), `${url}: ${secret}`);
    assert.ok(!Object.keys(r).some(k => /user_?id|email|order/i.test(k)), Object.keys(r).join());
    assert.ok(!Object.entries(r).some(([k, v]) => k !== 'id' && v === uid));
  }
  assert.equal((await ask(buyer, 'reviews')).reviews[0].userName, ANON); // и сам автор видит общий список так же
});

test('Автор видит у себя пометку; правка со старой страницы, без галочки, имя не раскрывает', async () => {
  const id = await done(buyer), mine = async () => (await ask(buyer, 'orders')).orders.find(o => o.id === id).review;
  await ask(buyer, `orders/${id}/review`, { rating: 4, text: id, anonymous: true });
  assert.equal((await mine()).anonymous, true);
  const old = await ask(buyer, `orders/${id}/review`, { rating: 3, text: id });
  assert.equal(old.review.anonymous, true);
  assert.deepEqual([(await listed(id)).userName, (await listed(id)).rating], [ANON, 3]);
  await ask(buyer, `orders/${id}/review`, { rating: 3, text: id, anonymous: false });
  const open = await listed(id);
  assert.deepEqual([open.userName, open.avatar, open.anonymous], ['ИванПетров', 'avatars/ИванПетров.webp', false]);
  await ask(buyer, `orders/${id}/review`, { rating: 3, text: id, anonymous: true });
  assert.deepEqual([(await listed(id)).userName, (await listed(id)).avatar], [ANON, null]);
  assert.equal(sql('SELECT COUNT(*) n FROM reviews WHERE order_id=?', id)[0].n, 1);
});

test('Без галочки отзыв подписан именем и фото из профиля', async () => {
  const id = await done(buyer);
  await ask(buyer, `orders/${id}/review`, { rating: 5, text: id });
  const r = await listed(id);
  assert.deepEqual([r.userName, r.avatar, r.anonymous], ['ИванПетров', 'avatars/ИванПетров.webp', false]);
});

test('Админка показывает автора анонимного отзыва и пометку, поиск находит его по имени', async () => {
  const boss = await enter('boss@example.test', 'Владелец'), now = Date.now(), sha = s => crypto.createHash('sha256').update(s).digest('hex');
  assert.equal((await send(buyer, 'admin/reviews')).status, 403);
  sql(`UPDATE users SET is_admin=1, totp_on_at=?, totp_secret='JBSWY3DPEHPK3PXP' WHERE email='boss@example.test'`, now);
  const id = sql('SELECT order_id FROM reviews WHERE anonymous=1 LIMIT 1')[0].order_id;
  sql('UPDATE sessions SET adm_until=?, adm_seen=?, adm_net=?, adm_ua=? WHERE token_hash=?', now + 36e5, now, '127.0.0.1', sha(UA), sha(boss.slice(4)));
  const { reviews } = await ask(boss, 'admin/reviews?q=' + encodeURIComponent('иванпетров'));
  const r = reviews.find(x => x.orderId === id);
  assert.deepEqual([r.userName, r.userEmail, r.avatar, r.anonymous], ['ИванПетров', 'ivan@example.test', 'avatars/ИванПетров.webp', true]);
});

test('Обновление базы: прежние отзывы остаются с именем, повторный запуск ничего не меняет', async () => {
  await stop();
  sql('DELETE FROM reviews WHERE anonymous=1');
  sql('ALTER TABLE reviews DROP COLUMN anonymous');
  sql('PRAGMA user_version=19');
  const before = sql('SELECT * FROM reviews');
  assert.ok(before.length);
  for (let i = 0; i < 2; i++) {
    await boot();
    assert.equal(sql('PRAGMA user_version')[0].user_version, 20);
    assert.deepEqual(sql('SELECT * FROM reviews').map(({ anonymous, ...r }) => (assert.equal(anonymous, 0), r)), before.map(r => ({ ...r })));
    assert.equal((await ask('', 'reviews')).reviews[0].userName, 'ИванПетров');
    if (!i) await stop();
  }
});

// Когда просить отзыв, решает страница. Достаём это правило из app.js, чтобы правки витрины его не сломали.
test('Отзыв просим у любого выполненного заказа, с кодом тоже, и один раз', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8').match(/\n  function askHtml\(o\) \{\n[\s\S]*?\n  \}\n/)?.[0];
  assert.ok(src, 'в app.js нет askHtml');
  const ask = new Function('esc', 'asked', `${src}; return askHtml;`)(String, new Map());
  const order = more => ({ id: 'VG-1', status: 'done', hasCode: false, winterPrize: null, review: null, ...more });
  assert.match(ask(order()), /Как прошла покупка\?/);
  assert.equal(ask(order()).match(/data-rate="[1-5]"/g).length, 5);
  for (const status of ['pending', 'paid', 'processing', 'canceled', 'refunded']) assert.equal(ask(order({ status })), '', status);
  assert.match(ask(order({ hasCode: true })), /Как прошла покупка\?/, 'код ещё не открыт');
  assert.match(ask(order({ hasCode: true, code: 'TEST-1' })), /Код подошёл\?/);
  assert.match(ask(order({ winterPrize: 7 })), /Как вам приз\?/);
  assert.equal(ask(order({ review: { rating: 1, hidden: true } })), '', 'отзыв уже есть, хотя и скрыт модератором');
});
