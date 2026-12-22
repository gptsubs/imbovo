// Посещения из Яндекс Метрики для CRM: сколько людей зашло, откуда и на какие страницы. Только чтение.
// Роботов счётчик отсеивает сам. Ключ общий с отправкой оплат, поэтому ответы держим в памяти
// и задаём не больше двух вопросов сразу.
import fs from 'node:fs';

const PARALLEL = 2;
const FRESH = 10 * 60e3;      // период ещё идёт — числа меняются
const PAST = 6 * 3600e3;      // период закончился
const RETRY = 60e3;           // Метрика не ответила — столько не спрашиваем снова
const NO_SOURCE = 'Прямой заход или нет данных';
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
// Возврат с оплаты и входа через соцсети — не новый источник (так же считает metrika.js). Вебмастер — наша работа.
const SERVICE = /(^|\.)(cispay\.[a-z]+|yookassa\.ru|yoomoney\.ru|nspk\.ru|oauth\.telegram\.org|accounts\.google\.[a-z.]+|oauth\.yandex\.[a-z]+|passport\.yandex\.[a-z]+|(webmaster|metrika|direct)\.yandex\.[a-z]+)$/i;

// Название источника — то же, что у регистраций и заказов (srcGroup в server.js): люди и покупки встают в одну строку.
export function visitGroup(kind, engine, byHost) {
  const name = String(engine || '').trim();
  if (kind === 'ad') return /директ/i.test(name) ? 'Яндекс Директ' : `Реклама: ${name || 'не определена'}`;
  if (kind === 'organic') return /^яндекс/i.test(name) ? 'Поиск Яндекса' : /^google/i.test(name) ? 'Google' : 'Другие поисковики';
  if (kind === 'direct' || kind === 'internal' || !name || SERVICE.test(name)) return NO_SOURCE;
  if (HOST.test(name)) return byHost(name.toLowerCase());
  return /telegram/i.test(name) ? 'Telegram' : name;
}

export function createVisits({ id, token, api, byHost, get = fetch, now = Date.now }) {
  const on = !!(id && token);
  const cache = new Map(); // вопрос → { at, till, data, error, wait }
  let active = 0;
  const line = [];
  const enter = () => active < PARALLEL ? (active++, Promise.resolve()) : new Promise(go => line.push(go));
  const leave = () => { const next = line.shift(); if (next) next(); else active--; };

  async function ask(params) {
    await enter();
    try {
      const r = await get(`${api}/stat/v1/data?${new URLSearchParams({ ids: id, accuracy: 'full', lang: 'ru', ...params })}`,
        { headers: { Authorization: 'OAuth ' + token }, signal: AbortSignal.timeout(20e3) });
      const d = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(d?.data)) throw new Error(`Метрика ответила ${r.status}`);
      return d;
    } catch (e) {
      throw new Error(e.name === 'TimeoutError' ? 'Метрика не ответила за 20 секунд' : /^Метрика/.test(e.message) ? e.message : 'Нет связи с Метрикой');
    } finally { leave(); }
  }
  const total = (d, i) => Math.round(d.totals?.[i] || 0);

  // range: { from, to } — дни включительно по Москве; before — до какого времени последнего дня считать (сравнение с неполным днём);
  // short — только общее число, без источников и страниц.
  async function load({ from, to, before, short }) {
    const base = { date1: from, date2: to };
    const until = field => before ? { filters: `${field}<'${before}'` } : {};
    if (short) {
      const d = await ask({ ...base, metrics: 'ym:s:visits,ym:s:users', ...until('ym:s:dateTime') });
      return { visits: total(d, 0), people: total(d, 1) };
    }
    const [src, pages, entry] = await Promise.all([
      ask({ ...base, dimensions: 'ym:s:lastsignTrafficSource,ym:s:lastsignSourceEngine', metrics: 'ym:s:visits,ym:s:users', limit: 200, ...until('ym:s:dateTime') }),
      ask({ ...base, dimensions: 'ym:pv:URLPath', metrics: 'ym:pv:users', limit: 500, ...until('ym:pv:dateTime') }),
      ask({ ...base, dimensions: 'ym:s:startURLPath', metrics: 'ym:s:visits,ym:s:bounceRate,ym:s:avgVisitDurationSeconds', limit: 200, ...until('ym:s:dateTime') }),
    ]);
    const sources = new Map();
    for (const r of src.data) {
      const g = visitGroup(r.dimensions[0]?.id, r.dimensions[1]?.name, byHost);
      const x = sources.get(g) || { visits: 0, people: 0 };
      sources.set(g, { visits: x.visits + r.metrics[0], people: x.people + r.metrics[1] });
    }
    return {
      visits: total(src, 0), people: total(src, 1), sources,
      pages: new Map(pages.data.map(r => [r.dimensions[0].name, r.metrics[0]])),
      entry: new Map(entry.data.map(r => [r.dimensions[0].name, { visits: r.metrics[0], bounce: r.metrics[1], seconds: r.metrics[2] }])),
    };
  }

  const keyOf = r => [r.from, r.to, r.before || '', r.short ? 1 : ''].join('|');
  // Сегодня по Москве: закончился ли период, решаем по нему.
  const today = () => new Date(now() + 3 * 3600e3).toISOString().slice(0, 10);
  function read(range) {
    const key = keyOf(range), c = cache.get(key);
    if (c?.wait) return c.wait;
    if (c && c.till > now()) return c.error ? Promise.reject(c.error) : Promise.resolve(c.data);
    const wait = load(range).then(
      data => { cache.set(key, { at: now(), till: now() + (range.to < today() ? PAST : FRESH), data }); return data; },
      error => { cache.set(key, { at: c?.at || 0, till: now() + RETRY, data: c?.data, error }); throw error; });
    cache.set(key, { ...c, wait });
    if (cache.size > 300) for (const [k, v] of cache) { if (!v.wait && v.till < now()) cache.delete(k); }
    return wait;
  }
  // Что известно прямо сейчас, без запроса: последний ответ (даже устаревший), ошибка и пора ли спросить заново.
  function peek(range) {
    const c = cache.get(keyOf(range)), stale = !c || !!c.wait || c.till <= now();
    return { data: c?.data || null, error: stale ? null : c.error?.message || null, stale };
  }
  return { on, read, peek };
}

// Расход на рекламу, ₽ с НДС. Файл по дням пишет отдельный таймер (scripts/ads-spend.mjs): ключ Директа сайту не нужен.
// Файла нет — расхода в CRM просто не видно.
export function createSpend(file) {
  let seen = '', data = null;
  return (from, to) => {
    try {
      const st = fs.statSync(file), mark = st.mtimeMs + ':' + st.size;
      if (mark !== seen) { data = JSON.parse(fs.readFileSync(file, 'utf8')); seen = mark; }
    } catch { data = null; seen = ''; }
    if (!data?.days) return null;
    const cost = Object.entries(data.days).reduce((n, [day, x]) => day >= from && day <= to ? n + (Number(x.cost) || 0) : n, 0);
    return { sum: Math.round(cost), at: data.at || null };
  };
}
