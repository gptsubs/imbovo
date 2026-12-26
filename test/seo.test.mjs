import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderLanding, copyOf, moreOf, fingerprint, homeFingerprint, renderGifts, giftsFingerprint, sitemapXml, storefrontLinks } from '../seo.mjs';

test('В исходном HTML есть все доступные товары и цены, включая позиции после двенадцатой', () => {
  const catalog = JSON.parse(readFileSync(new URL('../public/catalog.json', import.meta.url)));
  const game = catalog.games.find(g => g.id === 'roblox');
  const available = Array.from({ length: 18 }, (_, i) => ({ id: 'p' + i, title: 'Пакет ' + (i + 1), price: 100 + i }));
  game.packages = [
    ...available.slice(0, 12),
    { id: 'gone', title: 'Закончился', price: 200, soldOut: true },
    { id: 'empty', title: 'Без цены', price: 0 },
    ...available.slice(12),
  ];
  const page = renderLanding('<!--seo-->', { catalog, game, base: 'https://test.vaigame.com' });
  const table = page.match(/<table class="seo-prices"><tbody>(.*?)<\/tbody><\/table>/s)[1];
  assert.equal(table, available.map(p => `<tr><td>${p.title}</td><td>${p.price} ₽</td></tr>`).join(''));
  assert.doesNotMatch(page, /seo-more/);
});


const base = 'https://vaigame.com';
const shell = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const pack = (id, title, price, attrs = {}) => ({ id, title, price, ...attrs });
const fixture = (id, packages) => ({
  id, name: id === 'minecraft' ? 'Minecraft' : 'Fortnite', cur: id === 'minecraft' ? 'Ключ / Minecoins' : 'V-Bucks',
  cat: 'cur', icon: 'icon.png', field: { label: 'Email' }, packages,
});
const catalogOf = (...games) => ({ categories: [], games });
const render = (game, catalog = catalogOf(game)) => renderLanding(storefrontLinks(shell, catalog), { catalog, game, base });
const ld = html => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
const gift = catalog => renderGifts({ catalog, base });
const coins = pack('mc', '330 Minecoins (Код)', 399);
const license = pack('java', 'Minecraft: Java & Bedrock (PC Ключ)', 1562);
const vb = pack('vb', '800 V-Bucks', 559, { act: 'fortnite' });
const crew = pack('crew', 'Fortnite Crew — подписка на 1 месяц', 309, { act: 'fortnite' });

test('Minecraft разделяет лицензию и Minecoins в заголовке, описании, подарках и ценах', () => {
  const g = fixture('minecraft', [coins, license, pack('dead', '1 Minecoins', 1, { soldOut: true }), pack('empty', '2 Minecoins', 0)]);
  const c = copyOf(g);
  assert.doesNotMatch(c.title, /₽| от /);
  for (const text of [c.desc, gift(catalogOf(g))]) {
    assert.match(text, /Ключ Java (?:&amp;|&) Bedrock для ПК — 1 562 ₽/);
    assert.match(text, /330 Minecoins — 399 ₽/);
    assert.doesNotMatch(text, /от 399 ₽/);
  }
  const prod = ld(render(g)).find(x => x['@type'] === 'Product');
  assert.equal(prod.url, base + '/minecraft');
  assert.deepEqual(prod.offers.map(x => [x.name, x.price, x.priceCurrency, x['@type']]), [coins, license].map(p => [p.title, p.price, 'RUB', 'Offer']));
  const reduced = fixture('minecraft', [coins, { ...license, soldOut: true }]);
  assert.doesNotMatch(copyOf(reduced).title + copyOf(reduced).desc + gift(catalogOf(reduced)), /Java &|1 562/);
  assert.doesNotMatch(JSON.stringify([copyOf(fixture('minecraft', [license])), moreOf(fixture('minecraft', [license]))]), /Minecoins/);
  const updated = fixture('minecraft', [license, { ...coins, price: 402 }]);
  assert.match(copyOf(updated).desc, /330 Minecoins — 402 ₽/);
  const otherKey = fixture('minecraft', [{ ...license, price: 1780 }, coins]);
  assert.notEqual(giftsFingerprint(catalogOf(g)), giftsFingerprint(catalogOf(otherKey)));
});

test('Fortnite различает подписку и V-Bucks и учитывает отсутствие каждого из них', () => {
  const g = fixture('fortnite', [crew, vb, { ...vb, id: 'old', price: 25, soldOut: true }]);
  assert.doesNotMatch(copyOf(g).title, /₽| от /);
  assert.match(copyOf(g).desc, /800 V-Bucks — 559 ₽\. Fortnite Crew на месяц — 309 ₽/);
  assert.match(render(g), /Отдельного кода нет/);
  assert.doesNotMatch(render(g), /Через 1–5 минут код появится|переслать другу/);
  for (const [keep, drop, re] of [[crew, vb, /V-Bucks|В-баксы|559/], [vb, crew, /Crew|309/]]) {
    const changed = fixture('fortnite', [keep, { ...drop, soldOut: true }]);
    assert.doesNotMatch(JSON.stringify([copyOf(changed), moreOf(changed)]), re);
  }
  const other = fixture('fortnite', [crew, pack('v2', '2 400 V-Bucks', 1388, { act: 'fortnite' })]);
  assert.match(copyOf(other).desc, /2 400 V-Bucks — 1 388 ₽/);
});

test('Изменения за пределами 12 строк влияют на дату, скрытые цены и время сборки — нет', () => {
  const g = fixture('minecraft', [license, ...Array.from({ length: 14 }, (_, i) => pack('p'+i, (100+i)+' Minecoins', 200+i))]);
  const fp = () => fingerprint(g, catalogOf(g));
  const before = fp(), home = homeFingerprint(catalogOf(g));
  assert.equal(fp(), before);
  g.packages.at(-1).title = '250 Minecoins';
  assert.notEqual(fp(), before);
  const changed = fp();
  g.packages.at(-1).price++;
  assert.notEqual(fp(), changed);
  assert.equal(homeFingerprint(catalogOf(g)), home);
  assert.notEqual(homeFingerprint(catalogOf(g)), homeFingerprint(catalogOf({ ...g, id: 'other' })));
  g.packages.at(-1).soldOut = true;
  const noLast = fp();
  g.packages.at(-1).price++;
  assert.equal(fp(), noLast);
  const catalog = catalogOf(g);
  const sm = sitemapXml({ catalog, base, lastmod: { [base + '/minecraft']: '2026-12-20T13:00:00Z' } });
  assert.match(sm, /minecraft<\/loc>\s*<lastmod>2026-12-20/);
  assert.doesNotMatch(sm, /\?p=|#\/game/);
});

test('Разметка совпадает с таблицей, специальные символы пакета не повреждают документ', () => {
  const g = fixture('minecraft', [pack('a', 'Coins <test> & </script> — $5 $&', 500)]);
  const page = render(g);
  assert.match(page, /Coins &lt;test&gt; &amp; &lt;\/script&gt; — \$5 \$&amp;/);
  const prod = ld(page).find(x => x['@type'] === 'Product');
  assert.equal(prod.offers[0].name, g.packages[0].title);
  assert.equal(prod.offers[0].sku, 'minecraft:a');
  assert.equal(prod.offers[0].price, 500);
  assert.equal(page.match(/rel="canonical"/g).length, 1);
});

test('Товары через вход в аккаунт: цена «от» и «без пароля» — не про них, но о пароле сказано честно', () => {
  const g = { ...fixture('genshin', [pack('c60', '60 кристаллов', 99), pack('c330', '330 кристаллов (300+30)', 472),
    pack('login60', '60 кристаллов (вход в аккаунт)', 79, { act: 'login' }), pack('login330', '330 кристаллов (300+30, вход в аккаунт)', 389, { act: 'login' })]),
  name: 'Genshin Impact', cur: 'Кристаллы', field: { label: 'UID' }, login: 'HoYoverse', loginNote: 'Предупреждение.' };
  const page = render(g), more = JSON.stringify(moreOf(g));
  assert.doesNotMatch(copyOf(g).title + copyOf(g).desc, /79 ₽|вход/);
  assert.match(more, /Так «330 кристаллов \(300\+30\)» стоит 389 ₽, а по UID — 472 ₽/);
  assert.match(more, /Нужен ли пароль от аккаунта\?","Для пополнения по UID — нет\. Для товаров с пометкой «вход в аккаунт» — да.*Предупреждение\./);
  assert.deepEqual(ld(page).find(x => x['@type'] === 'Product').offers.map(x => x.price), [99, 472, 79, 389]);
  assert.match(page, /<td>60 кристаллов \(вход в аккаунт\)<\/td><td>79 ₽<\/td>/);
  // Остались только такие товары: пополнения по UID и «без пароля» не обещаем.
  const only = { ...g, packages: g.packages.slice(2) };
  assert.match(copyOf(only).title, /вход в аккаунт/);
  assert.doesNotMatch(JSON.stringify([copyOf(only), moreOf(only)]), /по UID|пароль не нужен|без пароля|перед пополнением/i);
  assert.match(JSON.stringify(moreOf({ ...only, loginTip: 'Подсказка.' })), /Что сделать перед пополнением\?","Подсказка\./);
  const none = { ...g, packages: g.packages.slice(0, 2) };
  assert.doesNotMatch(JSON.stringify([copyOf(none), moreOf(none)]), /вход в аккаунт|нужен ли пароль/i);
});

test('Подписки и пропуска не задают стартовую цену валюты', () => {
  const pubg = { ...fixture('pubg', [pack('pass', 'Elite Pass', 50), pack('uc', '60 UC', 85)]), name: 'PUBG Mobile', field: { label: 'ID игрока' } };
  assert.match(copyOf(pubg).title, /от 85 ₽/);
  pubg.packages[1].soldOut = true;
  assert.doesNotMatch(copyOf(pubg).title, /₽|\{min\}/);
  const moon = pack('moon', 'Благословение полой луны', 489);
  const crystals = pack('c60', '60 кристаллов', 99);
  const g = { ...pubg, id: 'genshin', name: 'Genshin Impact', packages: [moon, crystals] };
  assert.doesNotMatch(copyOf(g).title, /₽/);
  assert.match(gift(catalogOf(g)), /60 кристаллов — 99 ₽/);
  moon.soldOut = true;
  assert.doesNotMatch(JSON.stringify([copyOf(g), moreOf(g)]), /луны/i);
  moon.soldOut = false;
  crystals.soldOut = true;
  assert.doesNotMatch(copyOf(g).title, /кристалл/i);
  const discord = { ...pubg, id: 'discord-nitro', name: 'Discord Nitro', packages: [pack('basic', 'Nitro Basic — 1 месяц', 420), pack('full', 'Nitro — 1 месяц', 868)] };
  assert.doesNotMatch(copyOf(discord).title, /₽/);
  assert.match(gift(catalogOf(discord)), /Nitro Basic — 1 месяц — 420 ₽/);
});
