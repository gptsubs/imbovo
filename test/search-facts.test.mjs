import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('Покупки из поиска по Москве, без рекламы, администраторов и повторов корзины', t => {
  const dir = mkdtempSync(join(tmpdir(), 'search-facts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'test.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, is_admin INTEGER);
    INSERT INTO users VALUES (1, 0), (2, 1);
    CREATE TABLE orders (id TEXT PRIMARY KEY, cart_id TEXT, user_id INTEGER, src TEXT, amount INTEGER, status TEXT, created_at TEXT)`);
  const add = db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?)');
  const google = { ref: 'https://www.google.com/', land: '/minecraft?p=m330' };
  const ya = { ref: 'https://ya.ru/', land: '/#/game/genshin?p=c330' };
  const day = '2026-12-19 21:00:00';
  add.run('a', 'cart', 1, JSON.stringify(google), 200, 'done', day);
  add.run('b', 'cart', 1, JSON.stringify(google), 100, 'processing', day);
  add.run('c', null, 2, JSON.stringify(ya), 100, 'paid', day);
  add.run('d', null, 1, JSON.stringify({ ...ya, yclid: '999999' }), 100, 'done', day);
  add.run('e', null, 1, JSON.stringify({ ...google, utm_medium: 'cpc', utm_source: 'google' }), 100, 'paid', day);
  add.run('f', null, 1, JSON.stringify(ya), 100, 'paid', day);
  add.run('g', null, 1, JSON.stringify(google), 100, 'pending', day);
  add.run('h', null, 1, JSON.stringify(ya), 100, 'refunded', '2026-12-19 20:59:59');
  add.run('i', null, 1, JSON.stringify(ya), 100, 'done', '2026-12-20 21:00:00');
  add.run('j', null, 1, 'broken', 100, 'done', day);
  add.run('k', null, 1, JSON.stringify(google), 0, 'paid', day);
  db.close();
  const raw = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning',
    fileURLToPath(new URL('../scripts/daily-report.mjs', import.meta.url)), '--search-facts', '--date=2026-12-20'],
    { env: { DB_PATH: dbPath }, encoding: 'utf8' });
  assert.doesNotMatch(raw, /cart|minecraft|c330|ref|user_id|999999/);
  const x = JSON.parse(raw);
  assert.deepEqual(x['2026-12-20'], { orders: 3, paid: 2, yandexPaid: 1, googlePaid: 1 });
  assert.deepEqual(x['2026-12-19'], { orders: 1, paid: 0, yandexPaid: 0, googlePaid: 0 });
  assert.equal(Object.keys(x).length, 21);
});
