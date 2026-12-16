import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createSupport } from '../support.mjs';

function fixture(operator = '900') {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tg_users(chat_id TEXT PRIMARY KEY,active_order_id TEXT,awaiting_support INTEGER,updated_at TEXT);
    CREATE TABLE identities(provider TEXT,subject TEXT,user_id INTEGER);
    CREATE TABLE orders(id TEXT,user_id INTEGER,status TEXT);
    CREATE TABLE users(id INTEGER,name TEXT);
    INSERT INTO tg_users VALUES ('11','VG-ABCDEF01',1,'2026-01-01'),('900',NULL,1,'2026-01-01');
    INSERT INTO identities VALUES ('telegram','11',1);
    INSERT INTO orders VALUES ('VG-ABCDEF01',1,'done');
    INSERT INTO users VALUES (1,'Клиент');
  `);
  const sent = [];
  const inTx = fn => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const make = async (method, body) => ({ message_id: sent.push({ method, ...body }) });
  const start = (tgCall = make, chat = operator) => createSupport({ db, inTx, tgCall, operator: chat,
    adminChat: '', httpError: (status, msg) => Object.assign(new Error(msg), { status }) });
  return { db, sent, start, app: start() };
}
function msg(id, n, text, replyTo) {
  return { chat: { id, type: 'private' }, message_id: n, from: { id, first_name: 'Тест' }, text,
    reply_to_message: replyTo ? { message_id: replyTo } : undefined };
}

test('Вход в поддержку не является сообщением. Дубли и посторонние ответы не уходят клиенту', async () => {
  const { app, sent } = fixture();
  const list = q => app.list(new URLSearchParams({ q })).threads;
  assert.equal(app.count(), 0);
  assert.equal(list('VG-ABCDEF01').length, 1);
  assert.equal(list('')[0].verified, 1);
  app.receive(msg(11, 1, 'Здравствуйте'));
  app.receive(msg(11, 1, 'Здравствуйте'));
  app.receive(msg(22, 1, 'VG-ABCDEF01'));
  await app.flush();
  assert.equal(sent.length, 2);
  assert.equal(app.count(), 2);
  assert.equal(list('ЗДРАВСТВУЙТЕ')[0].verified, 1);
  assert.match(sent[1].text, /владелец не подтверждён/);
  assert.equal(app.receive(msg(900, 2, 'Ответ', 555)), 'unlinked');
  app.receive(msg(900, 3, 'Ответ на первое', 1));
  app.receive(msg(900, 3, 'Ответ на первое', 1));
  await app.flush();
  assert.deepEqual(sent.map(s => s.chat_id), ['900', '900', '11']);
  assert.equal(app.count(), 1);
  assert.equal(app.history(1).messages.at(-1).side, 'operator');
});

test('Бот знает получателя по заголовку, вложению и длинному сообщению', async () => {
  const { app, sent } = fixture();
  app.receive({ ...msg(11, 1), photo: [{ file_id: 'photo-id' }], caption: 'Скриншот' });
  app.receive(msg(22, 2, 'а'.repeat(4096)));
  await app.flush();
  assert.equal(sent[1].method, 'sendPhoto');
  assert.equal(sent[1].caption, 'Скриншот');
  assert.equal(sent[3].text.length, 4096);
  assert(!JSON.stringify(app.history(1)).includes('photo-id'));
  for (let i = 1; i <= 4; i++) app.receive(msg(900, i + 10, 'Ответ', i));
  await app.flush();
  assert.deepEqual(sent.slice(4).map(s => s.chat_id), ['11', '11', '22', '22']);
});

test('История и очередь переживают отсутствие чата, сетевой сбой и перезапуск', async () => {
  const { app, db, sent, start } = fixture('');
  app.receive(msg(11, 8, 'Первое'));
  app.receive(msg(11, 9, 'Второе'));
  await app.flush();
  assert.equal(sent.length, 0);
  assert.equal(app.history(1).messages.length, 2);
  await start(async () => { throw new Error('offline'); }, '900').flush();
  assert.equal(db.prepare('SELECT sum(attempts) n FROM support_messages').get().n, 1);
  db.exec('UPDATE support_messages SET retry_at=0');
  await start(undefined, '900').flush();
  assert.equal(sent.length, 2);
  assert.match(sent[0].text, /Первое/);
  assert.match(sent[1].text, /Второе/);
  await start(undefined, '900').flush();
  assert.equal(sent.length, 2);
});

test('Закрытие, повторное обращение и защита от устаревшего ответа админа', async () => {
  const { app, sent } = fixture();
  app.receive(msg(11, 1, 'Вопрос'));
  app.action(1, { action: 'close', closed: false, lastId: 1 });
  assert.equal(app.count(), 0);
  app.receive(msg(11, 2, 'Дополнение'));
  assert.equal(app.count(), 1);
  const reply = { action: 'reply', text: 'Уточняем', closed: false, lastId: 2 };
  app.action(1, reply);
  assert.throws(() => app.action(1, reply), { status: 409 });
  await app.flush();
  assert.equal(sent.at(-1).chat_id, '11');
  assert.equal(app.count(), 0);
});
