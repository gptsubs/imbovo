// Сколько рублей стоит доллар, которым магазин платит поставщикам: цена 1 USDT на бирже Rapira.
// Курс Центробанка и поставщиков ниже, по нему закупка выглядит дешевле, чем обходится на самом деле.
const SOURCE = 'https://api.rapira.net/open/market/rates'; // открытые данные биржи, ключ не нужен
const EVERY = 9 * 60e3;    // спрашиваем в пятиминутном обходе, то есть через раз
const STEP = 0.005;        // цены пересчитываем, когда биржа ушла на 0,5 %: от мелкой дрожи сумма менялась бы у покупателя на глазах
const JUMP = 0.03;         // скачок больше 3 % принимаем, если через несколько минут биржа отвечает то же самое
const CONFIRM = 4 * 60e3;
const SILENT = 3 * 3600e3; // столько без ответа — пора сказать админу
const usable = n => Number.isFinite(n) && n >= 40 && n <= 400;

// Цена покупки USDT. Пустой стакан (между покупкой и продажей дыра) ни о чём не говорит.
export function usdtPrice(body) {
  const row = body?.code === 0 && body.isWorking !== 0 && Array.isArray(body.data) ? body.data.find(x => x?.symbol === 'USDT/RUB') : null;
  const ask = Number(row?.askPrice), bid = Number(row?.bidPrice);
  if (!(ask > 0 && bid > 0) || Math.abs(ask / bid - 1) > 0.02) throw new Error('биржа не назвала курс');
  return ask;
}

// load и save хранят последний курс между перезапусками: { rate — по нему считаем, last — цена из последнего ответа, at — когда ответила }.
// near — курс поставщика, он близок к курсу Центробанка. USDT обычно дороже: цена ниже курса поставщика на 5 % или выше на четверть — ошибка биржи.
// Биржа молчит или отвечает странно — остаёмся на последнем курсе: вернуться к курсу поставщика значило бы молча продавать дешевле закупки.
export function createExchangeRate({ load, save, near = () => null, url = SOURCE, request = fetch, now = Date.now }) {
  const started = now(), saved = load();
  let state = usable(saved?.rate) && usable(saved.last) && saved.at > 0 ? { rate: saved.rate, last: saved.last, at: saved.at } : null;
  let tried = 0, busy = null, error = null, doubt = null;

  function accept(price) {
    const base = near();
    if (!usable(price) || (base > 0 && (price < base * 0.95 || price > base * 1.25))) throw new Error(`биржа прислала странный курс: ${price}`);
    const far = (a, b) => Math.abs(a / b - 1) > JUMP;
    if (state && far(price, state.last)) {
      if (!doubt || far(price, doubt.price)) doubt = { price, at: now() };
      if (now() - doubt.at < CONFIRM) throw new Error(`курс резко изменился с ${state.last} до ${price}, ждём подтверждения`);
    }
    doubt = null;
    state = { rate: state && Math.abs(price / state.rate - 1) < STEP ? state.rate : price, last: price, at: now() };
    save(state);
  }
  return {
    rate: () => state?.rate ?? null,
    status: () => ({ rate: state?.rate ?? null, last: state?.last ?? null, at: state?.at ?? 0, error, silent: now() - (state?.at || started) > SILENT }),
    refresh(force = false) {
      if (busy) return busy;
      const pause = force ? 60e3 : error ? EVERY / 2 : EVERY; // после сбоя — в следующий обход
      if (now() - tried < pause) return Promise.resolve();
      tried = now();
      return busy = (async () => {
        try {
          const r = await request(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10e3) });
          if (!r.ok) throw new Error(`биржа ответила ${r.status}`);
          accept(usdtPrice(await r.json()));
          error = null;
        } catch (e) {
          error = e.name === 'TimeoutError' ? 'биржа не ответила за 10 секунд' : e.name === 'SyntaxError' ? 'биржа ответила непонятно' : e.cause ? 'нет связи с биржей' : e.message;
        } finally { busy = null; }
      })();
    },
  };
}
