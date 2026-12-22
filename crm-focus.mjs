// «На что сделать упор»: правила, которые смотрят на показатели за 30 дней и называют, чем заняться в первую очередь.
// Каждое правило говорит только то, что видно в данных: сколько людей, сколько денег, с чем сравнили. Нет повода — молчит.
// Порядок — по весу: сначала то, где люди или деньги ждут прямо сейчас, потом потери, потом рост.
const HOUR = 3600e3, DAY = 864e5;
const PAGE_MIN = 30;        // меньше людей на странице — судить о ней рано
const GROW_MIN = 25;
const DIRECT = 'Яндекс Директ';

const num = n => Math.round(n).toLocaleString('ru-RU');
const rub = n => (n < 0 ? '−' : '') + num(Math.abs(n)) + '\u00a0₽';
const form = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };
const ru = (n, one, few, many) => `${num(n)} ${form(n, one, few, many)}`;
const persons = n => ru(n, 'человек', 'человека', 'человек');
export function lasted(ms) {
  const m = Math.max(1, Math.round(ms / 60e3));
  return m < 60 ? ru(m, 'минуту', 'минуты', 'минут') : m < 48 * 60 ? ru(Math.round(m / 60), 'час', 'часа', 'часов') : ru(Math.floor(m / 1440), 'день', 'дня', 'дней');
}
const ms = s => Date.parse(String(s).replace(' ', 'T') + 'Z');
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const some = (list, n = 3) => list.slice(0, n).join(', ') + (list.length > n ? ` и ещё ${list.length - n}` : '');
// Вероятность увидеть не больше k заказов, если в среднем их должно быть mean (распределение Пуассона).
export function atMost(k, mean) {
  let term = Math.exp(-mean), all = term;
  for (let i = 1; i <= k; i++) all += term *= mean / i;
  return all;
}

// from7 — начало периода «7 дней», как в полосе над карточками: число в подсказке сходится с показателем «Не оплатили».
export function focusList({ people, month, visits, pages, games, spend, week, before, answers, today, now, from7 = now - 7 * DAY,
  orders = [], support = [], issues = [], stock = null, event = null, methods = [], requests = [] }) {
  const out = [];
  const add = (key, weight, tag, tone, title, why, how, go) => out.push({ key, weight, tag, tone, title, why, how: how || '', go: [].concat(go || []) });
  const clients = people.filter(p => !p.out);
  const nameOf = id => games.get(id)?.name || id;
  const show = segment => ({ view: 'clients', segment, label: 'Показать клиентов' });

  // ── Ждут прямо сейчас ──
  if (orders.length) {
    const old = orders.reduce((a, b) => a.createdAt < b.createdAt ? a : b);
    add('orders', 100, 'Срочно', 'bad', `Выдать ${ru(orders.length, 'оплаченный заказ', 'оплаченных заказа', 'оплаченных заказов')}`,
      `${orders.length > 1 ? 'Дольше всех ждёт' : 'Ждёт'} ${old.title} — ${lasted(now - ms(old.createdAt))}.`, '', { tab: 'orders', status: 'queue', label: 'Открыть заказы' });
  }
  if (support.length) {
    const wait = lasted(now - Math.min(...support.map(s => ms(s.since))));
    add('support', 95, 'Срочно', 'bad', 'Ответить в поддержке',
      support.length > 1 ? `Ждут ответа ${persons(support.length)}, дольше всех — ${wait}.` : `Клиент ждёт ответа ${wait}.`, '', { tab: 'support', filter: 'waiting', label: 'Открыть переписку' });
  }
  const call = clients.filter(p => p.nextOn && p.nextOn <= today && !['closed', 'quiet'].includes(p.stage));
  if (call.length) add('contacts', 90, 'Срочно', 'bad', 'Связаться с теми, с кем договорились',
    `Срок подошёл: ${some(call.map(p => p.name || '#' + p.id))}.`, '', show('due'));
  for (const i of issues.filter(x => x.kind === 'supdown')) add('supdown:' + i.supplier, 88, 'Срочно', 'bad', `Проверить поставщика ${i.info.name}`,
    `Не отвечает уже ${lasted(now - ms(i.since))}. Его цены и остатки на сайте не обновляются.`, '', { tab: 'health', label: 'Открыть «Внимание»' });

  // ── Где теряем ──
  const left = clients.filter(p => p.drop && p.drop.at >= from7 && ['', 'work'].includes(p.stage));
  if (left.length) {
    const top = left.reduce((a, b) => a.drop.sum >= b.drop.sum ? a : b).drop, tg = left.filter(p => p.tg).length;
    add('unpaid', 80, 'Продажи', '', 'Вернуть тех, кто не оплатил',
      `За 7 дней заказ ${form(left.length, 'бросил', 'бросили', 'бросили')} ${persons(left.length)} на ${rub(sum(left, p => p.drop.sum))}. Самый крупный — ${top.lines[0].title}, ${rub(top.sum)}.`,
      `Спросите, что помешало. ${tg === left.length ? 'Всем можно написать в Telegram.' : tg ? `В Telegram можно написать ${num(tg)}, остальным — на почту или в чат на сайте.` : 'Telegram никто не привязал: пишите на почту или в чат на сайте.'}`, show('unpaid'));
  }
  if (month.ordered >= 8 && month.buyers / month.ordered < 0.6) {
    const { lost, lostOpened: opened } = month, at = lost ? ` Из ${num(lost)} не заплативших ${opened ? `${num(opened)} ${form(opened, 'дошёл до страницы оплаты и ушёл', 'дошли до страницы оплаты и ушли', 'дошли до страницы оплаты и ушли')} с неё` : 'до страницы оплаты не дошёл никто'}.` : '';
    add('payment', 75, 'Оплата', '', 'Поднять долю оплат',
      `За 30 дней оформили заказ ${persons(month.ordered)}, заплатили ${num(month.buyers)}.${at}`,
      lost >= 3 && !opened ? 'Оформите заказ сами и проверьте, открывается ли страница оплаты.' : methods.length === 1 ? `Оплатить можно только одним способом: ${methods[0]}. Подключите второй, например карту.` : 'Пройдите оплату сами с телефона: сколько шагов и какая комиссия.', { ...show('unpaid'), label: 'Кто не оплатил' });
  }
  const direct = month.sources.get(DIRECT);
  if (spend >= 300 && (direct?.profit || 0) < spend) add('ads', 74, 'Реклама', '', 'Реклама обходится дороже, чем приносит',
    `За 30 дней потратили ${rub(spend)}, а покупатели из Директа принесли ${rub(direct?.profit || 0)} прибыли.`,
    'Оставьте показы на страницах, где покупают, остальные отключите.', { anchor: 'crmSources', label: 'К источникам' });
  if (before?.people >= 50 && week && week.people < before.people * 0.7) add('drop', 72, 'Посещения', '', 'Людей на сайте стало меньше',
    `За последние 7 дней зашли ${persons(week.people)}, за 7 дней до этого — ${num(before.people)}.`,
    'Проверьте, идёт ли реклама и не кончились ли деньги на её счёте.', { anchor: 'crmSources', label: 'К источникам' });

  // Страница, где заказывают заметно реже, чем на остальных. Разница должна быть неслучайной: вероятность такого совпадения ниже 10%.
  const seen = [...pages].filter(([id]) => games.has(id)).map(([id, v]) => ({ id, ...v, ordered: month.games.get(id)?.ordered.size || 0 }));
  const total = { people: sum(seen, x => x.people), ordered: sum(seen, x => x.ordered) };
  for (const x of seen) {
    const others = total.people - x.people;
    if (x.people < PAGE_MIN || others < PAGE_MIN) continue;
    const expect = x.people * (total.ordered - x.ordered) / others;
    if (atMost(x.ordered, expect) >= 0.1) continue;
    add('page:' + x.id, 70, 'Страница', '', x.ordered ? `${nameOf(x.id)}: мало заказов` : `${nameOf(x.id)}: смотрят, но не заказывают`,
      `За 30 дней страницу открыли ${persons(x.people)}, заказ оформили ${x.ordered ? num(x.ordered) : 'ноль'}. Если бы заказывали как на остальных страницах, было бы около ${num(expect)}.${x.seconds ? ` В среднем там проводят ${num(x.seconds)} с.` : ''}`,
      'Сравните цены с конкурентами и проверьте первый экран с телефона. До правок не добавляйте сюда рекламу.',
      [...(games.get(x.id).path ? [{ url: games.get(x.id).path, label: 'Открыть страницу' }] : []), { tab: 'catalog', search: nameOf(x.id), label: 'Цены' }]);
  }
  const loss = issues.filter(i => i.kind === 'loss'), minus = month.minus;
  if (loss.length) add('loss', 60, 'Цены', '', `Поднять цены: ${ru(loss.length, 'товар продаётся', 'товара продаются', 'товаров продаются')} в минус`,
    `${some(loss.map(i => `${i.info.gameName}: ${i.info.title} (${rub(i.info.profitRub)})`))}.`, 'Поднимите цену или выберите другого поставщика.', { tab: 'suppliers', filter: 'loss', label: 'Показать товары' });
  else if (minus.length) add('minus', 60, 'Цены', '', 'Проверить цены: продавали в минус',
    `${some(minus.map(l => `${l.title} (${rub(l.profit)})`))}.`, 'Сейчас таких цен на сайте нет, но убедитесь, что закупка снова не подорожала.', { tab: 'suppliers', search: nameOf(minus[0].game), label: 'Цены поставщиков' });
  const gone = issues.filter(i => i.kind === 'nostock').sort((a, b) => (b.info.w || 0) - (a.info.w || 0));
  if (gone.length) add('nostock', 55, 'Наличие', '', `Вернуть в продажу ${ru(gone.length, 'товар', 'товара', 'товаров')}`,
    `Нет ни у одного поставщика: ${some(gone.map(i => `${i.info.gameName}: ${i.info.title}`))}.`, '', { tab: 'health', label: 'Открыть «Внимание»' });
  if (stock?.total) add('stock', 50, 'Спрос', '', `${ru(stock.total, 'человек ждёт', 'человека ждут', 'человек ждут')} поступления`,
    `${some(stock.items.map(i => `${i.name} — ${i.people}`))}.`, 'Покупатели уже есть, осталось найти поставщика.', { tab: 'stock', label: 'Показать список' });
  const done = clients.filter(p => p.buys.some(b => b.lines.some(l => l.status === 'done')));
  if (done.length >= 3 && !clients.some(p => p.reviews)) add('reviews', 48, 'Доверие', '', 'Собрать первые отзывы',
    `Купили ${persons(done.length)}, отзывов на сайте нет.`, 'Попросите покупателей оценить заказ в «Моих покупках».', show('noreview'));
  if (event?.on && !event.members) {
    const got = clients.filter(p => p.buys.some(b => b.at >= event.from));
    if (got.length >= 2) add('event', 46, 'Ивент', '', 'Рассказать покупателям про ивент',
      `С начала ивента купили ${persons(got.length)}, участвовать не начал никто.`, 'Подарки за эти покупки ждут: нужно привязать Telegram и вступить.', [{ tab: 'winter', label: 'Открыть ивент' }, show('once')]);
  }
  if (answers.n >= 5 && answers.median > 2 * HOUR) add('answers', 45, 'Поддержка', '', 'Отвечать в поддержке быстрее',
    `Обычно клиент ждёт ответа ${lasted(answers.median)}.`, '', { tab: 'support', label: 'Открыть поддержку' });
  const idle = clients.filter(p => p.idle && !['quiet', 'closed'].includes(p.stage));
  if (idle.length >= 3) add('idle', 40, 'Продажи', '', 'Напомнить о себе прежним покупателям',
    `Больше 30 дней не покупали ${persons(idle.length)}. Раньше они потратили ${rub(sum(idle, p => sum(p.buys, b => b.sum)))}.`, '', show('idle'));
  if (visits?.people >= 100) {
    const [group, top] = [...visits.sources].reduce((a, b) => a[1].visits >= b[1].visits ? a : b), share = top.visits / visits.visits;
    if (share >= 0.8) add('source', 35, 'Реклама', '', 'Найти второй источник покупателей',
      `${Math.round(share * 100)}% посещений даёт ${group}. Если он остановится, остановятся и продажи.`, 'Ближе всего поиск, Telegram-канал и ссылки блогеров.', { anchor: 'crmSources', label: 'К источникам' });
  }

  // ── Где растём ──
  const earned = seen.map(x => ({ ...x, profit: month.games.get(x.id)?.profit || 0, buys: month.games.get(x.id)?.buys || 0 }));
  const average = total.people ? sum(earned, x => x.profit) / total.people * 100 : 0;
  const best = earned.filter(x => x.people >= GROW_MIN && x.buys && x.profit > 0).sort((a, b) => b.profit / b.people - a.profit / a.people)[0];
  if (best && average > 0 && best.profit / best.people * 100 >= 2 * average) add('grow:' + best.id, 65, 'Рост', 'ok', `Усилить ${nameOf(best.id)}`,
    `${persons(best.people)} на странице, ${rub(best.profit)} прибыли. На каждые 100 человек — ${rub(best.profit / best.people * 100)}, в среднем по играм ${rub(average)}.`,
    best.buys < 3 ? `Пока это ${ru(best.buys, 'покупка', 'покупки', 'покупок')}, поэтому сначала проверьте на небольшом бюджете рекламы.` : 'Добавьте показов в рекламе и поднимите игру на главной.',
    games.get(best.id).path ? { url: games.get(best.id).path, label: 'Открыть страницу' } : null);
  const buyers = clients.filter(p => p.buys.length), again = buyers.filter(p => p.buys.length > 1).length;
  if (buyers.length >= 10 && again / buyers.length < 0.15) add('repeat', 42, 'Рост', 'ok', 'Возвращать покупателей за второй покупкой',
    `Купили снова ${num(again)} из ${num(buyers.length)}.`, 'Через неделю после покупки напишите клиенту или дайте промокод.', show('once'));
  for (const r of requests.filter(x => x.people >= 2).slice(0, 2)) add('request:' + r.key, 30, 'Рост', 'ok', `Добавить ${r.name}`,
    `За 30 дней об этой игре спросили ${persons(r.people)}.`, '', { tab: 'requests', label: 'Показать запросы' });

  return out.sort((a, b) => b.weight - a.weight).map(({ weight, ...x }) => x);
}
