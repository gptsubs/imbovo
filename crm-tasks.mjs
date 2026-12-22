// Задачи CRM: от случая до результата. Сервер сам заполняет задачу по живому случаю и держит на случай одну открытую задачу.
// Просмотр ничего не меняет. Перед действием задача сверяется с заказом: оплаченному не предложим платить снова,
// а невыданный останется отдельным случаем, пока его не выдадут.
import { CATS, catHint, delivery, waitingNow } from './crm-cases.mjs';
import { iso, kop, lasted, ms, mskDay, mskTime, sum } from './crm-text.mjs';

const DAY = 864e5;
export const RESULTS = {
  self: 'Оплатил сам', after: 'Оплатил после контакта', failed: 'Не получилось', dup: 'Дубликат', unknown: 'Причина неизвестна', done: 'Сделано', gone: 'Причина исчезла',
};
const BUYING = new Set(['self', 'after']);
// Вторая оплата того же товара: итог задачи — ответ покупателя, и от него зависит, выдавать заказ или возвращать деньги.
const DOUBLE = { done: 'Нужны обе покупки', dup: 'Вторая лишняя, вернём деньги', failed: 'Покупатель не ответил' };
const resultOf = t => t.kind === 'double' && t.done_by != null && DOUBLE[t.result] || RESULTS[t.result] || null;
// Случаи, которые живут, пока жива причина: итог в задаче их из очереди не убирает.
const LIVING = new Set(['deliver', 'double', 'support', 'supdown', 'loss']);
const OUT = { skip: 'Клиент отмечен «Не клиент»', ban: 'Клиент заблокирован', bot: 'Заказы похожи на перебор' };

export function createTasks({ db, inTx, httpError, now, text, reqKey, ownerOf, dayOf, person, names, caseOf, state, contacted }) {
  const q = s => db.prepare(s);
  const fail = (message, status = 400, code) => { throw httpError(status, message, code); };
  const have = new Set(q('PRAGMA table_info(crm_tasks)').all().map(c => c.name));
  for (const [name, type] of Object.entries({
    kind: `TEXT NOT NULL DEFAULT ''`, order_id: 'TEXT', thread_id: 'INTEGER', next: `TEXT NOT NULL DEFAULT ''`, level: 'INTEGER NOT NULL DEFAULT 5',
    state: `TEXT NOT NULL DEFAULT 'new'`, source: 'TEXT', result: 'TEXT', result_text: `TEXT NOT NULL DEFAULT ''`, paid_order: 'TEXT', rev: 'INTEGER NOT NULL DEFAULT 0',
  })) if (!have.has(name)) db.exec(`ALTER TABLE crm_tasks ADD COLUMN ${name} ${type}`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_task_log (
      id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES crm_tasks(id) ON DELETE CASCADE,
      admin_id INTEGER, what TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', at TEXT NOT NULL DEFAULT (datetime('now')), -- admin_id пуст: записал сам магазин
      message_id INTEGER -- сообщение клиенту: по нему видно, дошло ли оно
    );
    CREATE INDEX IF NOT EXISTS crm_task_log_task ON crm_task_log(task_id, id);
    CREATE INDEX IF NOT EXISTS crm_tasks_focus_all ON crm_tasks(focus, done_at);
  `);
  const row = id => q('SELECT * FROM crm_tasks WHERE id=?').get(Number(id)) || fail('Задача уже удалена.', 404);
  const note = (id, admin, what, value = '', message = null) => q('INSERT INTO crm_task_log(task_id, admin_id, what, text, message_id) VALUES(?,?,?,?,?)').run(id, admin?.id ?? null, what, value, message);
  const parse = s => { try { return JSON.parse(s) || {}; } catch { return {}; } };
  const day = n => mskDay(now() + n * DAY), dm = d => d.split('-').slice(1).reverse().join('.');

  // Первый контакт, который дошёл до клиента: он отличает «оплатил после контакта» от «оплатил сам». Недоставленное сообщение — не контакт.
  const contactAt = id => ms(q(`SELECT MIN(l.at) at FROM crm_task_log l LEFT JOIN support_messages m ON m.id=l.message_id WHERE l.task_id=? AND l.what='contact' AND m.delivery IS NOT 'failed'`).get(id).at);
  // Последнее, что сделали по задаче, — сообщение, и оно не дошло.
  const unsent = id => !!q(`SELECT 1 FROM crm_task_log l JOIN support_messages m ON m.id=l.message_id WHERE m.delivery='failed'
    AND l.id=(SELECT MAX(id) FROM crm_task_log WHERE task_id=? AND what IN ('contact','lost'))`).get(id);
  // Удалить можно, пока с задачей не работали. Дальше это история: вместо удаления — итог.
  const canDrop = t => !t.done_at && !q(`SELECT 1 FROM crm_task_log WHERE task_id=? AND what NOT IN ('new','assign','later','edit') LIMIT 1`).get(t.id);

  // ───────── Что сейчас с тем, о чём задача ─────────
  const intentOf = (t, d) => { const ids = [t.order_id, ...(parse(t.source).orders || [])].filter(Boolean); return d.people.flatMap(p => p.intents).find(i => i.orders.some(id => ids.includes(id))); };
  const bought = (t, buy) => { const at = contactAt(t.id); return { result: at && at <= buy.at ? 'after' : 'self', text: `Оплачен заказ ${buy.order} на ${kop(buy.sum * 100)}, ${mskTime(buy.at)}`, order: buy.order }; };
  // Причина ушла сама: заказ оплатили, выдали, на вопрос ответили. Возвращает итог или null.
  // gone — случай исчез, а не решён: если он вернётся, снова встанет в очередь.
  function outcome(t, d) {
    const p = d.byId.get(t.user_id);
    if (t.kind === 'unpaid') {
      const i = intentOf(t, d), buy = i?.paid[0];
      return p?.out ? { result: 'gone', text: OUT[p.out] } : buy ? bought(t, buy) : i ? null : { result: 'gone', text: 'Заказ отменён или удалён' };
    }
    if (t.kind === 'deliver' || t.kind === 'double') {
      const r = d.byRow.get(t.order_id);
      if (r?.status === 'done') return { result: 'done', text: `Товар выдан${r.doneAt ? ', ' + mskTime(r.doneAt) : ''}` };
      return !r || !waitingNow([r]).length ? { result: 'done', text: 'Деньги вернули или заказ отменён' } : null;
    }
    if (t.kind === 'support') return [...d.talk.waiting, ...d.talk.lost].some(w => w.thread === t.thread_id) ? null : { result: 'done', text: 'Клиенту ответили или обращение закрыто' };
    if (t.kind === 'contact') return !p || p.out || !(p.nextOn && p.nextOn <= day(0)) ? { result: 'done', text: 'Связались или перенесли день связи' } : null;
    if (!['dispute', 'supdown', 'loss'].includes(t.kind) || d.cases.has(t.focus)) return null;
    if (t.kind !== 'dispute') return { result: 'gone', text: 'Проблемы больше нет' };
    // Спор о деньгах: чем он кончился, говорит сам счёт.
    const i = d.F.byId.get(t.focus.slice(8));
    return p?.out === 'skip' ? { result: 'gone', text: OUT.skip } : { result: 'done', text: i?.state === 'REFUNDED' ? 'Деньги вернули покупателю' : d.F.topups.has(i?.ref) ? 'Баланс пополнен' : 'Оплата учтена в заказе' };
  }
  // Словами для карточки задачи: проверенное состояние заказа, счёта или обращения.
  function live(t, d) {
    if (t.kind === 'unpaid') {
      const i = intentOf(t, d), at = x => ({ ...x, at: iso(x.at) });
      return i ? { cat: i.cat, text: CATS[i.cat], hint: catHint(i), checkedAt: iso(i.checkedAt), paid: i.paid.map(at), other: i.other && at(i.other) } : { text: 'Заказ отменён или удалён', hint: '' };
    }
    if (t.kind === 'deliver' || t.kind === 'double') {
      const r = d.byRow.get(t.order_id);
      if (!r) return { text: 'Заказ не оплачен', hint: '' };
      if (!waitingNow([r]).length) return { text: r.full ? 'Деньги вернули' : r.status === 'done' ? 'Товар выдан' : 'Заказ закрыт', hint: !r.full && r.doneAt ? mskTime(r.doneAt) : '' };
      // Вторая оплата того же пакета: до ответа покупателя товар не выдаём, а после «лишняя» (back) — возвращаем деньги.
      if (t.kind === 'double' && answered(t.focus) === 'dup') return { text: 'Деньги за лишнюю оплату ещё у магазина', hint: 'Товар по этому заказу не выдавайте.', back: true };
      const x = delivery(r, d.F, now(), d.supplierName);
      return { text: r.free ? `Ждёт выдачи ${lasted(x.wait)}` : `Оплачен ${lasted(x.wait)} назад, не выдан`, hint: t.kind === 'double' ? 'Сначала узнайте у покупателя, нужны ли обе покупки.' : x.seen };
    }
    if (t.kind === 'support') {
      const w = d.talk.waiting.find(w => w.thread === t.thread_id), lost = d.talk.lost.some(w => w.thread === t.thread_id);
      return w ? { text: `Без ответа ${lasted(w.ms)}`, hint: w.failed ? 'Наш ответ не дошёл до клиента.' : '' } : { text: lost ? 'Наше сообщение не дошло' : 'Ответа никто не ждёт', hint: '' };
    }
    if (LIVING.has(t.kind) || t.kind === 'dispute' || t.kind === 'payfail') return d.cases.has(t.focus) ? { text: 'Проблема ещё есть', hint: d.cases.get(t.focus).seen } : { text: 'Проблемы больше нет', hint: '' };
    return null;
  }

  // ───────── Чтение ─────────
  function pack(t, d, me) {
    const s = parse(t.source), who = names(), today = day(0), open = !t.done_at, end = open && t.kind ? outcome(t, d) : null;
    return {
      id: t.id, title: t.title, note: t.note, next: t.next, kind: t.kind, level: t.level, state: open ? t.state : 'done', owner: t.owner, ownerName: who.get(t.owner) || null,
      dueOn: t.due_on, at: iso(ms(t.created_at)), by: who.get(t.created_by) || null, clientId: t.user_id, client: d.byId.get(t.user_id)?.name || null, order: t.order_id, thread: t.thread_id,
      people: s.people || 0, sum: s.sum ?? null, sure: s.sure || null, facts: s.facts || [], go: s.go || null, focus: t.focus,
      canDrop: canDrop(t), rev: t.rev,
      doneAt: iso(ms(t.done_at)), doneBy: open ? null : who.get(t.done_by) || 'магазин', result: t.result, resultName: resultOf(t), resultText: t.result_text, paidOrder: t.paid_order,
      ended: end ? { result: end.result, name: RESULTS[end.result], text: end.text } : null, // причина ушла, задача закроется сама при ближайшей проверке
      queues: open ? [t.owner === me && 'mine', !t.owner && 'free', t.due_on === today && 'today', t.due_on && t.due_on < today && 'late', t.state === 'wait' && 'wait'].filter(Boolean) : ['done'],
    };
  }
  const openRows = () => q(`SELECT * FROM crm_tasks WHERE done_at IS NULL ORDER BY level, due_on IS NULL, due_on, id`).all();
  function list(d, me) {
    const rows = [...openRows(), ...q('SELECT * FROM crm_tasks WHERE done_at IS NOT NULL ORDER BY done_at DESC, id DESC LIMIT 100').all()].map(t => pack(t, d, me));
    const counts = Object.fromEntries(['mine', 'free', 'today', 'late', 'wait', 'done'].map(k => [k, rows.filter(t => t.queues.includes(k)).length]));
    return { rows, counts };
  }
  function card(id, d, me) {
    const t = row(id), who = names();
    return { task: pack(t, d, me), live: live(t, d),
      log: q('SELECT admin_id, what, text, at FROM crm_task_log WHERE task_id=? ORDER BY id DESC LIMIT 100').all(t.id).map(r => ({ at: iso(ms(r.at)), by: r.admin_id == null ? null : who.get(r.admin_id) || 'админ', what: r.what, text: r.text })) };
  }
  const ofClient = (uid, d, me) => q('SELECT * FROM crm_tasks WHERE user_id=? ORDER BY done_at IS NOT NULL, done_at DESC, due_on IS NULL, due_on, id DESC LIMIT 50').all(uid).map(t => pack(t, d, me));
  // Задача случая: открытая или последняя закрытая с решением. Неоплату узнаём по любой попытке той же покупки: первую могли отменить, и ключ у случая стал другим.
  function ofCase(c, open) {
    const ids = c.kind === 'unpaid' ? c.orders || [] : [], marks = list => list.map(() => '?').join();
    return q(`SELECT * FROM crm_tasks WHERE ${open ? 'done_at IS NULL' : `done_at IS NOT NULL AND result IS NOT 'gone'`} AND (focus IN (${marks([c.key, ...ids])})${ids.length ? ` OR kind='unpaid' AND EXISTS (SELECT 1 FROM json_each(crm_tasks.source, '$.orders') WHERE value IN (${marks(ids)}))` : ''})
      ORDER BY ${open ? 'id' : 'done_at DESC, id DESC'} LIMIT 1`).get(c.key, ...ids.map(id => 'unpaid:' + id), ...ids);
  }
  const openFor = c => ofCase(c, true), lastDone = c => ofCase(c, false);
  const lastFor = c => { const t = lastDone(c); return t ? { id: t.id, result: t.result, name: resultOf(t) || 'Сделано', text: t.result_text, at: iso(ms(t.done_at)), by: names().get(t.done_by) || 'магазин' } : null; };
  // Последнее решение, которое по этому ключу записал человек: done — нужны обе покупки, dup — вторая лишняя.
  const answered = key => q(`SELECT result FROM crm_tasks WHERE focus=? AND done_by IS NOT NULL AND result IN ('done','dup') ORDER BY done_at DESC, id DESC LIMIT 1`).get(key)?.result || null;
  // Случай уже разобрали: решение записано, и с тех пор ничего нового не произошло.
  function handled(c) {
    if (LIVING.has(c.kind)) return false;
    const t = lastDone(c), at = t ? ms(t.done_at) : 0;
    if (!t) return false;
    return c.kind === 'payfail' ? now() - at < 7 * DAY : c.kind === 'contact' ? mskDay(at) >= mskDay(c.since) : at >= c.since;
  }

  // ───────── Запись ─────────
  const insert = v => Number(q(`INSERT INTO crm_tasks(title, note, user_id, focus, owner, due_on, req, created_by, kind, order_id, thread_id, next, level, source)
    VALUES(:title, :note, :user, :focus, :owner, :due, :req, :by, :kind, :order, :thread, :next, :level, :source)`).run(v).lastInsertRowid);
  // Задача по случаю. Всё, кроме ответственного и срока, сервер берёт из случая сам. Второе нажатие и второй менеджер получают ту же задачу.
  async function take(key, body, admin, period) {
    const c = await caseOf(text(key, 120), period) || fail('Этого случая уже нет: заказ оплатили или проблему решили. Обновите страницу.', 409, 'CASE_GONE');
    return inTx(() => {
      const old = openFor(c);
      if (old) return { id: old.id, title: old.title, repeated: true, owner: names().get(old.owner) || null };
      const owner = 'owner' in body ? ownerOf(body.owner) : admin.id;
      const id = insert({ title: c.title, note: c.seen, user: c.uid && person(c.uid) ? c.uid : null, focus: c.key, owner, due: 'dueOn' in body ? dayOf(body.dueOn) : day(c.due || 0), req: null, by: admin.id,
        kind: c.kind, order: c.order || null, thread: c.thread || null, next: c.next || '', level: c.level,
        source: JSON.stringify({ people: c.people, sum: c.sum, sure: c.sure, facts: c.facts, go: c.go, orders: c.orders }) });
      note(id, admin, 'new', c.seen);
      return { id, title: c.title };
    });
  }
  // Своя задача словами.
  function add(body, admin) {
    const title = text(body.title, 200) || fail('Напишите, что сделать.'), req = reqKey(body.req), client = body.clientId ? person(body.clientId)?.id ?? fail('Клиент не найден.', 404) : null;
    return inTx(() => {
      const old = req && q('SELECT id, title FROM crm_tasks WHERE req=?').get(req);
      if (old) return { ...old, repeated: true };
      const id = insert({ title, note: text(body.note, 1000), user: client, focus: null, owner: ownerOf(body.owner), due: dayOf(body.dueOn), req, by: admin.id, kind: '', order: null, thread: null, next: '', level: 5, source: null });
      note(id, admin, 'new');
      return { id, title };
    });
  }
  function close(t, { result, text: why, order = null }, admin) {
    q(`UPDATE crm_tasks SET done_at=datetime('now'), done_by=?, result=?, result_text=?, paid_order=?, rev=rev+1 WHERE id=? AND done_at IS NULL`).run(admin?.id ?? null, result, why, order, t.id);
    note(t.id, admin, admin ? 'finish' : 'auto', [RESULTS[result], why].filter(Boolean).join('. '));
  }
  // Действие с задачей. rev — версия, которую видел менеджер: если её уже изменили, показываем свежую, а не затираем чужое.
  function act(id, body, admin) {
    const d = state();
    return inTx(() => {
      const t = row(id), who = names(), what = String(body.do || ''), value = text(body.text, 1000);
      const same = () => { if (body.rev != null && Number(body.rev) !== t.rev) fail('Задачу только что изменили. Показываем свежую.', 409, 'TASK_CHANGED'); };
      const set = (fields, log, say = '') => {
        q(`UPDATE crm_tasks SET ${Object.keys(fields).map(k => `${k}=:${k}`)}, rev=rev+1 WHERE id=:id`).run({ ...fields, id: t.id });
        note(t.id, admin, log, say);
        return { title: t.title };
      };
      if (what === 'delete') {
        same();
        if (!canDrop(t)) fail('С задачей уже работали. Запишите итог, чтобы сохранить историю.', 409, 'TASK_CHANGED');
        q('DELETE FROM crm_task_log WHERE task_id=?').run(t.id); q('DELETE FROM crm_tasks WHERE id=?').run(t.id);
        return { title: t.title, deleted: true };
      }
      if (what === 'reopen') {
        if (!t.done_at) return { title: t.title };
        const c = t.focus && { key: t.focus, kind: t.kind, orders: parse(t.source).orders || [] }, twin = c && openFor(c);
        if (twin) fail('По этому случаю уже открыта новая задача.', 409, 'TASK_EXISTS');
        return { ...set({ done_at: null, done_by: null, result: null, result_text: '', paid_order: null, state: t.owner ? 'work' : 'new' }, 'reopen', value), done: false };
      }
      if (t.done_at) fail(`Задача уже закрыта: ${RESULTS[t.result] || 'сделано'}.`, 409, 'TASK_DONE');
      // Оплата, выдача или ответ случились раньше нашего действия — закрываем задачу по факту и говорим об этом.
      const end = t.kind && what !== 'note' ? outcome(t, d) : null;
      if (end) { close(t, end); return { title: t.title, done: true, ended: end.text }; }
      if (what === 'check') return { title: t.title }; // причина на месте: задача остаётся открытой
      if (what === 'take') {
        if (t.owner && t.owner !== admin.id && body.force !== true) fail(`Задача уже у ${who.get(t.owner) || 'другого админа'}. Можно забрать её себе.`, 409, 'TASK_TAKEN');
        if (t.owner === admin.id && t.state === 'work') return { title: t.title };
        return set({ owner: admin.id, state: t.state === 'wait' ? 'wait' : 'work' }, t.owner && t.owner !== admin.id ? 'steal' : 'take', t.owner && t.owner !== admin.id ? `Раньше: ${who.get(t.owner) || 'другой админ'}` : '');
      }
      same();
      if (what === 'assign') { const owner = ownerOf(body.owner); return set({ owner, state: owner === t.owner ? t.state : 'new' }, 'assign', who.get(owner) || 'без ответственного'); }
      if (what === 'later') { const due = dayOf(body.dueOn) || fail('Укажите дату.'); return set({ due_on: due }, 'later', `До ${dm(due)}${value ? '. ' + value : ''}`); }
      if (what === 'wait') return set({ state: 'wait', due_on: dayOf(body.dueOn, t.due_on) || t.due_on }, 'wait', value);
      if (what === 'contact') {
        if (!t.user_id) fail('У задачи нет клиента.');
        contacted(t.user_id, value || 'Написали по задаче №' + t.id, admin);
        return markContact(t, admin, value, dayOf(body.dueOn));
      }
      if (what === 'note') return value ? (note(t.id, admin, 'note', value), q('UPDATE crm_tasks SET rev=rev+1 WHERE id=?').run(t.id), { title: t.title }) : fail('Напишите заметку.');
      if (what === 'edit') return set({ title: text(body.title, 200) || fail('Напишите, что сделать.') }, 'edit', t.title);
      if (what === 'finish') {
        // Купил в той же игре другой пакет: связь подтверждает человек, а время и сумму магазин берёт из самой оплаты.
        if (body.result === 'other') {
          const end = bought(t, t.kind === 'unpaid' && intentOf(t, d)?.other || fail('Другой оплаченной покупки в этой игре не видно.', 409, 'NOT_PAID'));
          close(t, { ...end, text: [`Другой пакет. ${end.text}`, value].filter(Boolean).join('. ') }, admin);
          return { title: t.title, done: true };
        }
        const result = Object.hasOwn(RESULTS, body.result) && body.result !== 'gone' ? body.result : fail('Выберите итог.');
        if (BUYING.has(result)) fail(t.kind === 'unpaid' ? 'Оплаты по этой покупке пока нет. Когда она придёт, задача закроется сама.' : 'Этот итог — для неоплаченных заказов.', 409, 'NOT_PAID');
        if (result === 'done' && t.kind === 'deliver') fail('Заказ ещё не выдан. Задача закроется сама, когда товар уйдёт покупателю.', 409, 'NOT_DONE');
        if (t.kind === 'double' && ['done', 'dup'].includes(result) && !value) fail('Напишите, что ответил покупатель.', 409, 'NOT_DONE');
        if (result === 'done' && t.kind === 'unpaid') fail('Для неоплаченного заказа выберите: не получилось, дубликат или причина неизвестна.');
        if (t.kind === 'dispute' && !value) fail('Напишите, что сделали с деньгами.');
        close(t, { result, text: value }, admin);
        return { title: t.title, done: true };
      }
      return fail(what ? 'Неизвестное действие.' : 'Админка обновилась. Обновите страницу и повторите.', what ? 400 : 409);
    });
  }
  function markContact(t, admin, value, due, message) {
    const next = due || (t.due_on && t.due_on > day(0) ? t.due_on : day(1));
    q(`UPDATE crm_tasks SET state='wait', owner=COALESCE(owner, ?), due_on=?, rev=rev+1 WHERE id=?`).run(admin.id, next, t.id);
    note(t.id, admin, 'contact', value || '', message);
    return { title: t.title };
  }
  // Написали клиенту из его карточки: это контакт и по его открытым задачам о неоплате.
  function contact(uid, admin, value = '', message = null) {
    for (const t of q(`SELECT * FROM crm_tasks WHERE user_id=? AND done_at IS NULL AND kind='unpaid'`).all(uid)) markContact(t, admin, value, null, message);
  }
  // Проверка открытых задач: что оплатили, выдали или на что ответили, закрывается само, а задача, по которой сообщение не дошло,
  // возвращается в работу. Вызывается по таймеру; полный пересчёт — только если с прошлого раза что-то изменилось или прошло пять минут.
  let seen = '', seenAt = 0;
  function settle() {
    if (!q(`SELECT 1 FROM crm_tasks WHERE done_at IS NULL AND kind<>'' LIMIT 1`).get()) return 0;
    const mark = Object.values(q(`SELECT (SELECT MAX(id) FROM crm_order_log) a, (SELECT MAX(id) FROM support_messages) b, (SELECT COUNT(*) FROM support_threads WHERE closed=1) c,
      (SELECT MAX(id) FROM crm_task_log) d, (SELECT MAX(updated_at) FROM crm_clients) e, (SELECT COUNT(*) FROM support_messages WHERE delivery='failed') f`).get()).join('|');
    if (mark === seen && now() - seenAt < 5 * 60e3) return 0;
    seen = mark; seenAt = now();
    const d = state();
    return inTx(() => {
      let n = 0;
      for (const t of openRows()) {
        const end = t.kind && outcome(t, d);
        if (end) { close(t, end); n++; }
        else if (t.state === 'wait' && unsent(t.id)) { q(`UPDATE crm_tasks SET state='work', due_on=?, rev=rev+1 WHERE id=?`).run(day(0), t.id); note(t.id, null, 'lost'); }
      }
      return n;
    });
  }
  // Итог работы за период: сколько случаев разобрали, сколько закончилось оплатой и что она принесла.
  // Две задачи могли закончиться одной оплатой: деньги считаем по покупкам, каждую — один раз.
  function work(d, A, B) {
    const done = q('SELECT * FROM crm_tasks WHERE done_at IS NOT NULL').all().filter(t => ms(t.done_at) >= A && ms(t.done_at) < B), by = k => done.filter(t => t.result === k);
    const counted = new Set(), money = list => {
      const buys = new Set(list.map(t => d.byRow.get(t.paid_order)?.buy).filter(b => b && !counted.has(b))), rows = d.rows.filter(r => buys.has(r.buy));
      for (const b of buys) counted.add(b);
      return { n: buys.size, orders: rows.length, paid: sum(rows, r => r.paid + r.extra), result: sum(rows, r => r.result ?? 0), unknown: rows.filter(r => r.result == null).length };
    };
    const open = openRows();
    return { done: done.length, results: Object.keys(RESULTS).map(k => ({ key: k, name: RESULTS[k], n: by(k).length })).filter(x => x.n), after: money(by('after')), self: money(by('self')),
      open: open.length, free: open.filter(t => !t.owner).length, late: open.filter(t => t.due_on && t.due_on < day(0)).length, wait: open.filter(t => t.state === 'wait').length };
  }
  const brief = t => t && { id: t.id, owner: names().get(t.owner) || null, ownerId: t.owner, state: t.state, dueOn: t.due_on };
  return { take, add, act, contact, settle, list, card, ofClient, openFor: c => brief(openFor(c)), lastFor, answered, handled, work };
}
