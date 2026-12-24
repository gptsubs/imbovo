import { randomBytes } from 'node:crypto';
import { setupWinter, createBonusWallet } from './winter-db.mjs';
import { createWinterBudget } from './winter-budget.mjs';
import { createWinterAccess } from './winter-access.mjs';
import { REWARD_MIN, IT, SHOP, STREAK, TIERS, CAP, CHECK, KEYS, RESTORES, DAY, MSK, END, BONUS_END, RULES, INITIAL,
  day, doorPoints, midnight, distribution, digest, roll, recipient } from './winter-rules.mjs';

const sum = (rows, key) => rows.reduce((v, r) => v + r[key], 0);
const amount = o => Math.max(0, o.amount - o.pay_fee + o.extra - o.ny_returned);
const purchaseRewards = paid => {
  const keys = Math.floor(paid / 100);
  return { keys, points:keys * 50 };
};
const parse = x => JSON.parse(x);
const hex = n => randomBytes(n).toString('hex');
const week = d => Math.ceil(d / 7);
const HOUR = 3600_000;
const NY = Date.parse('2027-01-01T00:00:00+03:00');
const taskRates = { tg:100, c500:100, c2500:400, games:150, trees:150, review:100 };
const keyRates = { first:2, ny:2, friend:2, ...Object.fromEntries(STREAK.map(r=>['s'+r.days,r.keys])) };
const getTier = i => TIERS[i]?.id;
const own = (obj, key) => typeof key === 'string' && Object.hasOwn(obj, key);

export function createWinter({ db, inTx, httpError, getGame, availability = () => null, quote, rate, sendNotice, start, clock = Date.now, simulation }) {
  setupWinter(db, inTx, start, clock());
  const fail = (message, code = 'WINTER') => { throw httpError(409, message, code); };
  const bonus = createBonusWallet(db, clock, fail);
  const access = createWinterAccess(db);
  const budget = createWinterBudget({db,clock,quote,rate,sendNotice});
  const minimum = m => m?.rules==='ny-2027.1' ? 1 : REWARD_MIN;
  const duplicate = 'Участие с нескольких аккаунтов недоступно. Войдите в первый аккаунт или обратитесь в поддержку.';
  const config = () => db.prepare('SELECT * FROM ny_config WHERE id=1').get();
  // Отдельная настройка оформления. Её изменение не затрагивает ревизию фонда
  // и не сбрасывает уже открытое у покупателя подтверждение подарка.
  const lastStyle = db.prepare("SELECT details FROM ny_changes WHERE action='style' ORDER BY id DESC LIMIT 1");
  const styleMode = () => parse(lastStyle.get()?.details || '{}').mode || 'auto';
  const member = uid => db.prepare('SELECT * FROM ny_members WHERE user_id=?').get(uid);
  const telegram = uid => db.prepare("SELECT subject FROM identities WHERE provider='telegram' AND user_id=?").get(uid)?.subject;
  const hasIssue = uid => db.prepare('SELECT reason FROM ny_incidents WHERE user_id=? AND resolved IS NULL LIMIT 1').get(uid)?.reason;
  const pending = uid => db.prepare('SELECT * FROM ny_gifts WHERE user_id=? AND chosen IS NULL').get(uid);
  const active = (c, now) => c && now >= c.starts && now < END && !c.paused;
  const allowUntil = (c, m) => Math.max(c.claim_end, m?.extra_until || 0);
  const updated = (old, now) => Math.max(now, old + 1);
  const openings = db.prepare('SELECT tier,count(*) n FROM ny_gifts WHERE released=0 GROUP BY tier');
  const exchanges = db.prepare(`SELECT stock_tier tier,count(*) n FROM ny_awards
    WHERE stock_tier IS NOT NULL AND state<>'returned' GROUP BY stock_tier`);
  function stock(c) {
    const total = parse(c.fund), left = total.slice(), exchanged = total.map(()=>0);
    for (const r of openings.all()) left[r.tier] -= r.n;
    for (const r of exchanges.all()) {
      exchanged[r.tier] = r.n;
      left[r.tier] -= r.n;
    }
    return { total, left, exchanged, ...distribution(left) };
  }
  function schedule(c, m, now) {
    const until = allowUntil(c, m);
    const count = day(END - 1,c.starts);
    const style = styleMode();
    return { enabled: true, start: c.starts, end: END, claimEnd: until, bonusEnd: BONUS_END, now, days: count,
      style, festive: style==='holiday' || (style==='auto' && now>=c.starts && now<END),
      day: Math.min(count, Math.max(1,day(now,c.starts))), active: !!active(c,now), paused: !!c.paused,
      pauseReason: c.paused ? c.reason : '', canClaim: !c.paused && now >= c.starts && now < until,
      revision: c.revision, rules: RULES, rewardMin:minimum(m) };
  }
  function paidAt(paymentId) {
    const now = clock();
    return paymentId && !/^(?:test-|manual-|gift-|bonus-)/.test(paymentId) && active(config(),now) ? now : null;
  }

  // Учитываем только подтверждённые денежные покупки. Пересчёт по источнику
  // снимает и дробный остаток, и пороги заданий при любом виде возврата.
  const paidSQL = `SELECT o.id,o.cart_id,o.user_id,o.game_id,o.ny_paid_at,o.amount,coalesce(o.pay_fee,0) pay_fee,o.ny_returned,
    coalesce(adj.amount,0) extra, r.id IS NOT NULL reviewed, o.status
    FROM orders o LEFT JOIN order_adjustments adj ON adj.order_id=o.id AND adj.state='paid'
    LEFT JOIN reviews r ON r.order_id=o.id
    WHERE o.ny_paid_at IS NOT NULL AND o.game_id<>'steam' AND o.amount>coalesce(o.pay_fee,0)
      AND o.ny_award IS NULL AND o.payment_id IS NOT NULL AND o.payment_id NOT LIKE 'manual-%'
      AND o.payment_id NOT LIKE 'test-%' AND o.ny_paid_at>=? AND o.ny_paid_at<?`;
  function friends(uid, c) {
    const candidates = db.prepare(`SELECT u.id FROM users u JOIN ny_members m ON m.user_id=u.id
      WHERE u.ref_by=? AND u.id<>? AND u.is_admin=0 AND u.is_banned=0 AND m.frozen IS NULL
      AND unixepoch(u.created_at)>=? AND unixepoch(u.created_at)<? ORDER BY u.id`)
      .all(uid,uid,Math.floor(c.starts / 1000),END / 1000);
    const first = db.prepare(paidSQL + ' AND o.user_id=? ORDER BY o.ny_paid_at,o.rowid LIMIT 1');
    const basket = db.prepare(paidSQL + " AND o.user_id=? AND o.cart_id=? AND o.status='done'");
    return candidates.filter(x => {
      const o = first.get(c.starts,END,x.id);
      if (!o) return false;
      const total = o.cart_id ? basket.all(c.starts,END,x.id,o.cart_id).reduce((n,r) => n + amount(r),0)
        : o.status === 'done' ? amount(o) : 0;
      return total >= 300 && !hasIssue(x.id) && !access.blocked(access.get(x.id));
    }).length;
  }
  function pausedDays(c, now) {
    const list = db.prepare(`SELECT action,at FROM ny_changes WHERE action IN ('pause','resume') ORDER BY id`).all();
    const days = new Set();
    for (let i=0;i<list.length;i++) if (list[i].action === 'pause') {
      const from = day(list[i].at,c.starts), to = day(Math.min(END, list[i+1]?.at || now)-1,c.starts);
      for (let d=from;d<=to;d++) days.add(d);
    }
    return [...days];
  }
  function purchaseStats(uid, c) {
    const rows = db.prepare(paidSQL + " AND o.user_id=? AND o.status='done' ORDER BY o.ny_paid_at,o.rowid")
      .all(c.starts,END,uid).filter(x => amount(x)>0);
    const orders = rows.map(o => ({ id:o.id, cartId:o.cart_id, amt:amount(o), day:day(o.ny_paid_at,c.starts), game:o.game_id, reviewed:!!o.reviewed }));
    // Условие доступа накопительное. Для заданий за одну покупку группируем позиции по счёту.
    const purchases = new Map();
    let largest = 0;
    for (const o of orders) {
      const key = o.cartId || o.id, total = (purchases.get(key) || 0) + o.amt;
      purchases.set(key,total);
      largest = Math.max(largest,total);
    }
    return { rows, orders, paid:sum(orders,'amt'),
      thresholds:{ first:+(largest >= 300), c500:+(largest >= 500), c2500:+(largest >= 2500) } };
  }
  function progress(uid, c, m, now) {
    const { rows, orders, paid, thresholds } = purchaseStats(uid,c);
    const earned = purchaseRewards(paid), games = [...new Set(orders.map(o => o.game))];
    const visits = db.prepare('SELECT day,restored FROM ny_days WHERE user_id=? ORDER BY day').all(uid);
    let calendar = 0, streak = 0, best = 0, last = -1;
    const opened = {};
    for (const v of visits) {
      opened[v.day] = v.restored ? 'restored' : 'open';
      calendar += doorPoints(midnight(c.starts) + (v.day - 1) * DAY);
      streak = v.day === last+1 ? streak+1 : 1;
      best = Math.max(best,streak);
      last = v.day;
    }
    const reviews = orders.filter(o => o.reviewed).length, invited = friends(uid,c);
    const levels = { tg:1, ...thresholds, games:+(games.length >= 3),
      ny:+rows.some(o => o.ny_paid_at >= NY-DAY && o.ny_paid_at < NY+2*DAY),
      trees:+(rows.some(o => o.ny_paid_at < NY) && rows.some(o => o.ny_paid_at >= NY)),
      friend:Math.min(invited,5), review:Math.min(reviews,3) };
    for (const r of STREAK) levels['s'+r.days] = +(best >= r.days);
    for (const o of orders) levels['week'+week(o.day)] = 1;
    let pts = earned.points + calendar, keys = earned.keys - sum(visits,'restored');
    const cl = {}, wk = {};
    for (const r of db.prepare('SELECT task,amount FROM ny_tasks WHERE user_id=?').all(uid)) {
      const n = Math.min(r.amount,levels[r.task] || 0);
      if (r.task.startsWith('week')) { wk[r.task.slice(4)] = n; pts += 50*n; }
      else { cl[r.task] = n; pts += (taskRates[r.task] || 0)*n; keys += (keyRates[r.task] || 0)*n; }
    }
    if (simulation) {
      const delta = simulation.adjustment(uid);
      pts += delta.points;
      keys += delta.keys;
    }
    const wins = db.prepare(`SELECT coalesce(sum(price),0) used,coalesce(sum(points),0) spent,
      sum(item='key') exchanges FROM ny_awards WHERE user_id=? AND state<>'returned'`).get(uid);
    const gifts = db.prepare('SELECT count(*) n FROM ny_gifts WHERE user_id=?').get(uid).n;
    pts -= wins.spent;
    keys += (wins.exchanges || 0) - KEYS * gifts;
    return { pts, keys, paid, orders, games, opened, best, rest:sum(visits,'restored'), freeDays:pausedDays(c,now),
      cl, wk, levels, s7:!!cl.s7, s14:!!cl.s14, reviews, friends:invited, revCl:cl.review||0, frCl:cl.friend||0,
      wonV:wins.used, join:day(m.joined,c.starts), debt:keys<0 || pts<0, frozen:m.frozen || hasIssue(uid) || null };
  }

  const pair = uid => db.prepare('SELECT * FROM ny_pairs WHERE user_id=? AND revealed IS NULL').get(uid);
  function newPair(uid, client) {
    const secret = hex(32);
    db.prepare('INSERT INTO ny_pairs(user_id,secret,hash,client) VALUES(?,?,?,?)').run(uid,secret,digest(secret),client || hex(8));
  }
  function proof(uid) {
    const current = pair(uid);
    const history = db.prepare(`SELECT id,hash,client,secret,revealed FROM ny_pairs
      WHERE user_id=? AND revealed IS NOT NULL AND nonce>0 ORDER BY id DESC`).all(uid);
    const rounds = db.prepare('SELECT id,nonce,roll,tier,stock,created FROM ny_gifts WHERE pair_id=? ORDER BY nonce');
    // Целиком строку активной пары не отдаём даже администратору.
    return { hash:current.hash, cs:current.client, n:current.nonce,
      history:history.map(p => ({ hash:p.hash, cs:p.client, seed:p.secret, revealed:p.revealed,
        rounds:rounds.all(p.id).map(x => ({ ...x, stock:parse(x.stock), tier:getTier(x.tier) })) })) };
  }
  function awards(uid) {
    const refs = db.prepare('SELECT id,status FROM orders WHERE ny_award=? ORDER BY rowid');
    return db.prepare(`SELECT id,origin,item,price,points,state,note,created,updated,gift_id FROM ny_awards
      WHERE user_id=? ORDER BY id DESC`).all(uid).map(a => ({ ...a, orders:refs.all(a.id) }));
  }
  // Пока нет заказа, в покупках видна сама заявка. У бонусов и возвратов
  // до выдачи заказа не будет, поэтому оставляем итог проверки.
  function purchaseClaims(uid) {
    return db.prepare(`SELECT id,item,price,points,gift_id,state,created,note FROM ny_awards a
      WHERE user_id=? AND item<>'key'
        AND (state IN ('review','hold','returned') OR (state='issued' AND reviewer IS NOT NULL))
        AND NOT EXISTS (SELECT 1 FROM orders WHERE ny_award=a.id)
      ORDER BY id DESC`).all(uid).map(a => {
      const it = IT[a.item];
      const bonus = it?.g==='bal' || a.item==='rest';
      const title = bonus ? a.price.toLocaleString('ru-RU')+' ₽ бонусами'
        : !it ? 'Приз новогодней акции'
        : it.delivery==='activation' ? it.t+' '+it.sub : it.gn+' · '+it.t;
      return {
        id:a.id, state:a.state, title, gameId:it?.gameId || null,
        delivery:bonus ? 'bonus' : it?.delivery || 'topup', quantity:it?.quantity || 1,
        giftId:a.gift_id, points:a.points, createdAt:new Date(a.created).toISOString(),
        note:['hold','returned'].includes(a.state) ? a.note : null,
      };
    });
  }
  let warnings = {}, checkedAt = null;
  function delays(now) {
    if (checkedAt!==null && now>=checkedAt && now-checkedAt<30000) return warnings;
    const pending = {};
    for (const [id,it] of Object.entries(IT)) if (it.gameId) {
      const why = availability(it);
      if (why) pending[id]=why;
    }
    checkedAt=now;
    return warnings=pending;
  }
  // Telegram привязан — ивент открыт сразу. Участником покупатель становится
  // вместе с первой наградой, когда принимает правила. До этого ничего не записываем.
  const ready = (user,c,now,blocked) => !!user && !user.isAdmin && !user.isBanned && !blocked && active(c,now) && !!telegram(user.id);
  // Без Telegram показываем только накопленное за покупки. Не создаём
  // участника, не начисляем задания и не открываем доступ к обмену.
  function beforeJoin(user,c,now,blocked,summaryOnly=false) {
    if (!user || user.isAdmin || user.isBanned || blocked || !active(c,now)) return {};
    const { paid, thresholds, orders } = purchaseStats(user.id,c);
    return { paid, ...(paid ? { preview:purchaseRewards(paid) } : {}),
      ...(summaryOnly ? { thresholds, purchaseIds:orders.map(o=>o.id) } : {}) };
  }
  function state(user, ctx) {
    const c = config(), now = clock();
    if (!c) return { enabled:false };
    const uid = user?.id, m = uid && member(uid);
    const pool = stock(c);
    const check = uid && !user.isAdmin && now>=c.starts && now<allowUntil(c,m)
      ? access.observe(uid,ctx,!!m,now) : null;
    const open = m && pending(uid), blocked = access.blocked(check);
    const me = m || (ready(user,c,now,blocked) ? { joined:now } : null);
    const changes = db.prepare(`SELECT at,action,details FROM ny_changes WHERE action IN ('fund','pause','resume') ORDER BY id DESC`)
      .all().map(r => ({ action:r.action, at:r.at, ...parse(r.details) }));
    return { ...schedule(c,m,now), pool, changes, initial:INITIAL, items:IT, shop:SHOP, tiers:TIERS, streakRewards:STREAK, delayed:Object.keys(delays(now)),
      blocked, manualReview:!!check,
      signedIn:!!uid, admin:!!user?.isAdmin, linked:!!uid && !!telegram(uid), tg:!!m, ready:!!me && !m, cap:CAP,
      wallet:uid ? bonus.balance(uid) : { amount:0 }, ...(me ? progress(uid,c,me,now) : beforeJoin(user,c,now,blocked)),
      ...(m ? { fair:proof(uid),
        pending:open ? { id:open.id, tier:getTier(open.tier), roll:open.roll, n:open.nonce, left:parse(open.stock), chance:distribution(parse(open.stock)).odds[open.tier] } : null,
        won:awards(uid) } : {}) };
  }
  function summary(user) {
    const c = config(), now = clock();
    if (!c) return { enabled:false };
    const m = user && member(user.id);
    const s = { ...schedule(c,m,now), remaining:stock(c).left.reduce((a,b)=>a+b,0) };
    if (user) s.blocked = access.blocked(access.get(user.id));
    const me = m || (ready(user,c,now,s.blocked) ? { joined:now } : null);
    if (!me) {
      // Корзина учитывает и покупки за период акции до подтверждения участия.
      Object.assign(s,beforeJoin(user,c,now,s.blocked,true));
      // Даже за пределами обычного срока участник с поздним возвратом должен
      // видеть возможность списать бонусы в любой карточке товара.
      if (!user && now>=BONUS_END) s.keepWallet = !!db.prepare(`SELECT 1 FROM ny_credits WHERE remaining>0 AND expires>?
          UNION ALL SELECT 1 FROM ny_members WHERE extra_until>? LIMIT 1`).get(now,now);
      return s;
    }
    const p = progress(user.id,c,me,now);
    return { ...s, joined:!!m, ready:!m, paid:p.paid, points:p.pts, keys:p.keys, wallet:bonus.balance(user.id),
      ...(s.active && !s.blocked && !user.isAdmin && !user.isBanned && !p.frozen && !p.debt
        ? { purchaseIds:p.orders.map(o=>o.id) } : {}),
      thresholds:{ first:p.levels.first, c500:p.levels.c500, c2500:p.levels.c2500 },
      review:!!db.prepare("SELECT 1 FROM ny_awards WHERE user_id=? AND state IN ('review','hold')").get(user.id) };
  }

  function join(user, c, body, now) {
    if (!active(c,now)) fail('Приём участников сейчас закрыт.');
    if (body.accept !== RULES) fail('Ознакомьтесь с актуальными правилами и подтвердите участие.');
    const tg = telegram(user.id);
    if (!tg) fail('Сначала привяжите Telegram.');
    if (db.prepare('SELECT 1 FROM ny_members WHERE telegram=? OR user_id=?').get(tg,user.id)) fail('Аккаунт уже участвует в акции.');
    db.prepare('INSERT INTO ny_members(user_id,telegram,joined,rules) VALUES(?,?,?,?)').run(user.id,tg,now,RULES);
    newPair(user.id);
    return { joined:true };
  }
  function takeDay(uid, c, m, p, d, now) {
    const today = day(now,c.starts);
    if (!Number.isInteger(d) || d < p.join || d > today || d > day(END-1,c.starts)) fail('Этот день недоступен.');
    if (p.opened[d]) fail('Этот день уже открыт.');
    const restored = d < today && !p.freeDays.includes(d);
    if (restored && (p.keys < 1 || p.rest >= RESTORES)) fail('Нужна снежинка и доступное восстановление.');
    db.prepare('INSERT INTO ny_days(user_id,day,restored,at) VALUES(?,?,?,?)').run(uid,d,+restored,now);
    return { day:d, points:doorPoints(midnight(c.starts) + (d-1)*DAY), restored };
  }
  function task(uid, c, p, name, now) {
    if (!own(p.levels,name) || !p.levels[name]) fail('Условия задания пока не выполнены.');
    const n = p.levels[name];
    const res = db.prepare(`INSERT INTO ny_tasks(user_id,task,amount,at) VALUES(?,?,?,?)
      ON CONFLICT(user_id,task) DO UPDATE SET amount=excluded.amount,at=excluded.at WHERE amount<excluded.amount`).run(uid,name,n,now);
    if (!res.changes) fail('Награда за задание уже получена.');
    return { task:name };
  }
  function open(uid,c,p,body,now) {
    if (p.keys < KEYS) fail('На подарок нужно 5 снежинок.');
    const current = pair(uid), pool = stock(c);
    if (!pool.left.some(n => n > 0)) fail('Все подарки разобраны. Снежинки остались на счёте.');
    if (body.hash !== current.hash || body.nonce !== current.nonce+1 || body.revision !== c.revision ||
        JSON.stringify(body.odds) !== JSON.stringify(pool.odds)) {
      fail('Условия или ключи изменились. Проверьте их и подтвердите открытие ещё раз.', 'WINTER_CHANGED');
    }
    const nonce = current.nonce + 1;
    const r = simulation?.testRoll(pool.ranges,uid) ?? roll(current.secret,current.client,nonce);
    const tier = pool.ranges.find(x => r<=x.to).tier;
    if (tier < 0 || !pool.left[tier]) fail('Этот уровень уже разобрали. Обновите страницу.');
    db.prepare('UPDATE ny_pairs SET nonce=? WHERE id=?').run(nonce,current.id);
    const row = db.prepare(`INSERT INTO ny_gifts(user_id,pair_id,nonce,roll,tier,stock,created) VALUES(?,?,?,?,?,?,?)`)
      .run(uid,current.id,nonce,r,tier,JSON.stringify(pool.left),now);
    return { gift:Number(row.lastInsertRowid), tier:getTier(tier), roll:r, nonce };
  }

  // Очередь выдачи создаётся в транзакции с резервом и лимитом. Заказ
  // становится виден поставщику только после COMMIT и, если нужна, проверки.
  function issue(a, now) {
    const it = IT[a.item];
    if (it?.g === 'bal' || a.item === 'rest') {
      bonus.grant(a.user_id,a.id,a.price);
    } else if (a.item !== 'key') {
      const { label, data } = parse(a.contact);
      const insert = db.prepare(`INSERT INTO orders(id,user_id,game_id,package_id,title,account,account_data,
        amount,status,pay_method,payment_id,ny_award,ny_budget)
        VALUES(?,?,?,?,?,?,?,0,'paid','GIFT',?,?,?)`);
      for (let i=1;i<=it.quantity;i++) {
        const id = 'VG-' + hex(4).toUpperCase();
        const piece = it.quantity > 1 ? ` · ${i}/${it.quantity} (${it.gameId === 'roblox' ? '100 Robux' : '60 UC'})` : '';
        const title = `Новогодний приз · ${it.gn} · ${it.t}${piece}`;
        insert.run(id,a.user_id,it.gameId,it.packageId,title,label,JSON.stringify(data),
          'gift-' + a.id + '-' + i, a.id, Math.floor(a.price/it.quantity));
        db.prepare('INSERT INTO ny_dispatch(order_id) VALUES(?)').run(id);
      }
    }
    db.prepare("UPDATE ny_awards SET state='issued',updated=? WHERE id=?").run(now,a.id);
  }

  function award(uid, p, origin, item, contact, gift, now, auto = false) {
    const left = CAP - p.wonV;
    if (left<=0) fail('Личный лимит призов исчерпан.');
    const list = gift && TIERS[gift.tier].items;
    const product = origin === 'shop' && SHOP.find(x => x.id===item);
    const it = own(IT,item) ? IT[item] : null;
    let price, points = 0, release = false, details = null;
    if (origin === 'shop') {
      if (!product || p.pts < product.price) fail('Проверьте награду и остаток баллов.');
      // Проверка и запись резерва выполняются в одной транзакции с расходом баллов.
      const { left } = stock(config());
      if (item === 'key') {
        if (!left.some(x => x>0)) fail('Подарки закончились. Обмен баллов на снежинки закрыт.');
      } else if (!(left[product.tier]>0)) {
        fail('Призы этого уровня закончились. Баллы сохранены. Выберите другую награду.', 'WINTER_SOLD_OUT');
      }
      points = product.price;
      price = item === 'key' ? 0 : it.v;
    } else if (item === 'rest') {
      if (!auto && list.some(id => IT[id].v <= left)) fail('Выберите один из доступных призов.');
      price = left;
      release = true;
    } else {
      if (!list.includes(item)) fail('Этот вариант не входит в подарок.');
      price = it.v;
    }
    if (price > left) fail('Вариант дороже остатка личного лимита.');
    if (it?.gameId) {
      const game = getGame(it.gameId);
      details = recipient(it,contact,game,httpError);
    }
    const target = access.recipient(uid,it,details);
    // Обмен на снежинку не выдаёт ценность. Проверяется сам приз, включая
    // бонусы и автоматический выбор при истечении срока.
    const review = price>=CHECK || !!p.frozen || !!p.debt || !!delays(now)[item]
      || (item!=='key' && (!!access.get(uid) || !!target?.earlier || p.paid<minimum(member(uid))));
    const row = db.prepare(`INSERT INTO ny_awards(id,user_id,origin,gift_id,stock_tier,item,price,points,contact,state,created,updated)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(simulation?.nextAwardId() ?? null,uid,origin,gift?.id || null,product?.tier ?? null,item,price,points,details ? JSON.stringify(details) : null,
        review ? 'review' : 'ready',now,now);
    if (target) db.prepare('INSERT INTO ny_recipients(award_id,recipient,earlier) VALUES(?,?,?)').run(row.id,target.key,target.earlier);
    if (gift) {
      const claimed = db.prepare('UPDATE ny_gifts SET chosen=?,released=? WHERE id=? AND chosen IS NULL AND user_id=?')
        .run(row.id,+release,gift.id,uid);
      if (!claimed.changes) fail('Приз уже выбран.');
    }
    if (!review) issue(row,now);
    return { award:row.id, item, price, review };
  }

  function action(user,c,b,now) {
    const uid = user.id;
    if (!c || now<c.starts || user.isAdmin || user.isBanned) fail('Участие недоступно для этого аккаунта.');
    if (b.action === 'join') return join(user,c,b,now);
    const m = member(uid);
    if (!m) fail(telegram(uid) ? 'Сначала примите правила ивента.' : 'Сначала привяжите Telegram.');
    if (now<allowUntil(c,m) && telegram(uid)!==m.telegram) fail('Привяжите Telegram, с которым вы участвуете в ивенте.');
    if (b.action === 'reveal') {
      const f = pair(uid);
      if (b.hash !== f.hash || b.nonce !== f.nonce) fail('Пара ключей уже изменилась.');
      const client = typeof b.client === 'string' ? b.client.trim() : '';
      if (client && !/^[a-zA-Z0-9_-]{1,64}$/.test(client)) fail('Для ключа используйте до 64 латинских букв, цифр, дефис или _.');
      db.prepare('UPDATE ny_pairs SET revealed=? WHERE id=?').run(now,f.id);
      newPair(uid,client);
      return { changed:true };
    }
    const p = progress(uid,c,m,now), gift = pending(uid);
    if (b.action === 'choose') {
      if (!gift || b.gift!==gift.id) fail('Сначала проверьте открытый подарок.');
      if (now>=allowUntil(c,m) && !c.paused) fail('Срок выбора истёк. Проверьте историю призов.');
      return award(uid,p,'gift',b.item,b.contact,gift,now);
    }
    if (c.paused || now>=allowUntil(c,m)) fail(c.paused ? 'Акция приостановлена.' : 'Срок получения наград завершён.');
    if (p.frozen) fail('Участие проверяет поддержка. Ранее полученные призы сохранены.');
    if (b.action === 'day') return takeDay(uid,c,m,p,b.day,now);
    if (b.action === 'task') return task(uid,c,p,b.task,now);
    if (gift) fail('Сначала выберите приз из открытого подарка.');
    if (p.paid<minimum(m)) fail(minimum(m)===1 ? 'Нужна выполненная покупка за время акции.'
      : 'Нужна покупка или несколько выполненных заказов на общую сумму от '+REWARD_MIN+' ₽. Осталось '+(REWARD_MIN-p.paid)+' ₽.');
    if (p.debt) fail('После возврата не хватает баллов или снежинок. Новые начисления восстановят остаток.');
    if (p.wonV>=CAP) fail('Лимит призов исчерпан.');
    if (b.action === 'open') return open(uid,c,p,b,now);
    if (b.action === 'shop') return award(uid,p,'shop',b.item,b.contact,null,now);
    fail('Неизвестное действие.');
  }

  function perform(user,b,ctx) {
    if (!b || typeof b.token!=='string' || !/^[\w-]{12,90}$/.test(b.token)) fail('Повторите действие на странице акции.');
    const response = inTx(() => {
      const now = clock(), c = config(), m = member(user.id);
      if (c && now>=c.starts && now<allowUntil(c,m) && !user.isAdmin && !user.isBanned &&
          access.blocked(access.observe(user.id,ctx,!!m,now))) return null;
      const fingerprint = digest(JSON.stringify(b));
      const prev = db.prepare('SELECT digest,result FROM ny_actions WHERE user_id=? AND token=?').get(user.id,b.token);
      if (prev) {
        if (prev.digest!==fingerprint) fail('Идентификатор уже использован для другого действия.');
        return { ...parse(prev.result), repeat:true };
      }
      const result = action(user,c,b,now);
      if (b.action==='join') access.join(user.id,ctx);
      db.prepare('INSERT INTO ny_actions(user_id,token,action,digest,result,at) VALUES(?,?,?,?,?,?)')
        .run(user.id,b.token,b.action,fingerprint,JSON.stringify(result),now);
      return result;
    });
    // Отказ не откатывает обнаруженное совпадение при прямом POST.
    if (!response) fail(duplicate,'WINTER_DUPLICATE');
    return response;
  }

  function flags(uid) {
    // Общий IP или устройство — повод проверить вручную. Сами по себе они
    // не меняют права клиента. В админке достаточно номера второго аккаунта.
    const matches = db.prepare(`SELECT DISTINCT b.user_id uid,a.kind FROM user_seen a
      JOIN user_seen b ON b.kind=a.kind AND b.val=a.val AND b.user_id<>a.user_id
      JOIN ny_members m ON m.user_id=b.user_id WHERE a.user_id=? AND a.kind IN ('dev','ip') LIMIT 20`).all(uid);
    const same = db.prepare(`SELECT DISTINCT b.user_id uid FROM ny_awards a JOIN ny_awards b
      ON b.user_id<>a.user_id AND b.contact=a.contact WHERE a.user_id=? AND a.contact IS NOT NULL LIMIT 20`).all(uid);
    const list = [...new Set(matches.map(r => (r.kind==='ip' ? 'IP' : 'Браузер') + ' с #' + r.uid)
      .concat(same.map(r => 'Получатель с #' + r.uid)))];
    const check = access.get(uid);
    if (check) list.unshift((access.blocked(check) ? 'Участие закрыто' : 'Ручная выдача')+' · '+
      ({ip:'IP',dev:'Браузер',both:'IP и браузер'})[check.reason]+' с #'+check.earlier);
    if (hasIssue(uid)) list.push('Проверить возврат пополнения');
    return list;
  }
  function reviewCount() {
    return db.prepare(`SELECT count(*) n FROM ny_awards WHERE state IN ('review','hold')`).get().n
      + db.prepare('SELECT count(*) n FROM ny_incidents WHERE resolved IS NULL').get().n;
  }
  function dashboard() {
    const c = config(), now = clock();
    if (!c) return { enabled:false };
    const pool = stock(c);
    const entries = db.prepare(`SELECT m.*,u.name FROM ny_members m JOIN users u ON u.id=m.user_id ORDER BY joined DESC`).all();
    const people = entries.map(m => {
      const p = progress(m.user_id,c,m,now);
      return { id:m.user_id,name:m.name,joined:m.joined,paid:p.paid,used:p.wonV,keys:p.keys,pts:p.pts,
        wallet:bonus.balance(m.user_id).amount, manualFreeze:m.frozen, debt:p.debt, flags:flags(m.user_id), frozen:p.frozen, until:allowUntil(c,m) };
    });
    const orders = db.prepare(`SELECT id,status,sup_status,ny_award FROM orders WHERE ny_award IS NOT NULL`).all();
    const prizes = db.prepare(`SELECT a.*,r.earlier AS sameRecipient FROM ny_awards a
      LEFT JOIN ny_recipients r ON r.award_id=a.id WHERE a.item<>'key' ORDER BY a.id DESC`).all()
      .map(x => ({ ...x, contact:x.contact && parse(x.contact).label, orders:orders.filter(o=>o.ny_award===x.id) }));
    const history = db.prepare('SELECT * FROM ny_changes ORDER BY id DESC LIMIT 150').all().map(r => ({ ...r, details:parse(r.details) }));
    const incidents = db.prepare('SELECT * FROM ny_incidents WHERE resolved IS NULL').all();
    const giftCost = db.prepare(`SELECT coalesce(sum(sup_cost_rub),0) rub, coalesce(sum(CASE WHEN sup_cost_rub IS NULL THEN sup_cost_usd END),0) usd FROM orders
      WHERE ny_award IS NOT NULL AND sup_status='completed'`).get();
    const spent = db.prepare(`SELECT coalesce(sum(ny_bonus),0) n FROM orders WHERE ny_bonus>0 AND status IN ('paid','processing','done')`).get().n;
    const duplicates = db.prepare("SELECT user_id,earlier FROM ny_matches WHERE reason='both' AND allowed=0 ORDER BY at DESC").all();
    return { ...schedule(c,null,now), pool, people, prizes, history, incidents, duplicates, budget:budget.snapshot(), giftCost, spent, warnings:delays(now),
      tiers:TIERS, items:IT, shop:SHOP, initial:INITIAL, reviewCount:reviewCount(),
      opened:db.prepare('SELECT count(*) n FROM ny_gifts').get().n,
      waiting:db.prepare('SELECT count(*) n FROM ny_gifts WHERE chosen IS NULL').get().n };
  }
  function allowMore(uid, now) {
    db.prepare('UPDATE ny_members SET extra_until=max(extra_until,?) WHERE user_id=?').run(now+72*HOUR,uid);
  }
  function decide(admin,b,now,note) {
    const a = db.prepare('SELECT * FROM ny_awards WHERE id=?').get(b.id);
    if (!a || a.updated !== b.updated) fail('Заявка уже изменилась. Обновите список.');
    if (a.user_id===admin.id) fail('Нельзя одобрить собственную заявку.');
    const check = ['review','hold'].includes(a.state);
    if (b.action==='approve' && check) {
      if (access.blocked(access.get(a.user_id))) fail('Сначала проверьте совпадение аккаунтов.');
      if (member(a.user_id)?.frozen || hasIssue(a.user_id)) fail('Сначала завершите проверку участника.');
      if (db.prepare('SELECT is_banned FROM users WHERE id=?').get(a.user_id)?.is_banned) fail('Аккаунт заблокирован.');
      issue(a,now);
      db.prepare('UPDATE ny_awards SET reviewer=?,note=? WHERE id=?').run(admin.id,note,a.id);
    } else if (b.action==='hold' && check && note) {
      db.prepare("UPDATE ny_awards SET state='hold',note=?,reviewer=?,updated=? WHERE id=?")
        .run(note,admin.id,updated(a.updated,now),a.id);
    } else if (b.action==='return' && note) {
      if (a.item==='key' || a.state==='returned') fail('Эту награду вернуть нельзя.');
      if (!check) {
        const orders = db.prepare('SELECT status,code,sup_status,sup_order_id FROM orders WHERE ny_award=?').all(a.id);
        if (!orders.length || orders.some(o => !['canceled','refunded'].includes(o.status) || o.code ||
            (o.sup_order_id && !['failed','cancelled','refunded'].includes(o.sup_status)) ||
            ['creating','pending','processing','completed'].includes(o.sup_status))) {
          fail('Проверьте фактическую выдачу. Вернуть можно только невыданные призы после отмены всех связанных заказов.');
        }
      }
      if (a.gift_id) {
        if (pending(a.user_id)) fail('Сначала покупателю нужно выбрать приз в другом открытом подарке.');
        const g = db.prepare('SELECT * FROM ny_gifts WHERE id=?').get(a.gift_id);
        if (g.released) fail('Остаток лимита выдаётся только бонусами.');
        db.prepare('UPDATE ny_gifts SET chosen=NULL WHERE id=?').run(a.gift_id);
      }
      db.prepare("UPDATE ny_awards SET state='returned',note=?,reviewer=?,updated=? WHERE id=?")
        .run(note,admin.id,updated(a.updated,now),a.id);
      allowMore(a.user_id,now);
    } else fail('Проверьте действие и укажите причину для покупателя.');
    return { id:a.id, uid:a.user_id, note };
  }
  function manage(admin,b) {
    return inTx(() => {
      const now = clock(), c = config();
      if (!c) fail('Акция не включена.');
      const note = typeof b.note==='string' ? b.note.trim().slice(0,350) : '';
      let details;
      if (b.action==='style') {
        const before = styleMode();
        if (b.before!==before) fail('Оформление уже изменили. Обновите страницу.');
        if (!['classic','auto','holiday'].includes(b.mode) || b.mode===before) fail('Выберите другой вариант оформления.');
        details = { before, mode:b.mode };
      } else if (['pause','resume','fund'].includes(b.action)) {
        if (b.action==='pause' && now>=c.claim_end) fail('Общий срок акции уже истёк.');
        if (c.revision!==b.revision) fail('Настройки изменились. Обновите страницу.');
        if (b.action==='fund') {
          const pool = stock(c), next = b.left;
          if (!Array.isArray(next) || next.length!==6 || next.some(x=>!Number.isSafeInteger(x)||x<0||x>100000)) {
            fail('Укажите целые неотрицательные остатки для всех шести уровней.');
          }
          if (JSON.stringify(b.before)!==JSON.stringify(pool.left)) fail('Пока вы редактировали фонд, остатки изменились. Проверьте их ещё раз.');
          const total = pool.total.map((v,i)=>v+next[i]-pool.left[i]);
          db.prepare('UPDATE ny_config SET fund=?,revision=revision+1 WHERE id=1').run(JSON.stringify(total));
          details = { before:pool.left, left:next, total };
        } else if (b.action==='pause' && !c.paused) {
          const reason = note || 'Акция временно приостановлена.';
          db.prepare('UPDATE ny_config SET paused=?,reason=?,revision=revision+1 WHERE id=1').run(now,reason);
          details = { reason };
        } else if (b.action==='resume' && c.paused) {
          // Если пауза задела последние дни, оставляем не менее 72 часов на обмен.
          const until = Math.max(c.claim_end, now + 72*HOUR);
          db.prepare("UPDATE ny_config SET paused=NULL,reason='',revision=revision+1,claim_end=? WHERE id=1").run(until);
          details = { since:c.paused, until };
        } else fail('Состояние уже изменилось.');
      } else if (['approve','hold','return'].includes(b.action)) details = decide(admin,b,now,note);
      else if (b.action==='resolve') {
        if (!note) fail('Укажите результат проверки пополнения.');
        const issue = db.prepare('UPDATE ny_incidents SET resolved=? WHERE ref=? AND resolved IS NULL RETURNING user_id').get(now,b.ref);
        if (!issue) fail('Уведомление уже закрыто.');
        allowMore(issue.user_id,now);
        details = { ref:b.ref, uid:issue.user_id, note };
      } else if (b.action==='allowAccount') {
        if (!note || !Number.isSafeInteger(b.uid) || b.uid===admin.id) fail('Укажите участника и основание проверки.');
        const changed = db.prepare("UPDATE ny_matches SET allowed=1 WHERE user_id=? AND reason='both' AND allowed=0").run(b.uid);
        if (!changed.changes) fail('Блокировка уже снята или отсутствует.');
        if (member(b.uid)) allowMore(b.uid,now);
        details = { uid:b.uid,note };
      } else if (['freeze','unfreeze','extend','restore'].includes(b.action)) {
        const m = member(b.uid);
        if (!m || !note) fail('Проверьте участника и укажите причину.');
        if (b.action==='freeze') db.prepare('UPDATE ny_members SET frozen=? WHERE user_id=?').run(note,b.uid);
        else {
          if (b.action==='unfreeze') db.prepare('UPDATE ny_members SET frozen=NULL WHERE user_id=?').run(b.uid);
          if (b.action==='restore') {
            if (!Number.isInteger(b.day) || b.day < day(m.joined,c.starts) || b.day > day(Math.min(now,END-1),c.starts)) fail('Проверьте дату.');
            const r = db.prepare(`INSERT INTO ny_days(user_id,day,restored,at) VALUES(?,?,0,?)
              ON CONFLICT(user_id,day) DO UPDATE SET restored=0 WHERE restored=1`).run(b.uid,b.day,now);
            if (!r.changes) fail('Этот день уже засчитан бесплатно.');
          }
          allowMore(b.uid,now);
        }
        details = { uid:b.uid, day:b.day, note };
      } else if (b.action==='partial') {
        const o = db.prepare(paidSQL + ' AND o.id=?').get(c.starts,END,b.order);
        if (!o || !note || !Number.isSafeInteger(b.value) || b.value<0 || b.value>o.amount-o.pay_fee+o.extra) fail('Проверьте заказ, сумму возврата и причину.');
        db.prepare('UPDATE orders SET ny_returned=? WHERE id=?').run(b.value,o.id);
        details={ order:o.id, was:o.ny_returned, value:b.value, note };
      } else fail('Неизвестное действие.');
      db.prepare('INSERT INTO ny_changes(admin_id,action,details,at) VALUES(?,?,?,?)').run(admin.id,b.action,JSON.stringify(details),now);
      return details;
    });
  }

  function expire() {
    const c = config(), now = clock();
    if (!c || c.paused || now<c.claim_end) return;
    const list = db.prepare(`SELECT g.user_id uid FROM ny_gifts g JOIN ny_members m ON m.user_id=g.user_id
      WHERE g.chosen IS NULL AND m.extra_until<=? LIMIT 100`).all(now);
    for (const { uid } of list) inTx(() => {
      const g = pending(uid);
      if (!g) return;
      const p = progress(uid,c,member(uid),now);
      const id = TIERS[g.tier].items.find(i=>IT[i].g==='bal');
      award(uid,p,'gift',IT[id].v<=CAP-p.wonV ? id : 'rest',null,g,now,true);
    });
  }
  // Передаём заказ штатному обработчику максимум один раз. После неоднозначного
  // ответа только проверка, без второй покупки у другого поставщика.
  function dispatch() {
    return db.prepare(`UPDATE ny_dispatch SET started=? WHERE order_id IN (
      SELECT d.order_id FROM ny_dispatch d JOIN orders o ON o.id=d.order_id
      WHERE d.started IS NULL AND o.status='paid' AND o.sup_status IS NULL AND o.code IS NULL LIMIT 20)
      RETURNING order_id`).all(clock()).map(r=>r.order_id);
  }
  function incident(t) {
    const c=config();
    if (!c || clock()>BONUS_END+30*DAY || t.status!=='paid') return;
    if (!member(t.user_id) && Date.parse(t.created_at.replace(' ','T')+'Z')<c.starts) return;
    db.prepare(`INSERT OR IGNORE INTO ny_incidents(ref,user_id,reason,at) VALUES(?,?,?,?)`)
      .run(t.id,t.user_id,'Возврат пополнения баланса. Идёт проверка поддержки.',clock());
  }
  function locked(uid) {
    const c = config(), m = c && member(uid);
    return !!m && clock()<allowUntil(c,m);
  }
  return { state,summary,purchaseClaims,perform,manage,dashboard,reviewCount,expire,dispatch,paidAt,locked,bonus,incident,notifyBudget:budget.notify };
}
