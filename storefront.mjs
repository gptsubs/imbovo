// Первый экран без ожидания. Страницу игры рисуют те же rank.js и po.js, что и в браузере, только на сервере:
// цены видны сразу, до загрузки скриптов. Рядом в #boot лежат данные, которые app.js иначе запрашивал бы по очереди.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// На телефоне сразу видно 6 карточек, на компьютере — 12 (po.js). Не угадали по браузеру — app.js перерисует страницу сам.
const PHONE = /Mobi|Android/i;

export function createStorefront(dir) {
  const none = () => null;
  let po = null, games = null, ready = null; // ready — каталог, по которому собраны games
  try {
    const ctx = vm.createContext({ window: {}, document: { getElementById: none, querySelector: none, addEventListener: none } });
    for (const f of ['rank.js', 'po.js']) vm.runInContext(readFileSync(new URL(f, dir), 'utf8'), ctx, { filename: f, timeout: 1000 });
    po = ctx.window.PO;
  } catch (e) { console.error('storefront:', e.message); }
  return {
    // null — не получилось: на странице останется заголовок игры, остальное дорисует app.js.
    game(catalog, id, { want = null, ua = '', pay = null } = {}) {
      if (!po) return null;
      try {
        if (ready !== catalog) {
          // Копия: po.js переставляет товары по популярности прямо в каталоге.
          games = new Map(structuredClone(catalog.games).map(g => [g.id, g]));
          po.prepare([...games.values()]);
          ready = catalog;
        }
        const g = games.get(id);
        return po.gamePage(g, {
          cat: catalog.categories.find(c => c.id === g.cat), pkg: po.pick(g, want),
          region: g.custom && po.steamRegions(g).find(r => r.cur === 'RUB'),
          pay, cart: true, home: '/', lim: PHONE.test(ua) ? 6 : 12,
        });
      } catch (e) { console.error('storefront:', id, e.message); return null; }
    },
  };
}

// Место — перед первым скриптом: сначала браузер получает то, что видно. «<» экранируем, чтобы текст не закрыл тег.
export const withBoot = (html, data) => html.replace('<script src="metrika.js', tag =>
  `<script type="application/json" id="boot">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>\n${tag}`);
