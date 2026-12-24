// «Что проверить, чтобы продавать больше»: гипотезы по показателям за 30 дней. Срочное сюда не входит — оно в очереди случаев (crm-cases.mjs).
// Правило называет только то, что видно в данных: сколько людей, сколько денег, с чем сравнили и чего мы не знаем. Нет повода — молчит.
// Деньги — в копейках. По одной-двум продажам расти не советуем: такая прибыль могла быть случайной.
import { form, kop, lasted, num, persons, ru, some, sum } from './crm-text.mjs';

const HOUR = 3600e3;
const PAGE_MIN = 30;        // меньше людей на странице — судить о ней рано
const GROW_MIN = 25, GROW_BUYS = 3;
const ADS_MIN = 300_00;
const DIRECT_ADS = 'Яндекс Директ';

export { lasted };
// Вероятность увидеть не больше k заказов, если в среднем их должно быть mean (распределение Пуассона).
export function atMost(k, mean) {
  let term = Math.exp(-mean), all = term;
  for (let i = 1; i <= k; i++) all += term *= mean / i;
  return all;
}
// Страницы, где заказывают заметно реже, чем на остальных: вероятность такого совпадения ниже 10%.
export function weakPages(pages, games, month) {
  const seen = [...pages].filter(([id]) => games.has(id)).map(([id, v]) => ({ id, ...v, ordered: month.games.get(id)?.ordered || 0 }));
  const all = { people: sum(seen, x => x.people), ordered: sum(seen, x => x.ordered) };
  return { seen, all, weak: seen.flatMap(x => {
    const others = all.people - x.people;
    if (x.people < PAGE_MIN || others < PAGE_MIN) return [];
    const expect = x.people * (all.ordered - x.ordered) / others;
    return atMost(x.ordered, expect) < 0.1 ? [{ ...x, expect }] : [];
  }) };
}

export function focusList({ people, month, visits, pages, games, spend, week, before, answers, issues = [], stock = null, event = null, methods = [], requests = [] }) {
  const out = [];
  const add = (key, weight, tag, title, seen, next, x = {}) => out.push({ key, kind: 'idea', level: 7, weight, tag, tone: '', title, seen, next, people: 0, sum: null, sure: ['Предположение', 'warn'], facts: [], urgent: 'Не срочно', due: 7, ...x, go: [].concat(x.go || []) });
  const clients = people.filter(p => !p.out), nameOf = id => games.get(id)?.name || id;
  const show = segment => ({ view: 'clients', segment, label: 'Показать клиентов' });

  if (month.ordered >= 8 && month.paid / month.ordered < 0.6) add('payment', 75, 'Оплата', 'Поднять долю оплат',
    `За 30 дней заказ оформили ${persons(month.ordered)}, заплатили ${num(month.paid)}. ${!month.lost.people ? '' : month.lost.unread ? `О счетах ${num(month.lost.unread)} из ${num(month.lost.people)} остальных платёжка ещё не ответила.` : `Из остальных страницу оплаты открыли ${num(month.lost.opened)} из ${num(month.lost.people)}.`}`.trim(),
    month.lost.people >= 3 && !month.lost.opened && !month.lost.unread ? 'Оформите заказ сами и проверьте, открывается ли страница оплаты.' : methods.length === 1 ? `Оплатить можно только одним способом: ${methods[0]}. Проверьте, поможет ли второй, например карта.` : 'Пройдите оплату сами с телефона: сколько шагов и какая комиссия.',
    { people: month.lost.people, sum: month.lost.sum, sure: ['Цифры точные, причина неизвестна', 'warn'], go: { view: 'unpaid', label: 'Кто не оплатил' } });
  const direct = month.sources.get(DIRECT_ADS);
  if (spend >= ADS_MIN && (direct?.result || 0) < spend) add('ads', 74, 'Реклама', 'Реклама обходится дороже, чем приносит',
    `За 30 дней потратили ${kop(spend)}, а заказы из Директа дали ${kop(direct?.result || 0)} до рекламы.`, 'Оставьте показы на страницах, где покупают, остальные отключите.',
    { sum: spend - (direct?.result || 0), people: direct?.buyers || 0, sure: ['Цифры точные', 'ok'], go: { anchor: 'crmSources', label: 'К источникам' } });
  if (before?.people >= 50 && week && week.people < before.people * 0.7) add('drop', 72, 'Посещения', 'Людей на сайте стало меньше',
    `За последние 7 полных дней зашли ${persons(week.people)}, за 7 дней до этого — ${num(before.people)}.`, 'Проверьте, идёт ли реклама и не кончились ли деньги на её счёте.',
    { people: before.people - week.people, sure: ['Цифры точные, причина неизвестна', 'warn'], go: { anchor: 'crmSources', label: 'К источникам' } });

  const { seen, all, weak } = weakPages(pages, games, month);
  for (const x of weak) add('page:' + x.id, 70, 'Страница', x.ordered ? `${nameOf(x.id)}: мало заказов` : `${nameOf(x.id)}: смотрят, но не заказывают`,
    `За 30 дней страницу открыли ${persons(x.people)}, заказ оформили ${x.ordered ? num(x.ordered) : 'ноль'}. Если бы заказывали как на остальных страницах, было бы около ${num(x.expect)}.`,
    'Откройте разбор страницы: там устройства, последний измеренный шаг и готовый тест.',
    { people: x.people, sure: ['Разница неслучайная, причина неизвестна', 'warn'], go: { view: 'page', id: x.id, label: 'Разобрать страницу' } });
  const gone = issues.filter(i => i.kind === 'nostock').sort((a, b) => (b.info.w || 0) - (a.info.w || 0));
  if (gone.length) add('nostock', 55, 'Наличие', `Вернуть в продажу ${ru(gone.length, 'товар', 'товара', 'товаров')}`,
    `Нет ни у одного поставщика: ${some(gone.map(i => `${i.info.gameName}, ${i.info.title}`))}.`, 'Найдите другого поставщика или уберите товар с сайта.', { sure: ['Точно', 'ok'], go: { tab: 'health', label: 'Открыть «Внимание»' } });
  if (stock?.total) add('stock', 50, 'Спрос', `${ru(stock.total, 'человек ждёт', 'человека ждут', 'человек ждут')} поступления`,
    `${some(stock.items.map(i => `${i.name} — ${i.people}`))}.`, 'Покупатели уже есть, осталось найти поставщика.', { people: stock.total, sure: ['Точно', 'ok'], go: { tab: 'stock', label: 'Показать список' } });
  const done = clients.filter(p => p.buys.some(b => b.lines.some(l => l.status === 'done')));
  if (done.length >= 3 && !clients.some(p => p.reviews)) add('reviews', 48, 'Доверие', 'Собрать первые отзывы',
    `Купили ${persons(done.length)}, отзывов на сайте нет.`, 'Попросите покупателей оценить заказ в «Моих покупках».', { people: done.length, sure: ['Точно, влияние на продажи — предположение', 'warn'], go: show('noreview') });
  if (event?.on && !event.members) {
    const got = clients.filter(p => p.buys.some(b => b.paidAt >= event.from));
    if (got.length >= 2) add('event', 46, 'Ивент', 'Рассказать покупателям про ивент',
      `С начала ивента купили ${persons(got.length)}, участвовать не начал никто.`, 'Подарки за эти покупки ждут. Ивент открывается, как только привязан Telegram: достаточно отправить боту команду /start с сайта и подтвердить свой профиль.', { people: got.length, sure: ['Точно', 'ok'], go: [{ tab: 'winter', label: 'Открыть ивент' }, show('once')] });
  }
  if (answers.n >= 5 && answers.median > 2 * HOUR) add('answers', 45, 'Поддержка', 'Отвечать в поддержке быстрее',
    `Обычно ответ приходит через ${lasted(answers.median)}.`, 'Проверьте, видит ли дежурный админ новые обращения.', { sure: ['Точно', 'ok'], go: { tab: 'support', label: 'Открыть поддержку' } });
  const idle = clients.filter(p => p.idle && !['quiet', 'closed'].includes(p.stage));
  if (idle.length >= 3) add('idle', 40, 'Продажи', 'Напомнить о себе прежним покупателям',
    `Больше 30 дней не покупали ${persons(idle.length)}. Раньше они заплатили ${kop(sum(idle, p => sum(p.buys, b => b.sum * 100)))}.`, 'Напишите нескольким и посмотрите, сколько вернётся.', { people: idle.length, go: show('idle') });
  if (visits?.people >= 100) {
    const [group, top] = [...visits.sources].reduce((a, b) => a[1].visits >= b[1].visits ? a : b), share = top.visits / visits.visits;
    if (share >= 0.8) add('source', 35, 'Реклама', 'Найти второй источник покупателей',
      `${Math.round(share * 100)}% посещений даёт ${group}. Если он остановится, остановятся и продажи.`, 'Ближе всего поиск, Telegram-канал и ссылки блогеров.', { people: top.people, sure: ['Цифры точные', 'ok'], go: { anchor: 'crmSources', label: 'К источникам' } });
  }

  // Рост: только там, где уже несколько покупок у разных людей.
  const earned = seen.map(x => { const g = month.games.get(x.id); return { ...x, result: g?.result || 0, buys: g?.buys || 0, buyers: g?.buyers || 0 }; });
  const average = all.people ? sum(earned, x => x.result) / all.people * 100 : 0;
  const best = earned.filter(x => x.people >= GROW_MIN && x.buys >= GROW_BUYS && x.buyers > 1 && x.result > 0).sort((a, b) => b.result / b.people - a.result / a.people)[0];
  if (best && average > 0 && best.result / best.people * 100 >= 2 * average) add('grow:' + best.id, 65, 'Рост', `Усилить ${nameOf(best.id)}`,
    `${persons(best.people)} на странице, ${ru(best.buys, 'покупка', 'покупки', 'покупок')}, ${kop(best.result)} до рекламы. На каждые 100 человек — ${kop(best.result / best.people * 100)}, в среднем по играм ${kop(average)}.`,
    'Добавьте немного показов в рекламе и сравните через неделю.', { tone: 'ok', people: best.people, sum: best.result, sure: [`По ${ru(best.buys, 'покупке', 'покупкам', 'покупкам')}: выборка маленькая`, 'warn'], go: games.get(best.id).path ? { url: games.get(best.id).path, label: 'Открыть страницу' } : [] });
  const buyers = clients.filter(p => p.buys.length), again = buyers.filter(p => p.buys.length > 1).length;
  if (buyers.length >= 10 && again / buyers.length < 0.15) add('repeat', 42, 'Рост', 'Возвращать покупателей за второй покупкой',
    `Снова ${form(again, 'купил', 'купили', 'купили')} ${num(again)} из ${num(buyers.length)}.`, 'Через неделю после покупки напишите клиенту или дайте промокод.', { people: buyers.length - again, go: show('once') });
  for (const r of requests.filter(x => x.people >= 2).slice(0, 2)) add('request:' + r.key, 30, 'Рост', `Добавить ${r.name}`,
    `За 30 дней об этой игре спросили ${persons(r.people)}.`, 'Проверьте, есть ли она у поставщиков.', { people: r.people, sure: ['Точно', 'ok'], go: { tab: 'requests', label: 'Показать запросы' } });
  return out.sort((a, b) => b.weight - a.weight).map(({ weight, ...x }) => x);
}
