import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { confirmedLot, createStockWatch } from '../stock-watch.mjs';
import { renderWaiting, storefrontLinks, seoGames, sitemapXml } from '../seo.mjs';

const user = { id: 1 }, other = { id: 2 };
const base = 'https://vaigame.com';
const chat = 1234567;
const message = (text, id = chat) => ({ message: { chat: { id, type: 'private' }, from: { id }, text } });
const callback = (data, id = chat) => ({ callback_query: { message: message('', id).message, from: { id }, id: 'cb', data } });
function shop(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE identities(provider, subject, user_id);
    INSERT INTO identities VALUES('telegram','1234567',1),('telegram','222',2),('google','1234567',3)`);
  let time = Date.now(), confirm = true;
  const history = [];
  const g = { id: 'hsr', name: 'Honkai: Star Rail', cat: 'rpg', icon: 'icon.jpg', hidden: true, packages: [
    { id: 'g1', title: 'Кристаллы', price: 180, sale: 249 }, { id: 'g2', title: 'Пропуск', price: 100, hidden: true },
  ] };
  const pub = { id: 'fortnite', name: 'Fortnite', packages: [
    { id: 'vb800', title: '800 V-Bucks', price: 300, soldOut: true }, { id: 'vb100', title: '100 V-Bucks', price: 100 },
  ] };
  const games = [g, pub, { ...g, id: 'new-draft' }, { ...g, id: 'admin' }];
  const opts = { db, now: () => time, inventory: () => ({ games }), bot: 'test_bot', base,
    inTx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const res = fn(); db.exec('COMMIT'); return res; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    confirmed: () => () => confirm, pause: async () => {},
    httpError: (status, msg) => Object.assign(new Error(msg), {status}),
    telegram: async (method, body) => {
      if (method === 'sendMessage') history.push(body);
      if (opts.failure) throw opts.failure;
      return true;
    },
  };
  const stock = createStockWatch(opts);
  stock.sync();
  return { ...stock, opts, db, g, pub, games, history, time: ms => time += ms, ready: v => confirm = v,
    start: async () => '/start ' + new URL((await stock.subscribe(null, 'hsr', '')).url).searchParams.get('start') };
}

test('Хранятся только ранее опубликованные позиции, черновики закрыты. Окончательный отказ и удаление снимают подписку', async t => {
  const s = shop(t);
  assert.deepEqual(s.pages().map(g => g.id), ['hsr']);
  assert.deepEqual(s.pages()[0].packages, []);
  for (const [game, pkg] of [['new-draft', ''], ['admin', ''], ['hsr','g2'], ['x',''], ['fortnite', 'bad']])
    await assert.rejects(s.subscribe(user, game, pkg), { status: 404 });
  assert.equal((await s.subscribe(user,'fortnite','')).available, true);
  await s.subscribe(user,'hsr','');
  s.retire('hsr',true);
  assert.equal(s.profile(user).items.length,0);
  assert.equal(s.pages().length,0);
  s.sync();
  assert.equal(s.target('hsr',''),null);
  s.retire('hsr',false);
  assert.equal(s.target('hsr','').path,'/honkai-star-rail');
  s.pub.hidden = true;
  s.sync();
  assert.equal(s.pages().length,2);
  await s.subscribe(user,'fortnite','vb100');
  s.pub.packages.pop();
  s.sync();
  assert.equal(s.profile(user).items.length,0);
  s.games.splice(0,1);
  s.sync();
  assert.equal(s.target('hsr',''),null);
});

test('Одноразовый старт в личном чате, срок и отсутствие авто-привязки чужому аккаунту', async t => {
  const s = shop(t);
  const cmd = await s.start();
  assert.match(cmd, /^\/start stock_[\w-]{24}$/);
  assert.equal(s.demand().total, 0);
  assert.equal(await s.handle(message('/start support')), false);
  assert.equal(await s.handle(callback('faq:orders')), false);
  const group = message(cmd);
  group.message.chat.type = 'group';
  await s.handle(group);
  const spoofed = message(cmd);
  spoofed.message.from.id = 222;
  await s.handle(spoofed);
  assert.equal(s.history.length,0);
  await s.handle(message(cmd));
  assert.equal(s.profile(user).items[0].name, s.g.name);
  assert.equal(s.profile({ id: 3 }).linked,false);
  await s.handle(message(cmd,222));
  assert.equal(s.profile(other).items.length,0);
  assert.equal(s.demand().total,1);
  const expired = await s.start();
  s.time(31*60e3);
  await s.handle(message(expired,222));
  assert.equal(s.demand().total,1);
  const sale = await s.start();
  s.g.hidden = false;
  await s.handle(message(sale,222));
  assert.match(s.history.at(-1).text,/уже в продаже/);
  assert.equal(s.demand().total,1);
});

test('Привязанный Telegram, нет дубликатов, подписки в профиле и боте видны только владельцу', async t => {
  const s = shop(t);
  const first = s.subscribe(user,'hsr','');
  await assert.rejects(s.subscribe(user,'hsr',''), { status:409 });
  const {id} = await first;
  assert.equal((await s.subscribe(user,'hsr','')).id, id);
  assert.equal(s.history.length,1);
  assert.equal(s.unsubscribe(other, id),false);
  await s.handle(callback('stock:del:'+id,222));
  assert.equal(s.profile(user).items.length,1);
  assert.equal(s.profile(other).items.length,0);
  await s.handle(message('/subscriptions'));
  assert.ok(s.history.at(-1).reply_markup.inline_keyboard[0][0].url.endsWith('honkai-star-rail'));
  await s.handle(callback('stock:del:'+id));
  assert.equal(s.profile(user).items.length,0);
  await s.tick();
  assert.equal(s.demand().total,0);
  s.opts.failure = { tgStatus:403 };
  const fallback = await s.subscribe(user,'hsr','');
  assert.match(fallback.url,/^https:\/\/t.me\/test_bot\?start=stock_/);
  assert.equal(s.demand().total,0);
});

test('Восстановление только после публикации и подтверждения поставщика, цены с витрины и ссылки на конкретный лот', async t => {
  const s = shop(t);
  await s.subscribe(user,'hsr','');
  await s.subscribe(user,'fortnite','vb800');
  await s.subscribe(other,'fortnite','vb800');
  assert.equal(s.demand().total,2);
  assert.deepEqual(s.demand().items.map(i=>i.people), [2,1]);
  assert.ok(!JSON.stringify(s.demand()).includes(String(chat)));
  s.history.length = 0;
  await s.tick();
  assert.equal(s.history.length,0);
  s.g.hidden = false;
  s.pub.packages[0].soldOut = false;
  s.ready(false); await s.tick();
  assert.equal(s.history.length,0);
  s.ready(true);
  await Promise.all([s.tick(),s.tick()]);
  assert.equal(s.history.length,3);
  const hsr = s.history.find(x=>x.text.includes('Honkai'));
  assert.match(hsr.text,/Кристаллы — 249 ₽/);
  assert.doesNotMatch(hsr.text,/Пропуск/);
  assert.equal(hsr.reply_markup.inline_keyboard[0][0].url,base+'/honkai-star-rail?p=g1');
  for (const msg of s.history.filter(x => x !== hsr))
    assert.equal(msg.reply_markup.inline_keyboard[0][0].url,base+'/fortnite?p=vb800');
  assert.equal(s.demand().total,0);
  s.pub.packages[0].soldOut = true;
  await s.tick();
  s.pub.packages[0].soldOut = false;
  await s.tick();
  assert.equal(s.history.length,3);
});

test('Подписки на всю игру и лот объединяются, скрытый лот продолжает ждать', async t => {
  const s = shop(t);
  s.pub.packages[1].soldOut = true;
  for (const pkg of ['', 'vb800','vb100']) await s.subscribe(user,'fortnite',pkg);
  s.pub.packages[1].hidden = true;
  s.pub.packages.forEach(p => p.soldOut = false);
  s.history.length = 0;
  await s.tick();
  assert.equal(s.history.length,1);
  assert.equal(s.profile(user).items[0].pkg,'vb100');
  s.pub.packages[1].hidden = false;
  s.sync(); await s.tick();
  assert.equal(s.history.length,2);
  assert.equal(s.demand().total,0);
});

test('Telegram ограничил частоту, отписка до повтора, перезапуск, неясный ответ без повторной рассылки', async t => {
  const s = shop(t);
  const {id} = await s.subscribe(user,'hsr','');
  s.g.hidden = false;
  s.opts.failure = { tgStatus:429, retryAfter:75 };
  await s.tick(); s.time(65e3);
  await s.tick();
  assert.equal(s.history.length,2);
  assert.equal(s.unsubscribe(user,id),true);
  s.time(20e3);
  s.opts.failure = null;
  await s.tick();
  assert.equal(s.history.length,2);
  await s.subscribe(user,'fortnite','vb800');
  s.pub.packages[0].soldOut = false;
  s.opts.failure = { tgStatus:500 };
  await s.tick();
  s.time(31e3);
  const restarted = createStockWatch(s.opts);
  s.opts.failure = null;
  await restarted.tick();
  assert.equal(s.history.length,5);
  assert.equal(restarted.demand().total,0);
  s.g.hidden = true;
  await restarted.subscribe(user,'hsr','');
  s.db.exec("UPDATE stock_watches SET state='sending'");
  s.g.hidden = false;
  const last = createStockWatch(s.opts);
  await last.tick();
  assert.equal(last.demand().items[0].uncertain,1);
  assert.equal(s.history.length,6);
});

test('Нельзя уведомлять по устаревшему предложению, отключённому поставщику или при нехватке баланса', () => {
  const item = {use:true,ready:true,available:true,costRub:100,sid:'A'};
  assert.equal(confirmedLot({offers:[item]}),true);
  for (const override of [{payable:false},{use:false},{available:false},{costRub:0},{ready:false}])
    assert.equal(confirmedLot({offers:[{...item,...override}]}),false);
  assert.equal(confirmedLot({offers:[item],pick:'B'}),false);
  assert.equal(confirmedLot({hidden:true}),false);
  const activation = {offers:[{...item,sid:'byprice',ref:'fortnite'}]};
  assert.equal(confirmedLot(activation),false);
  assert.equal(confirmedLot(activation, ref => ref === 'fortnite'),true);
  assert.equal(confirmedLot({}),true);
});

test('Страница ожидания без предложения, скрытых товаров, цен и лишних ссылок в sitemap', t => {
  const s = shop(t);
  const g = s.pages()[0];
  const catalog = {games:[s.pub],categories:[]};
  const raw = readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const html = renderWaiting(storefrontLinks(raw,catalog), { game:g,catalog,base });
  assert.match(html,/data-landing="hsr" data-waiting/);
  assert.match(html,/rel="canonical" href="https:\/\/vaigame.com\/honkai-star-rail"/);
  assert.match(html,/Товары временно недоступны/);
  assert.match(html,/id="watchGame"/);
  assert.match(html,/href="\/fortnite"/);
  assert.doesNotMatch(html,/"@type":"Product"|seo-prices|Пропуск|id="gBuy"/);
  assert.doesNotMatch(sitemapXml({catalog,base}),/honkai-star-rail/);
  s.pub.packages[1].soldOut = true;
  assert.equal(seoGames(catalog).length,0);
  assert.match(storefrontLinks(raw,catalog),/\/fortnite/);
});
