// Случаи и задачи CRM: попытки одной покупки, очередь срочного, поддержка, выдача и путь от сигнала до результата.
import test from 'node:test';
import assert from 'node:assert/strict';
import { admin, ago, at, DAY, HOUR, last, MIN, other, period, shop, utc } from './crm-shop.mjs';
import { thanks } from '../crm-cases.mjs';

const one = (s, P = last(7)) => s.crm.unpaid({ period: P }).rows;
const cats = (s, P) => Object.fromEntries(one(s, P).map(r => [r.client.id, r.cat]));
const code = c => e => e.apiCode === c;

test('Неоплаты раскладываются по тому, что известно о счёте, а не по догадке', async t => {
  const s = shop(t), old = ago(5 * HOUR);
  for (let id = 10; id <= 22; id++) s.user(id);
  s.order(10, old);                                                          // счёта нет
  s.bill(s.order(11, old), { made: old, opened: null, status: 'EXPIRED' });  // счёт был, страницу не открывали
  s.bill(s.order(12, old), { made: old, status: 'PENDING' });                // открыл, платёжка молчит
  s.bill(s.order(13, old), { made: old, status: 'FAILED' });                 // ошибка подтверждена
  s.bill(s.order(14, old), { made: old, status: 'EXPIRED' });                // истёк
  s.paid(15, ago(5 * HOUR), ago(3 * HOUR));                                  // оплатил позднее того же счёта
  s.order(16, ago(10 * MIN));                                                // ещё может оплатить
  s.order(17, old, { payment_id: 'нет-ответа' });                            // счёт есть, ответа о нём нет
  s.bill(s.order(18, old), { made: old, progress: true });                   // платёж в обработке
  const bad = s.order(19, old); s.facts.refused(bad + '-x1');                // счёт не создался
  s.bill(s.order(20, old), { made: old, opened: null, status: 'FAILED' });   // платёжка закрыла счёт, который не открывали
  s.bill(s.order(21, old), { made: old, opened: null, status: 'PENDING' });
  s.facts.note({ id: 'reg-22', status: 'FAILED', payload: s.order(22, old), created_at: new Date(old).toISOString() }); // видна только строка реестра
  assert.deepEqual(cats(s), { 10: 'noopen', 11: 'noopen', 12: 'unknown', 13: 'failed', 14: 'expired', 15: 'later', 16: 'fresh', 17: 'unread', 18: 'unknown', 19: 'failed', 20: 'noopen', 21: 'noopen', 22: 'unread' });
  const by = Object.fromEntries(one(s).map(r => [r.client.id, r]));
  assert.match(by[10].hint, /данных нет/); assert.match(by[14].hint, /данных нет/);
  assert.match(by[13].hint, /Причину она не называет/); assert.match(by[19].hint, /Счёт не создался/);
  assert.match(by[18].hint, /не предлагайте платить снова/); assert.match(by[17].hint, /Открывал ли его покупатель, неизвестно/);
  assert.deepEqual(by[13].ways, ['почта', 'чат на сайте']);
  // Сумма — намерение купить: только те, кому ещё можно помочь.
  const o = await s.look();
  assert.deepEqual([o.unpaid.n, o.unpaid.people, o.unpaid.sum], [11, 11, 550000]);
  assert.deepEqual([o.path.unread, o.path.steps.map(x => x.orders)], [{ people: 2, orders: 2 }, [13, 5, 1, 0]]);
});

test('Три попытки — одна покупка; две оплаты одного пакета остаются двумя покупками', async t => {
  const s = shop(t), base = ago(6 * HOUR);
  for (const id of [10, 11, 12, 13]) s.user(id);
  for (const m of [0, 4, 9]) s.bill(s.order(10, base + m * MIN), { made: base + m * MIN, status: 'EXPIRED' });
  // Оплатил, через час — ещё раз тот же пакет, оба раза успешно: две покупки, неоплат нет.
  for (const h of [0, 1]) s.bought(s.paid(11, base + h * HOUR, base + h * HOUR + MIN), base + h * HOUR + 2 * MIN);
  // Разные игры — разные покупки, даже подряд.
  s.order(12, base); s.order(12, base + MIN, { game_id: 'df', package_id: 'd1', title: 'Delta Force: 100' });
  // Та же игра через двое суток — новая покупка.
  s.order(13, ago(3 * DAY)); s.order(13, ago(HOUR * 2));
  const rows = one(s), of = id => rows.filter(r => r.client.id === id);
  assert.deepEqual([of(10).length, of(10)[0].tries.length, of(11).length, of(12).length, of(13).length], [1, 3, 0, 2, 2]);
  const o = await s.look();
  assert.deepEqual([o.unpaid.n, o.unpaid.people, o.unpaid.sum, o.people.buyers, o.money.cur.orders], [5, 3, 250000, 1, 2]);
});

test('Поздняя оплата убирает случай из возврата, неоднозначная связь остаётся на сверке', async t => {
  const s = shop(t), base = ago(8 * HOUR);
  for (const id of [10, 11, 12]) s.user(id);
  // Две попытки, оплачена третья — и позже другим заказом того же пакета.
  s.bill(s.order(10, base), { made: base, status: 'EXPIRED' }); s.bill(s.order(10, base + 5 * MIN), { made: base, status: 'FAILED' });
  assert.equal(cats(s)[10], 'failed');
  const late = s.paid(10, base + HOUR, base + HOUR + MIN);
  assert.equal(cats(s)[10], 'later');
  assert.equal(one(s).find(r => r.client.id === 10).paid[0].order, late);
  assert.equal(s.queue().filter(c => c.kind === 'unpaid').length, 0);
  // Сначала оплатил, через минуту оформил такой же и не оплатил: вторая покупка или лишнее нажатие — неизвестно.
  s.bought(s.paid(11, base, base + MIN), base + 2 * MIN); s.order(11, base + 3 * MIN);
  // Не оплатил один пакет и купил другой в той же игре: передумал или купил отдельно, магазин не знает.
  s.order(12, base); s.bought(s.paid(12, base + 30 * MIN, base + 31 * MIN, { package_id: 'r500', title: 'Roblox: 500 Robux' }), base + 32 * MIN);
  const c = cats(s), by = Object.fromEntries(one(s).map(r => [r.client.id, r]));
  assert.deepEqual([c[11], c[12]], ['check', 'check']);
  assert.match(by[11].hint, /вторая покупка или лишнее нажатие/);
  assert.match(by[12].hint, /оплачен другой пакет, «Roblox: 500 Robux»/);
  const o = await s.look();
  assert.equal(o.unpaid.n, 0);
  assert.deepEqual(o.unpaid.cats.map(x => [x.cat, x.n]), [['later', 1], ['check', 2]]);
});

test('Доля крупнейшего случая и остаток без него', async t => {
  const s = shop(t), old = ago(4 * HOUR);
  for (const id of [10, 11, 12]) s.user(id);
  s.order(10, old, { amount: 7000, game_id: 'df', package_id: 'd', title: 'Delta Force: большой' }); s.order(11, old, { amount: 600 }); s.order(12, old, { amount: 400 });
  const { unpaid: u } = await s.look();
  assert.deepEqual([u.sum, u.top.sum, u.top.title, u.rest], [800000, 700000, 'Delta Force: большой', 100000]);
});

test('Очередь: сначала деньги без товара, потом ответы, оплаты, цены и неоплаты', async t => {
  const s = shop(t);
  for (let id = 10; id <= 19; id++) s.user(id);
  s.issues = [{ kind: 'loss', since: utc(ago(DAY)), info: { gameName: 'Roblox', title: '100 Robux', profitRub: -12.4 } }, { kind: 'supdown', supplier: 'bulkepin', since: utc(ago(3 * HOUR)), info: { name: 'Bulk Epin' } }];
  s.paid(10, ago(HOUR), ago(50 * MIN));                        // ждёт ручной выдачи дольше получаса
  s.paid(11, ago(10 * MIN), ago(8 * MIN));                     // только что оплатил — ещё не срочно
  const risk = s.paid(12, ago(5 * HOUR), ago(4 * HOUR)); s.bought(risk, ago(4 * HOUR), { done: false });  // закупка зависла
  s.say(13, 'customer', ago(3 * HOUR)); s.say(14, 'customer', ago(20 * MIN));
  for (const id of [15, 16, 17]) s.bill(s.order(id, ago(2 * HOUR), { amount: 100 * id }), { made: ago(2 * HOUR), status: 'FAILED' });
  const q = s.queue();
  assert.deepEqual(q.map(c => c.kind), ['deliver', 'deliver', 'support', 'supdown', 'payfail', 'loss', 'unpaid', 'unpaid', 'unpaid']);
  assert.deepEqual([q[0].order, q[0].risk, q[0].title], [risk, true, 'Оплачено, есть риск выдать дважды']);
  assert.match(q[0].next, /проверьте заказ в кабинете Bulk Epin/);
  assert.deepEqual(q.slice(-3).map(c => c.sum), [170000, 160000, 150000]);
  for (const c of q) assert.ok(c.title && c.seen && c.next && c.urgent && c.sure.length === 2 && c.go.label, c.key);
  // В обзоре — три первых и число остальных; от периода отчёта очередь не зависит.
  const now = await s.look(), past = await s.look(period('01.11', '02.11'));
  assert.deepEqual([now.queue.items.length, now.queue.total, now.queue.sum], [3, 9, 100000]);
  assert.deepEqual(past.queue.items.map(c => c.key), now.queue.items.map(c => c.key));
  assert.equal(past.money.cur.orders, 0);
});

test('Две оплаты одного товара подряд: сначала спросить, потом выдавать вторую', async t => {
  const s = shop(t);
  s.user(10);
  const a = s.paid(10, ago(20 * MIN), ago(19 * MIN)); s.bought(a, ago(19 * MIN));
  const b = s.paid(10, ago(12 * MIN), ago(10 * MIN));
  const [c] = s.queue();
  assert.deepEqual([c.kind, c.order, c.sure[1]], ['double', b, 'warn']);
  // Решение записали — остаётся обычная выдача.
  const { id } = await s.crm.tasks.take(c.key, {}, admin);
  await assert.rejects(s.crm.tasks.act(id, { do: 'finish', result: 'done' }, admin), code('NOT_DONE'));
  await s.crm.tasks.act(id, { do: 'finish', result: 'done', text: 'Нужны обе' }, admin);
  assert.deepEqual(s.queue().map(x => x.kind), []);                       // десять минут — ещё не просрочка
  assert.equal(s.db.prepare('SELECT status FROM orders WHERE id=?').get(b).status, 'paid');
});

test('Деньги пришли по отменённому заказу или второй раз — спорная оплата, а не выручка', async t => {
  const s = shop(t);
  s.user(10); s.user(11);
  const gone = s.order(10, ago(3 * HOUR)); s.status(gone, 'canceled', ago(2 * HOUR));
  s.bill(gone, { made: ago(3 * HOUR), status: 'PAID', paid: ago(HOUR) });
  const ok = s.paid(11, ago(3 * HOUR), ago(3 * HOUR)); s.bought(ok, ago(3 * HOUR));
  s.bill(ok, { id: 'inv-second', made: ago(2 * HOUR), status: 'PAID', paid: ago(2 * HOUR) });
  const o = await s.look(), q = s.queue();
  assert.deepEqual(q.map(c => [c.kind, c.order]).sort(), [['dispute', gone], ['dispute', ok]].sort());
  assert.deepEqual([o.money.cur.orders, o.money.cur.paid], [1, 50000]);
  const { id } = await s.crm.tasks.take(q[0].key, {}, admin);
  await assert.rejects(s.crm.tasks.act(id, { do: 'finish', result: 'done' }, admin), /что сделали с деньгами/);
});

test('Поддержка: «спасибо» ответа не ждёт, вопрос ждёт; закрытые и переписка админов не считаются', async t => {
  // Одно незнакомое слово — уже вопрос: лишний взгляд дешевле пропущенной жалобы.
  for (const text of ['Спасибо!', 'Всё пришло, спасибо большое 🙏', 'ок', '👍', 'ладно', 'Код получил, спасибо', 'Спасибо, ребята, всё быстро ❤️']) assert.equal(thanks({ type: 'text', text }), true, text);
  for (const text of ['Спасибо, а когда придёт код?', 'Не пришло, спасибо', 'Да, но код не работает', 'Здравствуйте', 'Пришёл другой код', 'Получил код, он уже использован', 'Код пришел пустой', 'Пришло 100 вместо 500', 'спасибо((', 'да', '😡', '']) assert.equal(thanks({ type: 'text', text }), false, text);
  assert.equal(thanks({ type: 'photo', text: 'спасибо' }), false);
  const s = shop(t);
  for (const id of [10, 11, 12, 13]) s.user(id);
  s.say(10, 'customer', ago(3 * HOUR)); s.say(10, 'operator', ago(3 * HOUR - 4 * MIN)); s.say(10, 'customer', ago(2 * HOUR), 'Спасибо!');
  s.say(11, 'customer', ago(30 * HOUR), 'Где мой код?');
  s.say(12, 'customer', ago(5 * HOUR)); s.run('UPDATE support_threads SET closed=1 WHERE chat_id=?', 'web:u:12');
  s.say(13, 'customer', ago(10 * MIN));
  s.say(1, 'customer', ago(9 * DAY));
  const o = await s.look();
  assert.deepEqual([o.answers.n, o.answers.median, o.answers.waiting, o.answers.late, o.answers.soft], [1, 4 * MIN, 2, 1, 1]);
  assert.ok(Math.abs(o.answers.oldest.ms - 30 * HOUR) < MIN);
  assert.deepEqual(s.queue().map(c => [c.kind, c.uid]), [['support', 11]]);
});

test('Выдача: время от оплаты до выдачи и очередь оплаченных без результата', async t => {
  const s = shop(t);
  s.user(10); s.user(11);
  s.bought(s.paid(10, ago(5 * HOUR), ago(5 * HOUR)), ago(5 * HOUR), { took: 20e3 });
  s.bought(s.paid(10, ago(4 * HOUR), ago(4 * HOUR)), ago(4 * HOUR), { took: 100 * MIN });
  s.paid(11, ago(3 * HOUR), ago(2 * HOUR), { amount: 900 });
  const { delivery: d } = await s.look();
  assert.deepEqual([d.n, d.over, d.waiting, d.waitingSum], [2, 1, 1, 90000]);
  assert.equal(d.median, (20e3 + 100 * MIN) / 2);
  assert.equal(d.slow.ms, 100 * MIN);
});

test('Просмотр ничего не создаёт; на случай — одна задача, даже если нажали двое', async t => {
  const s = shop(t);
  s.user(10);
  const id = s.order(10, ago(2 * HOUR), { amount: 640 }); s.bill(id, { made: ago(2 * HOUR), status: 'FAILED' });
  const count = () => s.db.prepare('SELECT (SELECT COUNT(*) FROM crm_tasks) a, (SELECT COUNT(*) FROM crm_task_log) b, (SELECT COUNT(*) FROM crm_clients) c').get();
  await s.look(); s.queue(); one(s); (await s.crm.clients({})); (await s.crm.card(10)); s.crm.tasks.list(1); await s.crm.ledger({ period: last(7) });
  assert.deepEqual({ ...count() }, { a: 0, b: 0, c: 0 });
  const key = s.queue()[0].key;
  const got = await Promise.all([admin, other, admin].map(who => s.crm.tasks.take(key, {}, who)));
  assert.equal(new Set(got.map(x => x.id)).size, 1);
  assert.deepEqual(got.map(x => !!x.repeated).sort(), [false, true, true]);
  // Сервер заполнил задачу сам.
  const { task, live } = s.crm.tasks.card(got[0].id, 1);
  assert.deepEqual([task.clientId, task.order, task.sum, task.kind, task.level], [10, id, 64000, 'unpaid', 5]);
  assert.ok(task.note && task.next && task.dueOn && task.owner && task.go.view === 'unpaid' && task.facts.length >= 4);
  assert.equal(live.cat, 'failed');
  // Другая попытка той же покупки — та же задача.
  s.bill(s.order(10, ago(HOUR), { amount: 640 }), { made: ago(HOUR), status: 'EXPIRED' });
  assert.equal((await s.crm.tasks.take(s.queue()[0].key, {}, other)).id, got[0].id);
  assert.equal(s.queue()[0].task.id, got[0].id);
});

test('Чужую задачу не перехватить случайно, а чужую правку не затереть', async t => {
  const s = shop(t);
  const { id } = s.crm.tasks.add({ title: 'Проверить цены', owner: 1, req: 'press-001' }, admin);
  const T = (body, who = admin) => s.crm.tasks.act(id, body, who), card = () => s.crm.tasks.card(id, 1).task;
  await T({ do: 'take' });
  await assert.rejects(T({ do: 'take' }, other), code('TASK_TAKEN'));
  const { rev } = card();
  await T({ do: 'later', dueOn: '2099-01-10', rev }, other);
  await assert.rejects(T({ do: 'later', dueOn: '2099-01-12', rev }), code('TASK_CHANGED'));
  assert.equal(card().dueOn, '2099-01-10');
  await T({ do: 'take', force: true }, other);
  assert.equal(card().owner, 3);
  await assert.rejects(T({ do: 'later', dueOn: '2020-01-10' }), /уже прошла/);
  await assert.rejects(T({ do: 'assign', owner: 10 }), /только админ/);
  await assert.rejects(T({ do: 'что-то' }), /Неизвестное действие/);
  assert.deepEqual(s.crm.tasks.card(id, 1).log.map(x => x.what), ['steal', 'later', 'take', 'new']);
});

test('Очереди задач: мои, без ответственного, сегодня, просрочено, ждём клиента, завершено', async t => {
  const s = shop(t), day = n => new Date(Date.now() + 3 * HOUR + n * DAY).toISOString().slice(0, 10);
  s.user(10);
  const add = (title, x) => s.crm.tasks.add({ title, ...x }, admin).id, act = (id, body, who = admin) => s.crm.tasks.act(id, body, who);
  add('Сегодня', { owner: 1, dueOn: day(0) }); add('Ничья', {});
  assert.throws(() => add('Вчера', { dueOn: day(-1) }), /уже прошла/);
  s.run('UPDATE crm_tasks SET due_on=? WHERE id=?', day(-2), add('Просрочена', { owner: 3, dueOn: day(0) }));
  const wait = add('Ждём', { clientId: 10, owner: 1, dueOn: day(3) }); await act(wait, { do: 'wait', text: 'Ответит завтра' });
  const done = add('Сделана', { owner: 1 }); await act(done, { do: 'finish', result: 'done', text: 'Готово' });
  const { rows, counts } = s.crm.tasks.list(1), of = k => rows.filter(r => r.queues.includes(k)).map(r => r.title);
  assert.deepEqual(counts, { mine: 2, free: 1, today: 1, late: 1, wait: 1, done: 1 });
  assert.deepEqual([of('mine').sort(), of('free'), of('today'), of('late'), of('wait'), of('done')], [['Ждём', 'Сегодня'], ['Ничья'], ['Сегодня'], ['Просрочена'], ['Ждём'], ['Сделана']]);
  assert.equal(s.crm.tasks.list(3).counts.mine, 1);
  // Закрытую можно вернуть, история сохраняется.
  await act(done, { do: 'reopen' });
  assert.deepEqual(s.crm.tasks.card(done, 1).log.map(x => x.what), ['reopen', 'finish', 'new']);
});

test('От неоплаты до результата: оплата закрывает задачу, выдача остаётся отдельной проблемой', async t => {
  const s = shop(t);
  s.user(10, { tg: '555' }); s.user(11);
  const make = (uid, m) => { const id = s.order(uid, ago(m * MIN), { amount: 500 }); s.bill(id, { made: ago(m * MIN), status: 'EXPIRED' }); return id; };
  make(10, 300); make(10, 290); const third = make(10, 280), lone = make(11, 270);
  const [mine, his] = [10, 11].map(uid => s.queue().find(c => c.uid === uid));
  const a = await s.crm.tasks.take(mine.key, {}, admin), b = await s.crm.tasks.take(his.key, {}, admin);
  // «Оплатил» вручную не записать: это скажет только сама оплата.
  await assert.rejects(s.crm.tasks.act(a.id, { do: 'finish', result: 'after' }, admin), code('NOT_PAID'));
  await assert.rejects(s.crm.tasks.act(a.id, { do: 'finish', result: 'done' }, admin), /не получилось, дубликат/);
  await s.crm.tasks.act(a.id, { do: 'contact', text: 'Написали в Telegram' }, admin);
  s.contactedAt(a.id, ago(2 * HOUR));
  assert.equal((await s.crm.card(10)).client.stage, 'wait');
  // Оба оплатили: с первым связывались, второй пришёл сам.
  const pay = (id, m) => { s.bill(id, { made: ago(280 * MIN), status: 'PAID', paid: ago(m * MIN) }); s.status(id, 'paid', ago(m * MIN), { payment_id: 'inv-' + id }); };
  pay(third, 40); pay(lone, 35);
  assert.equal(s.crm.tasks.card(a.id, 1).task.ended.result, 'after');     // видно ещё до проверки по таймеру
  await assert.rejects(s.crm.tasks.take(mine.key, {}, other), code('CASE_GONE'));
  assert.equal(s.crm.tasks.settle(), 2);
  const [x, y] = [a, b].map(k => s.crm.tasks.card(k.id, 1));
  assert.deepEqual([x.task.result, x.task.paidOrder, y.task.result, y.task.doneBy], ['after', third, 'self', 'магазин']);
  // Товар не выдан: это отдельный случай, и он в очереди первым.
  assert.deepEqual(s.queue().map(c => [c.kind, c.order]).sort(), [['deliver', third], ['deliver', lone]].sort());
  const c = await s.crm.tasks.take('deliver:' + third, {}, admin);
  await assert.rejects(s.crm.tasks.act(c.id, { do: 'finish', result: 'done' }, admin), code('NOT_DONE'));
  s.bought(third, ago(30 * MIN), { cost: 350 });
  assert.equal(s.crm.tasks.settle(), 1);
  assert.equal(s.crm.tasks.card(c.id, 1).task.result, 'done');
  // Итог работы: одна оплата после контакта, она принесла 500 − 20 − 350.
  const { work } = await s.look();
  assert.deepEqual([work.done, work.after, work.self.n, work.open, work.late], [3, { n: 1, orders: 1, paid: 50000, result: 13000, unknown: 0 }, 1, 0, 0]);
  assert.equal(s.db.prepare(`SELECT COUNT(*) n FROM orders WHERE status IN ('paid','done') AND user_id=10`).get().n, 1);
  assert.equal(s.sent.length, 0);
});

test('Действие с устаревшей задачей: оплата пришла раньше — задача закрывается по факту', async t => {
  const s = shop(t);
  s.user(10);
  const id = s.order(10, ago(2 * HOUR)); s.bill(id, { made: ago(2 * HOUR), status: 'EXPIRED' });
  const k = await s.crm.tasks.take(s.queue()[0].key, {}, admin);
  s.bill(id, { made: ago(2 * HOUR), status: 'PAID', paid: ago(MIN) }); s.status(id, 'paid', ago(MIN), { payment_id: 'inv-' + id });
  const r = await s.crm.tasks.act(k.id, { do: 'contact', text: 'Предложили оплатить' }, admin);
  assert.deepEqual([r.done, /Оплачен заказ/.test(r.ended)], [true, true]);
  const { task, log } = s.crm.tasks.card(k.id, 1);
  assert.deepEqual([task.result, log.some(x => x.what === 'contact')], ['self', false]);
  assert.equal((await s.crm.card(10)).client.stage, '');                          // контакта не было — этап не тронут
  await assert.rejects(s.crm.tasks.act(k.id, { do: 'later', dueOn: '2099-01-01' }, admin), code('TASK_DONE'));
});

test('Разобранная неоплата уходит из очереди и возвращается только с новой попыткой', async t => {
  const s = shop(t);
  s.user(10);
  s.bill(s.order(10, ago(5 * HOUR)), { made: ago(5 * HOUR), status: 'EXPIRED' });
  const k = await s.crm.tasks.take(s.queue()[0].key, {}, admin);
  await s.crm.tasks.act(k.id, { do: 'finish', result: 'failed', text: 'Передумал' }, admin);
  assert.equal(s.queue().length, 0);
  assert.equal(one(s)[0].result.name, 'Не получилось');                   // в списке неоплат итог виден
  s.run('UPDATE crm_tasks SET done_at=?', utc(ago(3 * HOUR)));
  s.bill(s.order(10, ago(2 * HOUR)), { made: ago(2 * HOUR), status: 'FAILED' });
  assert.deepEqual(s.queue().map(c => c.kind), ['unpaid']);
});

test('Отложенный случай и ожидание клиента не занимают место срочных, пока не настал их день', async t => {
  const s = shop(t), day = n => new Date(Date.now() + 3 * HOUR + n * DAY).toISOString().slice(0, 10);
  for (const uid of [10, 11, 12]) { s.user(uid); s.bill(s.order(uid, ago(uid * HOUR)), { made: ago(uid * HOUR), status: 'FAILED' }); }
  const key = uid => s.queue().find(c => c.uid === uid).key, seen = () => s.queue().filter(c => c.kind === 'unpaid').map(c => [c.uid, c.calm]);
  const a = await s.crm.tasks.take(key(10), {}, admin), b = await s.crm.tasks.take(key(11), {}, admin);
  await s.crm.tasks.act(a.id, { do: 'contact', text: 'Написали', dueOn: day(2) }, admin);
  await s.crm.tasks.act(b.id, { do: 'later', dueOn: day(2) }, admin);
  assert.deepEqual(seen(), [[12, false], [10, true], [11, true]]);
  s.run('UPDATE crm_tasks SET due_on=?', day(0));
  assert.deepEqual(seen().map(x => x[1]), [false, false, false]);
  // Написали без задачи: напоминать о неоплате незачем, для этого есть день связи.
  s.crm.addNote(12, { kind: 'contact', text: 'Созвонились' }, admin);
  assert.deepEqual(seen().map(x => x[0]).sort(), [10, 11]);
});

test('Первую попытку отменили — задача у покупки остаётся одна', async t => {
  const s = shop(t);
  s.user(10);
  const [a, b] = [5, 4].map(h => { const id = s.order(10, ago(h * HOUR)); s.bill(id, { made: ago(h * HOUR), status: 'FAILED' }); return id; });
  const k = await s.crm.tasks.take('unpaid:' + a, {}, admin);
  s.status(a, 'canceled'); s.event(a, Date.now(), 'manual_status', { status: 'canceled' });
  assert.deepEqual([one(s)[0].key, one(s)[0].task.id], ['unpaid:' + b, k.id]); // ключ случая другой, задача та же
  const again = await s.crm.tasks.take('unpaid:' + b, {}, other);
  assert.deepEqual([again.id, again.repeated], [k.id, true]);
  await s.crm.tasks.act(k.id, { do: 'finish', result: 'failed', text: 'Передумал' }, admin);
  assert.deepEqual([s.queue().length, one(s)[0].result.id], [0, k.id]);
});

test('Проблема, которая ещё жива, из очереди не пропадает, даже если задачу закрыли', async t => {
  const s = shop(t);
  s.user(10);
  s.say(10, 'customer', ago(5 * HOUR));
  const k = await s.crm.tasks.take(s.queue()[0].key, {}, admin);
  await s.crm.tasks.act(k.id, { do: 'finish', result: 'unknown', text: '' }, admin);
  assert.deepEqual(s.queue().map(c => c.kind), ['support']);
  s.say(10, 'operator', ago(MIN));
  assert.equal(s.queue().length, 0);
});

test('Клиент: стоимость, проблема, следующее действие и задачи — в одной карточке', async t => {
  const s = shop(t);
  s.user(10, { src: 'ad' });
  s.bought(s.paid(10, ago(4 * DAY), ago(4 * DAY), { amount: 1000 }), ago(4 * DAY), { cost: 700 });
  s.bought(s.paid(10, ago(3 * DAY), ago(3 * DAY), { amount: 200, game_id: 'mc', title: 'Minecraft: 330' }), ago(3 * DAY), { cost: 150 });
  const wait = s.paid(10, ago(2 * HOUR), ago(2 * HOUR), { amount: 300 });
  const { client, next, tasks } = (await s.crm.card(10));
  assert.deepEqual([client.kind, client.buys, client.spent, client.money.paid, client.money.result, client.money.unknown], ['regular', 3, 150000, 150000, 26000 + 4200, 1]);
  assert.deepEqual(client.games.map(g => [g.name, g.orders]), [['Roblox', 2], ['Minecraft', 1]]);
  assert.deepEqual([next.kind, next.order, client.problem, tasks.length], ['deliver', wait, 'Выдать оплаченный заказ', 0]);
  assert.deepEqual([(await s.ids('problem')), (await s.ids('regular'))], [[10], [10]]);
});

test('Недели: повторные покупки считаем только у тех, у кого прошёл срок', async t => {
  const s = shop(t);
  for (const id of [10, 11, 12]) s.user(id, { at: ago(60 * DAY) });
  const buy = (uid, d) => s.bought(s.paid(uid, ago(d * DAY), ago(d * DAY)), ago(d * DAY));
  buy(10, 40); buy(10, 36); buy(11, 40); buy(12, 3); buy(12, 1);
  const { weeks } = await s.look(), all = k => weeks.reduce((a, w) => ({ of: a.of + w[k].of, n: a.n + w[k].n, wait: a.wait + w[k].wait }), { of: 0, n: 0, wait: 0 });
  assert.deepEqual([all('d7'), all('d30')], [{ of: 2, n: 1, wait: 1 }, { of: 2, n: 1, wait: 1 }]);
  assert.ok(at('01.12') > 0);
});

test('За каждой цифрой обзора — ровно те строки, из которых она сложилась', async t => {
  const s = shop(t), P = last(7), h = n => ago(n * HOUR);
  s.user(10, { at: ago(40 * DAY) }); s.user(11, { at: h(30), src: 'ad' }); s.user(12, { at: h(20) }); s.user(13, { at: h(19) }); s.user(14, { at: h(18) }); s.user(15, { at: h(17) });
  const buy = (uid, ago1, x) => { const id = s.paid(uid, h(ago1), h(ago1), x); s.bought(id, h(ago1) + 10 * MIN); return id; };
  buy(10, 900); buy(10, 28); buy(10, 26, { game_id: 'mc', title: 'Minecraft: код' }); const first = buy(11, 25);
  const noopen = s.order(12, h(20), { payment_id: 'inv-x' }); s.bill(noopen, { made: h(20), opened: null });
  const failed = s.order(13, h(19)); s.bill(failed, { status: 'FAILED', made: h(19) });
  s.paid(14, h(18), h(18));                                                                                  // оплачен, ещё не выдан
  s.order(15, h(17)); s.crm.update(15, { stage: 'skip' }, admin);                                            // «Не клиент» не считается нигде
  s.say(11, 'customer', h(10)); s.say(11, 'operator', h(8)); s.say(13, 'customer', h(6)); s.say(13, 'operator', h(5));
  const o = await s.look(P), rows = async (of, x = {}) => (await s.crm.rows(of, { period: P, ...x })).rows, way = await rows('way'), who = await rows('buyers');
  const on = (list, k) => list.filter(r => r.on.includes(k)), uids = list => new Set(list.map(r => r.uid)).size;
  for (const x of o.path.steps) assert.deepEqual([uids(on(way, x.key)), on(way, x.key).length], [x.people, x.orders], x.key);
  assert.deepEqual(o.path.steps.map(x => x.orders), [6, 5, 4, 3]);
  assert.deepEqual([way.find(r => r.order === noopen).cat, way.find(r => r.order === failed).cat, way.find(r => r.order === first).state], ['noopen', 'failed', 'Выдан']);
  assert.deepEqual([who.length, on(who, 'fresh').length, on(who, 'back').length, on(who, 'second').length], [o.people.buyers, o.people.fresh, o.people.back, o.people.second]);
  assert.deepEqual([o.people.buyers, o.people.fresh, o.people.back, o.people.second], [3, 2, 1, 1]);
  assert.equal(who.reduce((n, r) => n + r.sum, 0), o.money.cur.paid);
  assert.deepEqual([(await rows('regs')).length, o.people.regs], [4, 4]);
  assert.deepEqual((await rows('answers')).map(r => [r.uid, Math.round(r.ms / HOUR)]), [[11, 2], [13, 1]]);
  assert.deepEqual([o.answers.n, o.answers.longest], [2, (await rows('answers'))[0].ms]);
  assert.deepEqual([(await rows('delivery')).length, o.delivery.n], [3, 3]);
  // У источника и у игры — те же заказы, что в их строках.
  for (const x of o.sources) assert.equal(way.filter(r => r.source === x.group).length, x.made, x.group);
  for (const x of o.games) assert.equal(way.filter(r => r.games.includes(x.id)).length, x.made, x.name);
  await assert.rejects(rows('constructor'), { status: 404 });
});

test('Срок счёта вышел, и магазин сам отменил заказ — покупка сорвалась; заказ отменил админ — нет', async t => {
  const s = shop(t), old = ago(5 * HOUR);
  for (const uid of [10, 11]) {
    s.user(uid);
    const id = s.order(uid, old);
    s.bill(id, { made: old, status: 'EXPIRED' }); s.status(id, 'canceled', ago(4 * HOUR));
    if (uid === 11) s.event(id, ago(4 * HOUR), 'manual_status', { status: 'canceled' });
  }
  assert.deepEqual([cats(s), s.queue().map(c => c.uid)], [{ 10: 'expired' }, [10]]);
  const o = await s.look();
  assert.deepEqual([o.unpaid.n, o.path.drops.orders.map(x => x.cat).sort()], [1, ['canceled', 'expired']]);
});

test('С клиентом уже говорили или закончили, а он снова не оплатил — новая попытка встаёт в очередь', async t => {
  const s = shop(t);
  for (const uid of [10, 11]) { s.user(uid); s.order(uid, ago(30 * HOUR)); }
  s.crm.addNote(10, { kind: 'contact', text: 'Созвонились' }, admin); s.crm.update(11, { stage: 'closed' }, admin);
  assert.equal(s.queue().length, 0);
  s.run('UPDATE crm_clients SET updated_at=?', utc(ago(20 * HOUR)));
  const next = [10, 11].map(uid => s.order(uid, ago(2 * HOUR), { game_id: 'mc', title: 'Minecraft: код' }));
  assert.deepEqual(s.queue().map(c => c.order).sort(), next);
  s.crm.update(10, { stage: 'quiet' }, admin);
  assert.deepEqual(s.queue().map(c => c.uid), [11]); // «Не беспокоить» так и остаётся
});

test('Вместо неоплаченного пакета купили другой: связь подтверждает человек, а время и сумму даёт сама оплата', async t => {
  const s = shop(t), T = body => s.crm.tasks.act(id, body, admin);
  s.user(10);
  s.bill(s.order(10, ago(6 * HOUR), { amount: 900 }), { made: ago(6 * HOUR), status: 'FAILED' });
  const { id } = await s.crm.tasks.take(s.queue()[0].key, {}, admin);
  await assert.rejects(T({ do: 'finish', result: 'other' }), code('NOT_PAID'));
  await T({ do: 'contact', text: 'Предложили пакет поменьше' }); s.contactedAt(id, ago(5 * HOUR));
  const buy = s.paid(10, ago(4 * HOUR), ago(4 * HOUR), { amount: 300, package_id: 'r50', title: 'Roblox: 50 Robux' }); s.bought(buy, ago(4 * HOUR), { cost: 200 });
  assert.equal(s.crm.tasks.settle(), 0); // сама задача не закрылась: та ли это покупка, магазин не знает
  const { live } = s.crm.tasks.card(id, 1);
  assert.deepEqual([live.cat, live.other.order], ['check', buy]);
  const [line] = s.crm.unpaid({ period: last(7) }).rows;
  assert.deepEqual([line.cat, line.other.order, line.other.sum, line.paid], ['check', buy, 30000, []]);
  await T({ do: 'finish', result: 'other' });
  const { task } = s.crm.tasks.card(id, 1), { work } = await s.look();
  assert.deepEqual([task.result, task.paidOrder, /^Другой пакет/.test(task.resultText)], ['after', buy, true]);
  assert.deepEqual([work.after.n, work.after.paid, work.after.result], [1, 30000, 30000 - 1200 - 20000]);
});

test('Сообщение не дошло: вопрос остаётся без ответа, контакта не было, задача снова в работе', async t => {
  const s = shop(t), lose = () => s.run(`UPDATE support_messages SET delivery='failed' WHERE id=(SELECT MAX(id) FROM support_messages)`);
  s.user(10, { tg: '777' }); s.user(11); s.user(12, { tg: '778' });
  s.say(11, 'customer', ago(3 * HOUR)); s.say(11, 'operator', ago(2 * HOUR), 'Ответ', 'failed');
  assert.deepEqual(s.queue().map(c => [c.kind, c.uid, /Наш ответ не дошёл/.test(c.seen)]), [['support', 11, true]]);
  const o = await s.look();
  assert.deepEqual([o.answers.n, o.answers.waiting, o.answers.late], [0, 1, 1]);
  // Написали о неоплате, а Telegram сообщение не принял.
  const id = s.order(10, ago(5 * HOUR)); s.bill(id, { made: ago(5 * HOUR), status: 'FAILED' });
  const k = await s.crm.tasks.take('unpaid:' + id, {}, admin), card = () => s.crm.tasks.card(k.id, 1);
  await s.crm.message(10, { channel: 'telegram', text: 'Что помешало?' }, admin);
  assert.equal(card().task.state, 'wait');
  lose();
  assert.equal(s.crm.tasks.settle(), 0);
  assert.deepEqual([card().task.state, card().log[0].what], ['work', 'lost']);
  assert.deepEqual(s.queue().filter(c => c.uid === 10).map(c => [c.kind, /Наше сообщение не дошло/.test(c.seen)]), [['unpaid', true]]); // один случай, а не два
  s.contactedAt(k.id, ago(4 * HOUR));
  s.bill(id, { made: ago(5 * HOUR), status: 'PAID', paid: ago(HOUR) }); s.status(id, 'paid', ago(HOUR), { payment_id: 'inv-' + id });
  s.crm.tasks.settle();
  assert.equal(card().task.result, 'self');
  // Писали просто так: отдельный случай, пока не связались иначе.
  await s.crm.message(12, { channel: 'telegram', text: 'Здравствуйте' }, admin); lose();
  assert.deepEqual(s.queue().filter(c => c.uid === 12).map(c => c.title), ['Сообщение клиенту не дошло']);
  s.crm.addNote(12, { kind: 'contact', text: 'Ответили на почту' }, admin);
  assert.equal(s.queue().filter(c => c.uid === 12).length, 0);
});

test('Приз и заказ за бонусы ждут выдачи наравне с остальными, а в деньги не входят', async t => {
  const s = shop(t);
  s.user(10);
  const gift = s.order(10, ago(3 * HOUR), { amount: 0, status: 'paid', pay_method: 'GIFT', payment_id: 'gift-1', title: 'Roblox: приз' }), [c] = s.queue();
  assert.deepEqual([c.kind, c.order, c.title, c.sum], ['deliver', gift, 'Выдать приз или заказ за бонусы', null]);
  const o = await s.look();
  assert.deepEqual([o.delivery.waiting, o.delivery.waitingSum, o.money.cur.orders, o.people.buyers, o.path.steps[0].orders], [1, 0, 0, 0, 0]);
  const { id } = await s.crm.tasks.take(c.key, {}, admin);
  s.bought(gift, ago(2 * HOUR));
  assert.deepEqual([s.crm.tasks.settle(), s.crm.tasks.card(id, 1).task.result, s.queue().length], [1, 'done', 0]);
});

test('Активация на сайте: код уже куплен, поэтому ждём покупателя или поставщика и второй раз не покупаем', async t => {
  const s = shop(t);
  s.user(10);
  const make = (h, state, since = h) => {
    const id = s.paid(10, ago(h * HOUR), ago(h * HOUR));
    s.run(`UPDATE orders SET sup_supplier='bulkepin', sup_status='completed', sup_cost_rub=200 WHERE id=?`, id);
    s.put('activations', { order_id: id, kind: 'plus', code: 'x', state, info: JSON.stringify({ since: ago(since * HOUR) }), created_at: utc(ago(h * HOUR)) });
    return id;
  };
  make(2, 'login'); make(4, 'queued', 1);                                    // покупатель ещё не вошёл, поставщик ещё работает — ждём
  const want = [[make(30, 'login'), 'Покупатель не забрал товар'], [make(8, 'queued', 5), 'Активация затянулась'], [make(6, 'review', 1), 'Активация затянулась'], [make(10, 'failed'), 'Выдать оплаченный заказ'], [make(12, 'done'), 'Отметить заказ выполненным']];
  const q = s.queue();
  assert.deepEqual(q.map(c => [c.order, c.title]).sort(), want.sort());
  assert.ok(q.every(c => !c.risk));
});

test('Вход в аккаунт игры: без почты и пароля покупателя закупка не начнётся, с ними это обычная закупка', async t => {
  const s = shop(t);
  s.user(10);
  const make = (h, state, sup, reason) => {
    const id = s.paid(10, ago(h * HOUR), ago(h * HOUR));
    if (sup) s.run(`UPDATE orders SET sup_supplier='bulkepin', sup_status=? WHERE id=?`, sup, id);
    if (reason) s.event(id, ago(h * HOUR), 'exhausted', { reason });
    s.put('activations', { order_id: id, kind: 'login', code: '', state, created_at: utc(ago(h * HOUR)) });
    return id;
  };
  make(2, 'wait');                                                           // покупатель ещё может дойти до формы сам
  const want = [[make(30, 'wait'), 'Покупатель не ввёл почту и пароль'], [make(1, 'wait', 'cancelled'), 'Пополнение не прошло, ждём данные покупателя'],
    [make(3, 'queued', 'error', 'funds'), 'Выдать оплаченный заказ'], [make(5, 'queued', 'processing'), 'Оплачено, есть риск выдать дважды']];
  const q = s.queue();
  assert.deepEqual(q.map(c => [c.order, c.title]).sort(), want.sort());
  assert.equal(q.some(c => /активац|код/i.test(c.title + c.seen)), false, 'кода у такого товара нет');
});

test('Вторая оплата оказалась лишней: случай просит вернуть деньги, пока их не вернут', async t => {
  const s = shop(t), T = (id, body) => s.crm.tasks.act(id, body, admin);
  s.user(10);
  s.bought(s.paid(10, ago(20 * MIN), ago(19 * MIN)), ago(19 * MIN));
  const b = s.paid(10, ago(12 * MIN), ago(10 * MIN)), { key } = s.queue()[0], a = await s.crm.tasks.take(key, {}, admin);
  await assert.rejects(T(a.id, { do: 'finish', result: 'dup' }), code('NOT_DONE'));
  await T(a.id, { do: 'finish', result: 'dup', text: 'Нажал дважды' });
  assert.equal(s.crm.tasks.card(a.id, 1).task.resultName, 'Вторая лишняя, вернём деньги');
  const say = () => s.queue().map(c => [c.key, c.title]), back = [[key, 'Вернуть деньги за лишнюю оплату']];
  assert.deepEqual(say(), back);
  const again = await s.crm.tasks.take(key, {}, admin);
  assert.equal(s.crm.tasks.card(again.id, 1).live.back, true);
  await T(again.id, { do: 'finish', result: 'failed' });
  assert.deepEqual(say(), back);                                             // решение покупателя прежнее, деньги ещё у нас
  s.status(b, 'refunded');
  assert.equal(s.queue().length, 0);
});

test('Деньги вернули в кабинете платёжки, а магазин не знает: заказ и пополнение просят поправить', async t => {
  const s = shop(t), top = (n, x) => s.facts.note({ id: 'top-' + n, payload: 'TU-0000000B-t' + n, amount: 104000, charged_amount: 104000, created_at: new Date(ago(6 * HOUR)).toISOString(), paid_at: new Date(ago(6 * HOUR)).toISOString(), ...x }, true);
  s.user(10); s.user(11);
  const id = s.paid(10, ago(5 * HOUR), ago(5 * HOUR)); s.bought(id, ago(5 * HOUR), { cost: 300 });
  s.put('topups', { id: 'TU-0000000B', user_id: 11, amount: 1000, pay_fee: 40, total: 1040, status: 'paid', payment_id: 'top-1', paid_at: utc(ago(6 * HOUR)) });
  top(1, { status: 'PAID' });
  assert.equal(s.queue().length, 0);
  s.bill(id, { made: ago(5 * HOUR), status: 'REFUNDED', paid: ago(5 * HOUR) }); top(1, { status: 'REFUNDED' });
  assert.deepEqual(s.queue().map(c => [c.uid, c.title, c.level]).sort(), [[10, 'Деньги вернули, а заказ этого не знает', 3], [11, 'Пополнение вернули, а баланс остался', 3]]);
  const m = await s.crm.ledger({ period: last(7) });
  assert.deepEqual([m.all.back, m.all.result, m.rows[0].undone, m.out.topups.n], [50000, -2000 - 30000, true, 0]);
  const k = await s.crm.tasks.take('dispute:inv-' + id, {}, admin);
  s.status(id, 'refunded');
  assert.equal(s.crm.tasks.settle(), 1);
  assert.equal(s.crm.tasks.card(k.id, 1).task.resultText, 'Деньги вернули покупателю');
  // Пополнение оплатили второй раз по старой ссылке: деньги пришли, баланс о них не знает.
  top(2, { status: 'PAID' });
  assert.deepEqual(s.queue().map(c => [c.key, c.level, c.title])[0], ['dispute:top-2', 1, 'Баланс оплачен, но не пополнен']);
});

test('Клиента по ошибке отметили «Не клиент»: спорных оплат не появляется, а после исправления случай возвращается', async t => {
  const s = shop(t);
  s.user(10); s.user(11);
  s.bought(s.paid(11, ago(5 * HOUR), ago(5 * HOUR)), ago(5 * HOUR)); s.crm.update(11, { stage: 'skip' }, admin);
  assert.equal(s.queue().length, 0);
  s.bill(s.order(10, ago(5 * HOUR)), { made: ago(5 * HOUR), status: 'FAILED' });
  const k = await s.crm.tasks.take(s.queue()[0].key, {}, admin);
  s.crm.update(10, { stage: 'skip' }, admin);
  assert.equal(s.crm.tasks.settle(), 1);
  const { task } = s.crm.tasks.card(k.id, 1);
  assert.deepEqual([task.result, task.resultText], ['gone', 'Клиент отмечен «Не клиент»']);
  s.crm.update(10, { stage: '' }, admin);
  assert.deepEqual([s.queue().map(c => [c.kind, !!c.task]), one(s)[0].result], [[['unpaid', false]], null]);
});

test('Две задачи закончились одной оплатой — деньги считаем один раз', async t => {
  const s = shop(t);
  s.user(10);
  const [a, b] = [60, 20].map(h => { const id = s.order(10, ago(h * HOUR)); s.bill(id, { made: ago(h * HOUR), status: 'EXPIRED' }); return id; });
  const x = await s.crm.tasks.take('unpaid:' + a, {}, admin), y = await s.crm.tasks.take('unpaid:' + b, {}, admin);
  assert.notEqual(x.id, y.id);
  await s.crm.tasks.act(x.id, { do: 'contact', text: 'Созвонились' }, admin); s.contactedAt(x.id, ago(15 * HOUR));
  s.bought(s.paid(10, ago(10 * HOUR), ago(10 * HOUR)), ago(10 * HOUR), { cost: 400 });
  assert.equal(s.crm.tasks.settle(), 2);
  const { work } = await s.look();
  assert.deepEqual([work.done, work.after, work.self.n, work.self.paid], [2, { n: 1, orders: 1, paid: 50000, result: 8000, unknown: 0 }, 0, 0]);
});

test('День связи: связались — больше не напоминаем, назначенный вперёд день остаётся', async t => {
  const s = shop(t), day = n => new Date(Date.now() + 3 * HOUR + n * DAY).toISOString().slice(0, 10), next = async () => (await s.crm.card(10)).client.nextOn;
  s.user(10); s.crm.update(10, { nextOn: day(0) }, admin);
  assert.deepEqual(s.queue().map(c => c.kind), ['contact']);
  const k = await s.crm.tasks.take(s.queue()[0].key, {}, admin);
  s.crm.addNote(10, { kind: 'contact', text: 'Созвонились' }, admin);
  assert.deepEqual([s.queue().length, await next(), s.crm.due().contacts, s.crm.tasks.settle(), s.crm.tasks.card(k.id, 1).task.result], [0, null, 0, 1, 'done']);
  s.crm.update(10, { nextOn: day(3) }, admin); s.crm.addNote(10, { kind: 'contact', text: 'Ещё раз' }, admin);
  assert.equal(await next(), day(3));
  assert.throws(() => s.crm.update(10, { nextOn: day(-1) }, admin), /уже прошла/);
  // Прошедший день не мешает менять остальное.
  s.run('UPDATE crm_clients SET next_on=?', day(-1));
  s.crm.update(10, { owner: 3, nextOn: day(-1) }, admin);
  assert.equal(await next(), day(-1));
});

test('Историю работы не стереть: удаляется только задача, с которой ещё ничего не делали', async t => {
  const s = shop(t), add = () => s.crm.tasks.add({ title: 'Проверить' }, admin).id, T = (id, body, who = admin) => s.crm.tasks.act(id, body, who), card = id => s.crm.tasks.card(id, 1).task;
  const a = add(); await T(a, { do: 'take' });
  assert.equal(card(a).canDrop, false);
  await assert.rejects(T(a, { do: 'delete' }), /уже работали/);
  const b = add(), { rev, canDrop } = card(b); await T(b, { do: 'assign', owner: 3 }, other);
  await assert.rejects(T(b, { do: 'delete', rev }), code('TASK_CHANGED'));    // пока смотрели, её передали другому
  assert.deepEqual([canDrop, card(b).canDrop, (await T(b, { do: 'delete', rev: card(b).rev })).deleted], [true, true, true]);
});

test('Отказы платёжки: проверочные клиенты в счёт не идут', async t => {
  const s = shop(t);
  for (const uid of [10, 11, 12]) { s.user(uid); s.bill(s.order(uid, ago(2 * HOUR)), { made: ago(2 * HOUR), status: 'FAILED' }); }
  const fails = () => s.queue().filter(c => c.kind === 'payfail').length;
  assert.equal(fails(), 1);
  s.crm.update(12, { stage: 'skip' }, admin);
  assert.equal(fails(), 0);
});

test('Случая уже нет — отвечаем сразу, даже если Метрика молчит', async t => {
  const s = shop(t, { visits: { on: true, read: () => new Promise(() => {}), peek: () => ({ data: null, error: null, stale: true, at: 0 }) } }), from = Date.now();
  await assert.rejects(s.crm.tasks.take('deliver:VG-00000000', {}, admin, { ...last(7), month: last(30), week: last(7) }), code('CASE_GONE'));
  assert.ok(Date.now() - from < 2000);
});
