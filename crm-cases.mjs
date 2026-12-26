// Случаи, где нужен человек: оплачено и не выдано, ждут ответа, оплаты не проходят, продаём в минус, не оплатили.
// Случай строится из того, что есть в базе сейчас, и живёт, пока жива причина: отдельного списка, который надо чистить, нет.
// key случая один и тот же при каждом просмотре — по нему на сервере держится одна активная задача.
import { num, kop, ru, persons, lasted, some, sum, mskDay, mskTime, median } from './crm-text.mjs';

const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;
export const PAY_WAIT = 30 * MIN;      // столько живёт счёт: раньше заказ не считаем брошенным
export const PAY_WINDOW = 7 * DAY;     // оплата в эти дни после оформления — та же покупка
export const ANSWER_LIMIT = HOUR;      // дольше без ответа — просрочено
const DELIVER_LIMIT = 30 * MIN;        // обычная выдача занимает секунды, ручная — до получаса
const TWICE = 30 * MIN;                // две оплаты одного пакета за это время могли быть случайными
const RETURN_DAYS = 3;                 // столько дней после отказа есть смысл спрашивать, что помешало

// ───────── Попытки одной покупки ─────────
export const CATS = {
  noopen: 'Не открыл оплату', unknown: 'Открыл, итог неизвестен', failed: 'Подтверждённая ошибка', expired: 'Счёт истёк',
  unread: 'Нет данных о счёте', later: 'Оплатил позднее', check: 'Нужна сверка', fresh: 'Ещё может оплатить',
};
// Чем кончилась одна неоплаченная попытка. Каждый ответ подтверждён платёжкой; не ответила — так и говорим.
export const tryCat = a => a.state === 'UNREAD' ? 'unread' : a.state === 'PAID' ? 'check' : a.state === 'REFUSED' ? 'failed' : a.step < 2 ? 'noopen'
  : a.state === 'FAILED' ? 'failed' : a.state === 'EXPIRED' ? 'expired' : 'unknown';
const STEP = ['Заказ оформлен, счёта нет', 'Счёт выставлен, страница оплаты не открыта', 'Открыта страница оплаты', 'Показан QR-код СБП', 'Платёж обрабатывался'];
const shares = (a, b, f) => a.lines.some(x => b.lines.some(y => f(x) === f(y)));
const game = l => l.game, item = l => l.game + '|' + (l.pkg || l.title);

// Что известно об оплате одной попытки: последний счёт и самый дальний шаг по всем счетам заказа.
export function attempt(b, F) {
  const bills = (F.invoices.get(b.id) || []).filter(i => i.state !== 'NONE'), last = bills.at(-1);
  const step = Math.max(b.lines.some(l => l.payment) ? 1 : 0, ...bills.map(i => i.state === 'IN_PROGRESS' ? 4 : i.qr ? 3 : i.openedAt ? 2 : 1), 0);
  // Открывали ли страницу, платёжка говорит только в ответ на проверку счёта. Пока видна одна строка реестра, этого мы не знаем.
  const dark = last ? step < 2 && !last.checkedAt && !['PAID', 'REFUNDED', 'REFUSED'].includes(last.state) : step > 0;
  const state = dark ? 'UNREAD' : last?.state || null;
  return { id: b.id, at: b.at, sum: b.sum, title: b.title, paidAt: b.paid ? b.paidAt : 0, step, stepText: state === 'UNREAD' ? 'Счёт выставлен, что с ним дальше, неизвестно' : STEP[step], state,
    stateAt: last?.stateAt || 0, checkedAt: last?.checkedAt || 0, bills: bills.length, method: last?.method || null };
}
// list — оформления человека по порядку (корзина — одно). Одна покупка — та же игра с перерывом не больше суток, пока не оплачена.
// Каждая оплаченная покупка остаётся отдельной: две оплаты в одну попытку не сливаются.
// Оплату признаём той же покупкой, только если оплачен один из этих пакетов. Другой пакет той же игры — на сверку: передумал или купил отдельно, неизвестно.
export function intents(list, F, t) {
  const chains = [];
  for (const b of list) {
    if (!b.paid && !b.open && !b.gone) continue; // заказ отменил админ — не потеря; срок счёта вышел, и отменил сам магазин (gone) — потеря
    const c = chains.findLast(c => shares(c.at(-1), b, game) && b.at - c.at(-1).at <= DAY && !c.some(x => x.paid && x.paidAt <= b.at));
    if (c) c.push(b); else chains.push([b]);
  }
  const out = [], bill = p => ({ id: p.id, at: p.paidAt, sum: p.sum, title: p.title, order: p.lines[0].id });
  for (const c of chains) {
    const open = c.filter(b => !b.paid), first = c[0], last = open.at(-1) || c.at(-1);
    const near = (from, to, f) => list.filter(p => p.paid && !c.includes(p) && p.paidAt >= from && p.paidAt <= to && open.some(b => shares(b, p, f)));
    const own = c.filter(b => b.paid), paid = [...own.filter(p => !open.length || open.some(b => shares(b, p, item))), ...near(last.at, last.at + PAY_WINDOW, item)];
    if (!open.length && !(paid.length === 1 && paid[0].paidAt - paid[0].at > PAY_WAIT)) continue; // просто покупка
    // Как далеко дошли: пока покупка не оплачена, смотрим только на неоплаченные попытки — чужой пакет её дальше не продвинул.
    const tries = c.map(b => attempt(b, F)), left = tries.filter(x => !x.paidAt), step = Math.max(...(paid.length ? tries : left).map(x => x.step)), end = left.at(-1) || tries.at(-1);
    const cats = left.map(tryCat), now = cats.at(-1);
    const before = near(first.at - HOUR, first.at, item)[0], other = [...own, ...near(last.at, last.at + PAY_WINDOW, game)].find(p => !paid.includes(p));
    const cat = paid.length ? 'later' : t - last.at < PAY_WAIT && !['FAILED', 'EXPIRED', 'REFUSED'].includes(end.state) ? 'fresh' : before || other ? 'check' : ['unknown', 'unread', 'check'].includes(now) ? now : ['failed', 'expired'].find(k => cats.includes(k)) || 'noopen';
    out.push({
      key: 'unpaid:' + first.lines[0].id, id: last.id, order: last.lines[0].id, first: first.at, at: last.at, sum: last.sum, title: last.title, game: last.lines[0].game, pkg: last.lines[0].pkg,
      lines: last.lines, tries, cat, step, stepText: (paid.length ? tries : left).find(x => x.step === step).stepText, state: end.state, stateAt: end.stateAt, checkedAt: Math.max(...tries.map(x => x.checkedAt)),
      paid: paid.map(bill), other: !paid.length && other ? bill(other) : null,
      why: before ? `За ${lasted(first.at - before.paidAt)} до этого оплачен такой же пакет: это могла быть вторая покупка или лишнее нажатие`
        : other ? `После этого в той же игре оплачен другой пакет, «${other.title}»: возможно, выбор изменился` : now === 'check' ? 'Платёжка сообщает об оплате, а заказ её не учёл' : '',
      mixed: new Set(open.map(b => b.lines.map(item).join())).size > 1, orders: c.flatMap(b => b.lines.map(l => l.id)),
    });
  }
  return out;
}
export const LOST = new Set(['noopen', 'unknown', 'failed', 'expired', 'unread']); // кому ещё можно помочь купить
export const catHint = i => ({
  noopen: 'Заказ оформлен, но страницу оплаты не открывали. Почему, данных нет.',
  unknown: i.state === 'IN_PROGRESS' ? 'Платёж ещё обрабатывается. Дождитесь ответа платёжки и не предлагайте платить снова.' : 'Счёт открыт, платёжка пока не сообщила ни об оплате, ни об отказе.',
  unread: 'Счёт выставлен, но подробностей о нём от платёжки ещё нет. Открывал ли его покупатель, неизвестно.',
  failed: i.state === 'REFUSED' ? 'Счёт не создался: платёжка не ответила или вернула ошибку, заплатить было нельзя.' : 'Платёжка закрыла счёт с ошибкой. Причину она не называет: это может быть отказ банка или неоплаченный QR-код.',
  expired: 'Счёт открыли, но не оплатили за отведённое время. Почему, данных нет.',
  later: 'Покупка всё-таки оплачена. Писать об оплате не нужно.',
  check: i.why + '. Уточните, прежде чем предлагать оплату.',
  fresh: 'Счёт ещё действует, оплата может прийти сама.',
}[i.cat]);
// Чем можно связаться с клиентом.
export const waysOf = (p, telegram = true) => [telegram && p.tg && 'Telegram', p.email && 'почта', !p.banned && 'чат на сайте'].filter(Boolean);

// ───────── Поддержка: кто на самом деле ждёт ─────────
// «Спасибо» и «пришло» ответа не ждут. Но только если в сообщении нет ни одного постороннего слова: «Пришёл другой код» и «Код пустой» — уже вопрос.
// Незнакомое слово оставляет человека в очереди: лишний взгляд дешевле пропущенной жалобы.
const words = s => new Set(s.replaceAll('ё', 'е').split(/\s+/));
const THANKS = words(`спасибо спасиб спасибки спасибочки пасиб пасибо спс благодарю благодарим благодарен благодарна ок окей окэй оки хорошо понял поняла поняли понятно ладно
  отлично супер класс классно здорово круто пришло пришёл пришла пришли получил получила получили работает заработало заработал заработала ok okay thx thanks`);
const FILLER = words('большое огромное вам тебе вас все всё очень быстро уже да ага и за помощь поддержку код коды заказ товар ребята друзья теперь я мне еще раз так здравствуйте привет you');
const SMILE = new Set('👍🙏👌🔥🤝💪🎉✨❤♥💜💙💚🧡💛🤍🖤😊🙂😀😃😄😁😍🥰☺😘😉🤗');
export function thanks(m) {
  if (m.type !== 'text' || m.text.length > 60 || /[?\d(]/.test(m.text)) return false;
  const list = m.text.toLowerCase().replaceAll('ё', 'е').match(/\p{L}+|\p{Extended_Pictographic}/gu) || [], good = w => THANKS.has(w) || SMILE.has(w);
  return list.some(good) && list.every(w => good(w) || FILLER.has(w));
}

export function talks(db) {
  // Переписка самих админов — проверки магазина. moot — сообщение из CRM не дошло, но потом с клиентом связались иначе.
  const rows = db.prepare(`SELECT m.thread_id t, m.side, m.type, m.text, m.created_at at, m.delivery='failed' failed, t.closed,
      m.delivery='failed' AND EXISTS (SELECT 1 FROM crm_notes n JOIN crm_notes x ON x.user_id=n.user_id AND x.id>n.id AND x.kind IN ('message','contact') WHERE n.message_id=m.id) moot, t.chat_id chat, t.order_id ord, t.name,
      COALESCE((SELECT i.user_id FROM identities i WHERE i.provider='telegram' AND i.subject=t.chat_id), CASE WHEN t.chat_id LIKE 'web:u:%' THEN CAST(substr(t.chat_id, 7) AS INTEGER) END) uid
    FROM support_messages m JOIN support_threads t ON t.id=m.thread_id WHERE m.folded_into IS NULL AND t.chat_id NOT IN (
      SELECT 'web:u:'||id FROM users WHERE is_admin=1
      UNION ALL SELECT i.subject FROM identities i JOIN users u ON u.id=i.user_id WHERE i.provider='telegram' AND u.is_admin=1) ORDER BY m.thread_id, m.id`).all();
  const by = new Map();
  for (const r of rows) {
    const at = Date.parse(r.at.replace(' ', 'T') + 'Z');
    let x = by.get(r.t);
    if (!x) by.set(r.t, x = { id: r.t, uid: r.uid, name: r.name, order: r.ord || null, closed: !!r.closed, waits: [], since: 0, last: 0, soft: false, failed: 0 });
    x.last = at;
    if (r.side === 'customer') { if (!thanks(r)) x.since ||= at; x.soft = !x.since; x.failed = 0; continue; }
    // Ответ, который не дошёл, — не ответ: человек ждёт дальше.
    x.failed = r.failed && !r.moot ? at : 0;
    if (r.failed) continue;
    if (x.since) x.waits.push({ from: x.since, ms: at - x.since });
    x.since = 0; x.soft = false;
  }
  return [...by.values()];
}
// За период: сколько ждали до ответа; прямо сейчас: кто ждёт, сколько просрочено, что не дошло до клиента, где осталось только «спасибо».
export function answers(list, A, B, t) {
  const done = list.flatMap(x => x.waits.map(w => ({ ...w, thread: x.id, uid: x.uid, name: x.name }))).filter(w => w.from >= A && w.from < B).sort((a, b) => b.ms - a.ms), open = list.filter(x => !x.closed);
  const wait = open.filter(x => x.since).map(x => ({ thread: x.id, uid: x.uid, name: x.name, since: x.since, ms: t - x.since, failed: !!x.failed })).sort((a, b) => a.since - b.since);
  const lost = open.filter(x => x.failed && !x.since).map(x => ({ thread: x.id, uid: x.uid, name: x.name, since: x.failed }));
  return { done, n: done.length, median: median(done.map(w => w.ms)), longest: done[0]?.ms ?? null,
    waiting: wait, late: wait.filter(w => w.ms > ANSWER_LIMIT).length, lost, soft: open.filter(x => x.soft).map(x => ({ thread: x.id, uid: x.uid, name: x.name, since: x.last })) };
}

// ───────── Выдача ─────────
const TITLE = { refund: 'Вернуть деньги по заказу', offer: 'Напомнить о доплате или возврате', login: 'Покупатель не забрал товар', data: 'Покупатель не ввёл почту и пароль', again: 'Пополнение не прошло, ждём данные покупателя', queued: 'Активация затянулась', review: 'Активация затянулась', closed: 'Отметить заказ выполненным' };
// Что мешает выдать оплаченный заказ. risk — сначала проверить у поставщика, иначе можно купить и выдать дважды.
export function delivery(o, F, t, nameOf = x => x) {
  const ev = F.events.get(o.id) || [], last = ev.findLast(e => ['stopped', 'exhausted', 'status', 'skipped', 'check_failed', 'start'].includes(e.kind));
  const wait = t - o.paidAt, sup = o.tried ? nameOf(o.tried) : 'поставщик', active = ['creating', 'pending', 'processing'].includes(o.supStatus);
  const x = (state, seen, next, late = true, risk = false) => ({ state, seen, next, late, risk, wait, title: TITLE[state] || (risk ? 'Оплачено, есть риск выдать дважды' : o.free ? 'Выдать приз или заказ за бонусы' : 'Выдать оплаченный заказ') });
  if (['refund', 'refunding'].includes(o.adjust)) return x('refund', 'Покупатель попросил вернуть деньги, выдача остановлена.', 'Откройте заказ, проверьте сумму и верните деньги.');
  if (o.adjust === 'offered') return x('offer', 'Покупателю предложили доплату или возврат, ждём его выбор.', 'Напомните покупателю о выборе: доплатить или вернуть деньги.', wait > DAY);
  // Пополнение через вход в аккаунт: без почты и пароля покупателя закупка не начнётся. Они есть — дальше обычная закупка.
  const login = o.actKind === 'login';
  if (login && o.act === 'wait' && o.supStatus) return x('again', `${sup} не пополнил аккаунт. Покупателя попросили проверить почту и пароль.`, 'Напишите покупателю или повторите закупку у другого поставщика. Не получится — верните деньги.');
  if (login && o.act === 'wait') return x('data', 'Покупатель ещё не ввёл почту и пароль от аккаунта игры в «Моих покупках».', 'Напишите покупателю: заказ ждёт его в «Моих покупках», осталось ввести почту и пароль. В чат их присылать нельзя.', wait > DAY);
  // Товар подключают на аккаунт покупателя: код уже куплен, дальше дело за покупателем или поставщиком.
  if (o.act === 'failed') return x('act', 'Активация у поставщика не прошла.', 'Откройте заказ и уточните данные у покупателя, затем повторите активацию.');
  if (o.act === 'done') return x('closed', 'Товар подключён, а заказ остался незакрытым.', 'Откройте заказ и отметьте «Выполнен».');
  if (o.act === 'queued' && !login) return x('queued', `${sup} подключает товар уже ${lasted(t - o.actAt)}.`, 'Откройте заказ и спросите поставщика. Второй код не покупайте.', t - o.actAt > 2 * HOUR);
  if (o.act === 'review') return x('review', `${sup} проверяет результат уже ${lasted(t - o.actAt)}.`, 'Откройте заказ и спросите поставщика. Второй код не покупайте.', t - o.actAt > 30 * MIN);
  if (o.act && !login) return x('login', 'Код куплен. Покупатель ещё не вошёл в свой аккаунт в «Моих покупках», чтобы его активировать.', 'Напишите покупателю: заказ ждёт его в «Моих покупках», осталось войти в аккаунт.', wait > DAY);
  if (o.supStatus === 'completed' || last?.missingCode) return x('nocode', `${sup}: закупка отмечена выполненной, но кода нет.`, `Возьмите код в кабинете ${sup}. Второй раз не покупайте.`, true, true);
  if (active) return wait > 2 * HOUR ? x('stuck', `Закупка у ${sup} не завершилась за ${lasted(wait)}.`, `Сначала проверьте заказ в кабинете ${sup}: он мог уже выполниться. Потом решайте, покупать ли у другого.`, true, true)
    : x('buying', `Идёт закупка у ${sup}.`, 'Подождите: обычно это занимает меньше минуты.', wait > DELIVER_LIMIT);
  if (last?.kind === 'stopped') return x('unsure', `Магазин не смог подтвердить закупку у ${sup}.`, `Сначала проверьте заказ в кабинете ${sup}, чтобы не выдать товар дважды.`, true, true);
  if (last?.kind === 'exhausted' && last.reason === 'funds') return x('funds', 'У поставщика не хватило денег на балансе.', 'Пополните баланс поставщика и повторите закупку в заказе.');
  if (last?.kind === 'exhausted' && last.reason === 'loss') return x('loss', 'Закупка дороже оплаты, поэтому магазин остановился.', 'Решите: купить в минус, предложить доплату или вернуть деньги.');
  if (['error', 'failed', 'cancelled', 'refunded'].includes(o.supStatus)) return x('failed', o.supStatus === 'error' ? 'Закупка не прошла.' : `${sup}: заказ не выполнен.`, 'Проверьте, списал ли поставщик деньги, затем выдайте вручную или повторите закупку.', true, o.supStatus !== 'error');
  return x('manual', 'Закупка у поставщика не запускалась: нужна ручная выдача.', 'Откройте заказ и выдайте товар вручную.', wait > DELIVER_LIMIT);
}
// Ждут товар: оплачены (или бесплатные: призы, заказы за бонусы) и не выданы. Если деньги уже вернули, выдавать нечего.
export const waitingNow = rows => rows.filter(r => (r.status === 'paid' || r.status === 'processing') && !r.full);

// ───────── Очередь «Сейчас требуют внимания» ─────────
// level: 1 — деньги получены, товара нет; 2 — ждут ответа; 3 — оплаты и поставщики; 4 — цены; 5 — неоплаченные; 6 — договорённости.
// due — через сколько дней срок задачи, если её завести. wide — не только срочные, а всё, что можно взять в задачи.
// rows — оплаты, waits — что ещё не выдано, вместе с призами, all — оплаты вместе с «Не клиентами»: по ним сверяются счета платёжки.
// answered — какое решение человек записал по этому случаю. hold — клиенту уже написали и ждут ответа.
export function attention({ t, people, rows, waits, all, F, talk, issues = [], today, supplierName = x => x, telegram = true, wide = false, answered = () => null }) {
  const out = [], add = x => out.push({ people: 0, sum: null, tone: '', due: 0, facts: [], sure: ['Точно, видно в данных', 'ok'], ...x });
  const byId = new Map(people.map(p => [p.id, p])), who = (id, name) => byId.get(id)?.name || name || (id ? 'Клиент №' + id : 'Гость');
  const order = id => ({ tab: 'orders', search: id, label: 'Открыть заказ' });
  // Неоплата, с которой ещё есть смысл идти к клиенту: он помнит о покупке, закончил пробовать, и после этой попытки с ним ещё не решили закончить.
  const fresh = (p, i) => LOST.has(i.cat) && t - i.at >= PAY_WAIT && t - i.at <= RETURN_DAYS * DAY && p.stage !== 'quiet' && !(p.stage === 'closed' && i.at <= p.touched);

  // Оплата есть, товара нет. Вторая оплата того же пакета подряд — отдельный вопрос: сначала спросить, потом выдавать.
  const twice = new Map(), before = new Map();
  for (const r of rows.filter(r => !r.full && !r.dispute).sort((a, b) => a.paidAt - b.paidAt)) {
    const k = [r.uid, r.game, r.pkg || r.title].join('|'), a = before.get(k);
    if (a && a.buy !== r.buy && r.paidAt - a.paidAt <= TWICE) twice.set(r.id, a);
    before.set(k, r);
  }
  for (const o of waits) {
    // Записали «нужны обе» — дальше обычная выдача. «Вторая лишняя» — деньги надо вернуть, а товар не выдавать.
    const d = delivery(o, F, t, supplierName), said = answered('double:' + o.id), pair = said === 'done' || d.state === 'refund' ? null : twice.get(o.id);
    if (!d.late && !pair && !wide) continue;
    const got = o.paid + o.extra, base = { level: 1, tone: 'bad', people: 1, sum: got || null, uid: o.uid, order: o.id, since: o.paidAt, urgent: 'Сейчас', go: order(o.id),
      facts: [['Заказ', o.id], ['Товар', o.title], [o.free ? 'Оформлен' : 'Оплачен', mskTime(o.paidAt)], ['Сумма', o.free ? 'приз или бонусы' : kop(got)]] };
    if (pair && said === 'dup') add({ ...base, key: 'double:' + o.id, kind: 'double', title: 'Вернуть деньги за лишнюю оплату',
      seen: `${who(o.uid)}: вторая оплата за «${o.title}» признана лишней, а деньги ещё у магазина.`, next: 'Откройте заказ и верните деньги. Товар по нему не выдавайте.' });
    else if (pair) add({ ...base, key: 'double:' + o.id, kind: 'double', title: 'Две оплаты подряд за один товар',
      seen: `${who(o.uid)}: «${o.title}» оплачен дважды с разницей ${lasted(o.paidAt - pair.paidAt)}. Второй заказ ещё не выдан.`,
      next: 'Уточните у покупателя, нужны ли обе покупки, и только потом выдавайте вторую.', sure: ['Две оплаты — точно, ошибка — предположение', 'warn'] });
    else add({ ...base, key: 'deliver:' + o.id, kind: 'deliver', risk: d.risk, title: d.title, seen: `${who(o.uid)}: «${o.title}» ${o.free ? 'ждёт выдачи' : 'оплачен'} ${o.free ? lasted(d.wait) : `${lasted(d.wait)} назад и не выдан`}. ${d.seen}`, next: d.next });
  }
  // Платёжка и магазин расходятся. Деньги пришли, а заказ или баланс этого не знает: вторая оплата по старой ссылке, отменённый заказ, другая сумма.
  // Или деньги вернули в кабинете платёжки, а заказ остался оплаченным.
  const byPay = new Map(), NOW = { pending: 'ждёт оплату', canceled: 'уже закрыт', refunded: 'закрыт как возврат', paid: 'оплачен', processing: 'в работе', done: 'выполнен' };
  for (const r of all) if (r.payment) byPay.set(r.payment, [...(byPay.get(r.payment) || []), r]);
  for (const [ref, bills] of F.invoices) for (const i of bills) {
    const top = F.topups?.get(ref), o = top || F.orders?.get(ref), list = byPay.get(i.id) || [], undone = list.find(r => r.undone), own = !!top && top.status === 'paid' && top.payment === i.id;
    if (!o || o.admin || byId.get(o.uid)?.out === 'skip') continue;
    const got = i.charged ?? i.amount ?? 0, base = { key: 'dispute:' + i.id, kind: 'dispute', people: 1, sum: got, uid: o.uid, ...(top ? { go: { tab: 'users', search: String(o.uid), label: 'Открыть пользователя' } } : { order: undone?.id || o.id, go: order(undone?.id || o.id) }) };
    if (i.state === 'REFUNDED' && (undone || own)) {
      const back = { ...base, level: 3, tone: 'warn', since: i.stateAt || i.checkedAt || i.paidAt, urgent: 'Сегодня' };
      const what = list.length > 1 ? `корзине, первый заказ ${undone?.id}` : `заказу ${undone?.id}`;
      if (top) add({ ...back, title: 'Пополнение вернули, а баланс остался', seen: `Платёжка вернула ${kop(got)} за пополнение ${ref}, а на балансе клиента эти деньги есть.`, next: 'Проверьте баланс клиента и спишите возвращённое.', facts: [['Пополнение', ref], ['Возвращено', kop(got)]] });
      else add({ ...back, title: 'Деньги вернули, а заказ этого не знает', seen: `Платёжка вернула ${kop(got)} по ${what}, а в магазине он ${NOW[undone.status]}.`,
        next: `Откройте заказ и отметьте возврат.${undone.status === 'done' ? '' : ' Товар по нему не выдавайте.'}`, facts: [['Заказ', undone.id], ['Возвращено', kop(got)]] });
      continue;
    }
    if (i.state !== 'PAID' || t - (i.paidAt || i.checkedAt || t) < 5 * MIN || (top ? own : list.some(r => !r.dispute))) continue;
    const came = { ...base, level: 1, tone: 'bad', since: i.paidAt || i.stateAt || i.checkedAt, urgent: 'Сейчас' };
    if (top) add({ ...came, title: 'Баланс оплачен, но не пополнен', seen: `${who(o.uid)}: платёжка получила ${kop(got)} за пополнение ${ref}, а баланс от этого не изменился.`,
      next: 'Сверьте оплату в кабинете cisPay и пополните баланс клиента или верните деньги.', facts: [['Пополнение', ref], ['Получено', kop(got)]] });
    else add({ ...came, title: 'Деньги пришли, а заказ их не учёл',
      seen: `Платёжка получила ${kop(got)} по заказу ${o.id}, а он ${['pending', 'canceled', 'refunded'].includes(o.status) ? NOW[o.status] : 'уже оплачен другим счётом'}.`,
      next: 'Сверьте оплату в кабинете cisPay: выдайте товар или верните деньги.', facts: [['Заказ', o.id], ['Получено', kop(got)]] });
  }

  // Ждут ответа
  for (const w of talk.waiting.filter(w => wide || w.ms > ANSWER_LIMIT)) add({ key: 'support:' + w.thread, kind: 'support', level: 2, tone: 'bad', people: 1, uid: w.uid, thread: w.thread, since: w.since, urgent: 'Сегодня',
    title: 'Ответить в поддержке', seen: `${who(w.uid, w.name)}: сообщение без ответа ${lasted(w.ms)}.${w.failed ? ' Наш ответ не дошёл.' : ''}`, next: w.failed ? 'Откройте диалог и ответьте ещё раз. Не доходит — напишите на почту или в чат на сайте.' : 'Откройте диалог и ответьте. Если вопрос решён, закройте обращение.',
    go: { tab: 'support', search: String(w.thread), label: 'Открыть диалог' }, facts: [['Обращение', '№' + w.thread], ['Ждёт с', mskTime(w.since)]] });
  // Написали первыми, а сообщение не дошло: клиент о нём не знает. Если писали о неоплате, об этом скажет сам случай неоплаты.
  for (const w of talk.lost) if (wide || !byId.get(w.uid)?.lost.some(i => fresh(byId.get(w.uid), i))) add({ key: 'support:' + w.thread, kind: 'support', level: 3, tone: 'warn', people: 1, uid: w.uid, thread: w.thread, since: w.since, urgent: 'Сегодня',
    title: 'Сообщение клиенту не дошло', seen: `${who(w.uid, w.name)}: сообщение от ${mskTime(w.since)} не доставлено.`, next: 'Напишите на почту или в чат на сайте. Если уже неважно, закройте обращение.',
    go: { tab: 'support', search: String(w.thread), label: 'Открыть диалог' }, facts: [['Обращение', '№' + w.thread], ['Не дошло', mskTime(w.since)]] });

  // Оплаты не проходят: счета за 7 дней, которые покупатели открыли
  const week = [];
  for (const [ref, bills] of F.invoices) for (const i of bills) {
    const o = F.orders?.get(ref);
    if (o && !o.admin && !byId.get(o.uid)?.out && (i.openedAt || i.state === 'REFUSED') && t - i.madeAt <= PAY_WINDOW && ['PAID', 'FAILED', 'EXPIRED', 'REFUNDED', 'REFUSED'].includes(i.state)) week.push({ ...i, uid: o.uid });
  }
  const bad = week.filter(i => i.state === 'FAILED' || i.state === 'REFUSED'), off = new Set(bad.map(i => i.uid)).size;
  const stuck = people.flatMap(p => (p.lost || []).filter(i => i.cat === 'failed' && t - i.at <= PAY_WINDOW).map(i => ({ uid: p.id, sum: i.sum }))), left = new Set(stuck.map(i => i.uid)).size;
  if (off >= 3 && bad.length / week.length >= 0.3) add({ key: 'payfail', kind: 'payfail', level: 3, tone: 'warn', people: off, sum: sum(stuck, i => i.sum * 100), since: Math.min(...bad.map(i => i.madeAt)), last: Math.max(...bad.map(i => i.stateAt || i.madeAt)), urgent: 'Сегодня',
    title: 'Платёжка закрывает счета с ошибкой', seen: `За 7 дней открыли ${ru(week.length, 'счёт', 'счёта', 'счетов')}, с ошибкой закрылись ${num(bad.length)}. Это ${persons(off)}${left ? `, ${left >= off ? 'никто из них не купил' : `${num(left)} из них так и не ${left % 10 === 1 && left % 100 !== 11 ? 'купил' : 'купили'}`}` : ''}.`,
    sure: ['Ошибки — точно, причина неизвестна', 'warn'], next: 'Спросите поддержку cisPay о причине и попросите коды отказа.', go: { view: 'unpaid', filter: 'failed', label: 'Кто не смог оплатить' },
    facts: [['Открытых счетов', num(week.length)], ['С ошибкой', num(bad.length)], ['Людей', num(off)], ['Не купили на сумму', kop(sum(stuck, i => i.sum * 100))], ['Номера счетов', bad.map(i => i.id).join(', ')]] });
  for (const i of issues.filter(x => x.kind === 'supdown')) add({ key: 'supdown:' + i.supplier, kind: 'supdown', level: 3, tone: 'bad', since: i.since, urgent: 'Сегодня', title: `Не отвечает поставщик ${i.info.name}`,
    seen: `Нет ответа ${lasted(t - i.since)}. Его цены и остатки на сайте не обновляются.`, next: 'Проверьте кабинет поставщика и ключ доступа.', go: { tab: 'health', label: 'Открыть «Внимание»' }, facts: [['Поставщик', i.info.name], ['Не отвечает с', mskTime(i.since)]] });

  // Продаём в минус по текущим ценам
  const loss = issues.filter(x => x.kind === 'loss').sort((a, b) => a.info.profitRub - b.info.profitRub), lot = i => `${i.info.gameName}, ${i.info.title}`;
  if (loss.length) add({ key: 'loss', kind: 'loss', level: 4, tone: 'warn', since: Math.min(...loss.map(i => i.since)), urgent: 'Сегодня', due: 1,
    title: `${ru(loss.length, 'товар продаётся', 'товара продаются', 'товаров продаются')} в минус`, seen: `При текущей закупке: ${some(loss.map(i => `${lot(i)} — ${kop(i.info.profitRub * 100)} с продажи`))}.`,
    next: 'Поднимите цену или выберите другого поставщика.', go: { tab: 'suppliers', filter: 'loss', label: 'Показать товары' }, facts: loss.slice(0, 5).map(i => [lot(i), kop(i.info.profitRub * 100)]) });

  // Не оплатили. hold — уже написали и ждём ответа; разговор относится только к попыткам до него, и не дошедшее сообщение разговором не считаем.
  for (const p of people) for (const i of (wide ? p.intents : p.lost) || []) {
    if (!(wide ? LOST.has(i.cat) || i.cat === 'check' : fresh(p, i))) continue;
    const ways = waysOf(p, telegram), last = mskDay(i.at + RETURN_DAYS * DAY) === today; // сегодня последний день, когда есть смысл спрашивать
    add({ key: i.key, kind: 'unpaid', level: 5, hold: p.stage === 'wait' && i.at <= p.touched && !p.unsent, people: 1, sum: i.sum * 100, uid: p.id, order: i.order, orders: i.orders, since: i.at, urgent: last ? 'Сегодня' : 'До завтра', due: last ? 0 : 1, go: { view: 'unpaid', key: i.key, label: 'Показать попытки' },
      title: i.cat === 'check' ? 'Сверить неоплаченный заказ' : i.cat === 'failed' ? 'Помочь с оплатой' : 'Узнать, что помешало оплатить',
      seen: `${who(p.id)}: «${i.title}» на ${kop(i.sum * 100)}${i.tries.length > 1 ? `, ${ru(i.tries.length, 'попытка', 'попытки', 'попыток')}` : ''}. ${CATS[i.cat]}.${p.unsent ? ' Наше сообщение не дошло.' : ''}`,
      sure: [i.cat === 'failed' ? 'Ошибка — точно, причина неизвестна' : 'Причина неизвестна', 'warn'], next: `${i.cat === 'check' ? i.why + '. Уточните, нужна ли ещё покупка.' : i.state === 'IN_PROGRESS' ? 'Платёж ещё обрабатывается: дождитесь ответа платёжки, потом пишите.' : 'Спросите, что помешало.'} Связь: ${ways.join(', ') || 'нет'}.`,
      facts: [['Товар', i.title], ['Сумма', kop(i.sum * 100)], ['Попыток', num(i.tries.length)], ['Последний шаг', i.stepText], ['Последняя попытка', mskTime(i.at)]] });
  }
  for (const p of people) if (!p.out && p.nextOn && p.nextOn <= today && !['closed', 'quiet', 'skip'].includes(p.stage)) add({ key: 'contact:' + p.id, kind: 'contact', level: 6, people: 1, uid: p.id, urgent: 'Сегодня',
    since: Date.parse(p.nextOn) - 3 * HOUR, title: 'Связаться, как договаривались', seen: `${who(p.id)}: день связи — ${p.nextOn.slice(8)}.${p.nextOn.slice(5, 7)}.`, next: 'Откройте клиента и напишите ему.', go: { view: 'client', id: p.id, label: 'Открыть клиента' } });
  return out.sort((a, b) => a.level - b.level || (b.risk ? 1 : 0) - (a.risk ? 1 : 0) || (a.level === 5 ? b.sum - a.sum : a.since - b.since));
}
