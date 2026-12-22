// Посещения из Яндекс Метрики для CRM: сколько людей зашло, откуда и на какие страницы. Только чтение.
// Роботов счётчик отсеивает сам. Ключ общий с отправкой оплат, поэтому ответы держим в памяти
// и задаём не больше двух вопросов сразу.
import fs from 'node:fs';

const PARALLEL = 2;
const FRESH = 10 * 60e3;      // период ещё идёт — числа меняются
const PAST = 6 * 3600e3;      // период закончился
const RETRY = 60e3;           // Метрика не ответила — столько не спрашиваем снова
export const DIRECT = 'Прямой заход', UNKNOWN = 'Источник неизвестен', SERVICE = 'Служебные переходы';
const LIMIT = 100000;         // столько строк Метрика отдаёт за один вопрос
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
// Возврат с оплаты и входа через соцсети — не новый источник (так же считает metrika.js). Вебмастер — наша работа.
const OURS = /(^|\.)(cispay\.[a-z]+|yookassa\.ru|yoomoney\.ru|nspk\.ru|oauth\.telegram\.org|accounts\.google\.[a-z.]+|oauth\.yandex\.[a-z]+|passport\.yandex\.[a-z]+|(webmaster|metrika|direct)\.yandex\.[a-z]+)$/i;

// Название источника — то же, что у регистраций и заказов (srcGroup в server.js): люди и покупки встают в одну строку.
export function visitGroup(kind, engine, byHost) {
  const name = String(engine || '').trim();
  if (kind === 'ad') return /директ/i.test(name) ? 'Яндекс Директ' : `Реклама: ${name || 'не определена'}`;
  if (kind === 'organic') return /^яндекс/i.test(name) ? 'Поиск Яндекса' : /^google/i.test(name) ? 'Google' : 'Другие поисковики';
  if (kind === 'direct' || kind === 'saved') return DIRECT;
  if (kind === 'internal' || OURS.test(name)) return SERVICE;
  if (!name) return UNKNOWN;
  if (HOST.test(name)) return byHost(name.toLowerCase());
  return /telegram/i.test(name) ? 'Telegram' : name;
}

export function createVisits({ id, token, api, byHost, paths = () => [], get = fetch, now = Date.now }) {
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
  // short — только общее число; page — разбор одной страницы; deep — ещё шаги и страницы игр вместе; who — кто из посетителей когда и откуда приходил.
  async function load({ from, to, before, short, page, deep, who }) {
    const base = { date1: from, date2: to };
    const only = (field, ...more) => { const f = [before && `${field}<'${before}'`, ...more].filter(Boolean); return f.length ? { filters: f.join(' AND ') } : {}; };
    if (short) {
      const d = await ask({ ...base, metrics: 'ym:s:visits,ym:s:users', ...only('ym:s:dateTime') });
      return { visits: total(d, 0), people: total(d, 1) };
    }
    if (who) {
      // Вместе с номером посетителя Метрика отдаёт только вид источника. Название берём из второго ответа: какой это был источник в тот день.
      const [src, men] = await Promise.all([
        ask({ ...base, dimensions: 'ym:s:date,ym:s:lastsignTrafficSource,ym:s:lastsignSourceEngine', metrics: 'ym:s:visits', limit: LIMIT }),
        ask({ ...base, dimensions: 'ym:s:clientID,ym:s:date,ym:s:lastsignTrafficSource', metrics: 'ym:s:visits', limit: LIMIT }),
      ]);
      if (men.data.length >= LIMIT) return null; // ответ неполный: лучше сказать «неизвестно», чем угадать
      const names = new Map(), people = new Map(), key = (day, kind) => day + '|' + kind;
      for (const r of src.data) { const k = key(r.dimensions[0].name, r.dimensions[1]?.id); names.set(k, (names.get(k) || new Set()).add(visitGroup(r.dimensions[1]?.id, r.dimensions[2]?.name, byHost))); }
      for (const r of men.data) {
        const id = r.dimensions[0]?.name, day = r.dimensions[1].name, groups = names.get(key(day, r.dimensions[2]?.id));
        if (id) people.set(id, [...(people.get(id) || []), { day, group: groups?.size === 1 ? [...groups][0] : UNKNOWN }]);
      }
      for (const list of people.values()) list.sort((a, b) => a.day.localeCompare(b.day));
      return { people, mixed: [...names].filter(([, g]) => g.size > 1).map(([k, g]) => ({ day: k.slice(0, 10), groups: [...g] })) };
    }
    if (page) {
      const here = `ym:s:startURLPath=='${page.replace(/['\\]/g, '')}'`;
      const [dev, end, steps] = await Promise.all([
        ask({ ...base, dimensions: 'ym:s:deviceCategory', metrics: 'ym:s:visits,ym:s:users,ym:s:bounceRate,ym:s:avgVisitDurationSeconds', ...only('ym:s:dateTime', here) }),
        ask({ ...base, dimensions: 'ym:s:endURLPath', metrics: 'ym:s:visits,ym:s:users', limit: 20, ...only('ym:s:dateTime', here) }),
        ask({ ...base, dimensions: 'ym:s:paramsLevel2', metrics: 'ym:s:visits,ym:s:users', ...only('ym:s:dateTime', here, `ym:s:paramsLevel1=='step'`) }),
      ]);
      return { visits: total(dev, 0), people: total(dev, 1), bounce: dev.totals?.[2] ?? null, seconds: dev.totals?.[3] ?? null,
        devices: dev.data.map(r => ({ name: r.dimensions[0].name, visits: r.metrics[0], people: r.metrics[1], bounce: r.metrics[2], seconds: r.metrics[3] })),
        end: end.data.map(r => ({ path: r.dimensions[0].name, visits: r.metrics[0] })), steps: new Map(steps.data.map(r => [r.dimensions[0].name, r.metrics[1]])) };
    }
    const all = [...new Set(paths().filter(Boolean).map(p => p.replace(/^\//, '')))].filter(p => /^[\w-]+$/.test(p));
    const [src, pages, entry, any, steps] = await Promise.all([
      ask({ ...base, dimensions: 'ym:s:lastsignTrafficSource,ym:s:lastsignSourceEngine', metrics: 'ym:s:visits,ym:s:users', limit: 200, ...only('ym:s:dateTime') }),
      ask({ ...base, dimensions: 'ym:pv:URLPath', metrics: 'ym:pv:users', limit: 500, ...only('ym:pv:dateTime') }),
      ask({ ...base, dimensions: 'ym:s:startURLPath', metrics: 'ym:s:visits,ym:s:bounceRate,ym:s:avgVisitDurationSeconds', limit: 200, ...only('ym:s:dateTime') }),
      ...(deep ? [
        all.length ? ask({ ...base, metrics: 'ym:pv:users', ...only('ym:pv:dateTime', `ym:pv:URLPath=~'^/(${all.join('|')})$'`) }) : null,
        ask({ ...base, dimensions: 'ym:s:paramsLevel2', metrics: 'ym:s:users', ...only('ym:s:dateTime', `ym:s:paramsLevel1=='step'`) }),
      ] : []),
    ]);
    const sources = new Map();
    for (const r of src.data) {
      const g = visitGroup(r.dimensions[0]?.id, r.dimensions[1]?.name, byHost), x = sources.get(g) || { visits: 0, people: 0 };
      sources.set(g, { visits: x.visits + r.metrics[0], people: x.people + r.metrics[1] });
    }
    return {
      visits: total(src, 0), people: total(src, 1), sources,
      pages: new Map(pages.data.map(r => [r.dimensions[0].name, r.metrics[0]])),
      entry: new Map(entry.data.map(r => [r.dimensions[0].name, { visits: r.metrics[0], bounce: r.metrics[1], seconds: r.metrics[2] }])),
      gamePages: any ? total(any, 0) : null, steps: steps ? new Map(steps.data.map(r => [r.dimensions[0].name, r.metrics[0]])) : null,
    };
  }

  const keyOf = r => [r.from, r.to, r.before || '', r.short ? 'short' : r.who ? 'who' : r.page || (r.deep ? 'deep' : '')].join('|');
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
    return { data: c?.data || null, error: stale ? null : c.error?.message || null, stale, at: c?.at || 0 };
  }
  return { on, read, peek };
}

// Посетители периода по номерам: откуда каждый приходил. Один человек в источнике считается один раз, даже если приходил туда разными путями.
export function audience(data, who, { from, to }) {
  if (!data || !who) return data && { ...data, clients: null };
  const inside = x => x.day >= from && x.day <= to, clients = new Map(), unclear = new Set(who.mixed.filter(inside).flatMap(x => x.groups));
  for (const [id, list] of who.people) { const now = list.filter(inside); if (now.length) clients.set(id, new Set(now.map(x => x.group))); }
  const count = g => [...clients.values()].filter(s => s.has(g)).length;
  return { ...data, clients, sources: new Map([...data.sources].map(([g, x]) => [g, unclear.has(g) ? x : { ...x, people: count(g) }])) };
}

// Расход на рекламу с НДС, в копейках. Файл по дням пишет отдельный таймер (scripts/ads-spend.mjs): ключ Директа сайту не нужен.
// Файла нет — расхода в CRM просто не видно. at — когда Директ ответил в последний раз.
export function createSpend(file) {
  let seen = '', data = null;
  return (from, to) => {
    try {
      const st = fs.statSync(file), mark = st.mtimeMs + ':' + st.size;
      if (mark !== seen) { data = JSON.parse(fs.readFileSync(file, 'utf8')); seen = mark; }
    } catch { data = null; seen = ''; }
    if (!data?.days) return null;
    const days = Object.entries(data.days).filter(([day]) => day >= from && day <= to).map(([day, x]) => ({ day, sum: Number(x.cost) || 0 })).sort((a, b) => a.day.localeCompare(b.day));
    return { sum: Math.round(days.reduce((n, x) => n + x.sum, 0) * 100), at: data.at || null, days: days.map(x => ({ day: x.day, sum: Math.round(x.sum * 100) })) };
  };
}
