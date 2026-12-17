import { createHash, randomBytes } from 'node:crypto';
import { buyerFee } from './price-protection.mjs';
import { matchesCisInvoice } from './order-adjustments.mjs';

export const CART_LIMIT = 10;
const sum = numbers => numbers.reduce((a,b) => a+b,0);
const identifier = prefix => prefix + randomBytes(prefix === 'VC-' ? 8 : 4).toString('hex').toUpperCase();
export const digestCart = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Целые рубли. Метод наибольших остатков сохраняет сумму, включая одинаковые товары.
// При равенстве долей порядок фиксирован, чтобы возврат не зависел от порядка выдачи.
export function allocate(amount, weights) {
  const total = sum(weights);
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(total) ||
      weights.some(w => !Number.isSafeInteger(w) || w < 0) || (amount && !total)) throw new RangeError('Некорректная сумма');
  if (!amount) return weights.map(() => 0);
  const parts = weights.map((w,i) => {
    const n = BigInt(amount)*BigInt(w), d = BigInt(total);
    return { i, rub:Number(n/d), rest:Number(n%d) };
  });
  const result = parts.map(p => p.rub), left = amount - sum(result);
  for (const p of parts.sort((a,b) => b.rest-a.rest).slice(0,left)) result[p.i]++;
  return result;
}

// Одна строка на каждую единицу товара. Скидка не может сделать товар
// бесплатным, полностью списать остаток можно только бонусами.
export function priceCart(lines, { discount, ref, bonusAvailable, feePct }) {
  const prices = lines.map(x => x.price);
  if (!prices.length || prices.length>CART_LIMIT || prices.some(p=>!Number.isSafeInteger(p) || p<1)) throw new RangeError('Некорректная корзина');
  const limits = lines.map(l => ref && !l.refEligible ? 0 : l.price-1);
  discount = Math.min(sum(limits),discount);
  const discounts = allocate(discount,limits);
  const net = prices.map((p,i) => p-discounts[i]);
  const bonus = Math.min(sum(net),bonusAvailable);
  const bonuses = allocate(bonus,net);
  const cash = net.map((p,i) => p-bonuses[i]);
  const fee = buyerFee(sum(cash),feePct);
  const fees = allocate(fee,cash);
  const items = lines.map((l,i) => ({ ...l, discount:discounts[i], bonus:bonuses[i],
    fee:fees[i], amount:cash[i]+fees[i], eventAmount:l.gameId === 'steam' ? 0 : cash[i] }));
  return { items, subtotal:sum(prices), discount, bonus, fee, total:sum(cash)+fee,
    eventAmount:sum(items.map(l => l.eventAmount)) };
}

// Один платёж VC-… принадлежит группе обычных заказов VG-… . До подтверждения
// общего счёта у позиций нет собственных платёжных ссылок или полномочий на выдачу.
export function createCartPayments({ db, inTx, httpError, balanceMove, balanceOf, bonus, markPaid, paidAt, dispatch,
  mode, cispay, yookassa, publicUrl, defaultMethod, allowSandbox, alertAdmin, fullRefund, publicOrder, checkResume }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cart_payments(
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      req_key TEXT NOT NULL, digest TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>=0),
      pay_method TEXT, gateway TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      payment_id TEXT, pay_url TEXT, created_at TEXT NOT NULL DEFAULT(datetime('now')),
      paid_at TEXT, checked_at TEXT, UNIQUE(user_id,req_key)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS cart_invoice ON cart_payments(payment_id) WHERE payment_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS cart_pending ON cart_payments(status,checked_at) WHERE status='pending';
    CREATE INDEX IF NOT EXISTS order_cart ON orders(cart_id) WHERE cart_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS cart_refunds(
      order_id TEXT PRIMARY KEY REFERENCES orders(id),cart_id TEXT NOT NULL REFERENCES cart_payments(id),
      amount INTEGER NOT NULL, target INTEGER NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS cart_refund_lock ON cart_refunds(cart_id) WHERE confirmed=0;
    CREATE TABLE IF NOT EXISTS cart_dispatch(order_id TEXT PRIMARY KEY REFERENCES orders(id));
  `);
  const get = id => db.prepare('SELECT * FROM cart_payments WHERE id=?').get(id);
  const children = id => db.prepare('SELECT * FROM orders WHERE cart_id=? ORDER BY rowid').all(id);
  const existing = (uid,key) => db.prepare('SELECT * FROM cart_payments WHERE user_id=? AND req_key=?').get(uid,key);
  const info = db.prepare('SELECT amount, (SELECT count(*) FROM orders WHERE cart_id=c.id) n FROM cart_payments c WHERE id=?');
  function details(id) {
    const c = info.get(id);
    return c ? { cartId:id, cartTotal:c.amount, cartCount:c.n } : {};
  }
  function result(id, includeUrl=false) {
    const c = get(id);
    return { cartId:id, total:c.amount, status:c.status, orders:children(id).map(publicOrder),
      balance:balanceOf(c.user_id), bonusBalance:bonus.balance(c.user_id).amount,
      ...(includeUrl && c.status==='pending' && c.pay_url ? { confirmationUrl:c.pay_url } : {}) };
  }
  // Передача в обычный процесс закупки по одной позиции. После перезапуска
  // уже начатую закупку ведёт сверка поставщика, второй раз её не запускаем.
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const job = db.prepare(`SELECT o.id,o.status,o.sup_status FROM cart_dispatch d
          JOIN orders o ON o.id=d.order_id ORDER BY d.rowid LIMIT 1`).get();
        if (!job) break;
        if (job.status==='paid' && !job.sup_status) await dispatch(job.id);
        db.prepare('DELETE FROM cart_dispatch WHERE order_id=?').run(job.id);
      }
    } catch (e) { console.error('cart dispatch:',e.message); }
    finally { running = false; }
  }

  // Вызывается внутри одной транзакции с оплатой. Один момент для всех
  // позиций, даже если платёж пришёл за секунду до конца акции.
  function settle(c, paymentId) {
    const updated = db.prepare(`UPDATE cart_payments SET status='paid',paid_at=datetime('now'),payment_id=?
      WHERE id=? AND status='pending'`).run(paymentId,c.id);
    if (!updated.changes) return;
    const rows = children(c.id), at = paidAt(paymentId);
    if (!rows.length || sum(rows.map(o=>o.amount))!==c.amount) throw new Error('Состав корзины изменился');
    for (const o of rows) {
      const pid = o.amount===0 ? 'bonus-'+o.id : c.gateway==='balance' ? 'balance' : c.gateway==='test' ? 'test-'+o.id : paymentId;
      if (!markPaid(o.id,pid,o.amount ? at : null,c.id)) throw new Error('Статус позиции изменился');
      db.prepare('INSERT INTO cart_dispatch(order_id) VALUES(?)').run(o.id);
    }
    if (rows[0].promo_code) db.prepare('UPDATE promos SET uses=uses+1 WHERE code=?').run(rows[0].promo_code);
  }
  function cancel(c) {
    const ok = db.prepare("UPDATE cart_payments SET status='canceled' WHERE id=? AND status='pending'").run(c.id);
    if (ok.changes) db.prepare(`UPDATE orders SET status='canceled',updated_at=datetime('now')
      WHERE cart_id=? AND status='pending'`).run(c.id);
  }

  // prepare повторно проверяет цены, промо и остаток бонусов под блокировкой БД.
  function insert(uid,key,digest,prepare) {
    return inTx(() => {
      const q = prepare(), id = identifier('VC-');
      const gateway = !q.total ? 'bonus' : q.method==='BALANCE' ? 'balance' : mode;
      db.prepare(`INSERT INTO cart_payments(id,user_id,req_key,digest,amount,pay_method,gateway)
        VALUES(?,?,?,?,?,?,?)`).run(id,uid,key,digest,q.total,q.method,gateway);
      const add = db.prepare(`INSERT INTO orders(id,cart_id,user_id,game_id,package_id,title,account,account_data,
        amount,promo_code,discount,pay_method,pay_fee,ref_user,ref_disc,src,ym_uid,ny_bonus)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const line of q.items) {
        const oid = identifier('VG-');
        add.run(oid,id,uid,line.gameId,line.packageId,line.title,line.account,JSON.stringify(line.data),
          line.amount,q.promoCode,line.discount,line.amount ? q.method : 'BONUS',line.fee,
          line.refEligible && line.amount ? q.refUser : null,q.ref ? line.discount : 0,q.source,q.ym,line.bonus);
        if (line.bonus) bonus.spend(uid,oid,line.bonus);
        if (gateway==='balance' && line.amount) balanceMove(uid,-line.amount,'order',oid);
      }
      const c = get(id);
      if (['balance','bonus','test'].includes(gateway)) settle(c,gateway+'-'+id);
      return get(id);
    });
  }

  const checks = new Map(), checkouts = new Map();
  const failCheck = () => httpError(409,'Не удалось подтвердить общий счёт. Проверьте статус в «Моих покупках».');
  function accept(id,p) {
    const c = get(id);
    if (!c || !p?.id || typeof p.id!=='string' || p.order_id!==id ||
        !matchesCisInvoice(p,{ id, payment_id:c.payment_id || p.id },c.amount,allowSandbox)) {
      throw failCheck();
    }
    if (p.status==='PAID' && c.status==='canceled') {
      alertAdmin(`Оплата отменённой корзины ${id}. Проверьте платёж ${p.id} вручную.`);
      return;
    }
    const refunded = [];
    inTx(() => {
      db.prepare("UPDATE cart_payments SET payment_id=?,checked_at=datetime('now') WHERE id=?").run(p.id,id);
      if (c.status==='pending') {
        if (p.status==='PAID') settle(c,p.id);
        else if (!p.payment_in_progress && ['FAILED','EXPIRED','REFUNDED'].includes(p.status)) cancel(c);
      } else if (p.status==='REFUNDED' && c.status==='paid') {
        db.prepare("UPDATE cart_payments SET status='refunded' WHERE id=?").run(id);
        db.prepare('UPDATE cart_refunds SET confirmed=1 WHERE cart_id=?').run(id);
        for (const o of children(id)) {
          if (o.status==='refunded') continue;
          fullRefund.apply(o);
          refunded.push(o);
        }
      }
    });
    for (const o of refunded) fullRefund.notify(o);
    if (p.status==='PAID') void drain();
    return p.payment_in_progress ? 'IN_PROGRESS' : p.status;
  }
  async function check(id) {
    const c = get(id);
    if (c.status!=='pending') return;
    if (c.gateway!==mode) throw failCheck();
    if (mode==='yookassa') {
      if (!c.payment_id) throw failCheck();
      const p = await yookassa('GET','/payments/'+encodeURIComponent(c.payment_id));
      if (p.metadata?.cartId!==c.id || p.amount?.value!==c.amount.toFixed(2) || p.amount?.currency!=='RUB') throw failCheck();
      const status = { succeeded:'PAID', canceled:'FAILED', pending:'PENDING' }[p.status];
      return accept(id,{ id:p.id, order_id:id, currency:'RUB', amount:c.amount*100, status });
    }
    if (mode!=='cispay') throw failCheck();
    const query = c.payment_id ? 'id='+encodeURIComponent(c.payment_id) : 'order_id='+encodeURIComponent(id);
    let p;
    try { p = await cispay('GET','/payments/status?'+query); }
    catch (e) {
      // Неудавшееся создание без id. Снимаем резерв только если шлюз
      // однозначно не находит счёт, и прошёл срок его создания.
      if (e.gatewayStatus===404 && !c.payment_id && Date.now()-Date.parse(c.created_at+'Z')>30*60e3) {
        inTx(() => { const live=get(id); if (!live.payment_id) cancel(live); });
        return;
      }
      throw e;
    }
    return accept(id,p);
  }
  function sync(id) {
    if (!checks.has(id)) checks.set(id,check(id).finally(()=>checks.delete(id)));
    return checks.get(id);
  }

  async function invoice(c) {
    const first = children(c.id)[0].id;
    const ok = publicUrl+'/#/account?paid='+first;
    const description = 'Корзина '+c.id+' · Vaigame';
    const p = c.gateway==='cispay' ? await cispay('POST','/payments',{
      amount:c.amount*100, currency:'RUB', order_id:c.id, payload:c.id, description,
      customer_id:String(c.user_id).slice(0,40), redirect_success_url:ok,
      redirect_fail_url:publicUrl+'/#/account?pay_failed='+first,
      ...(c.pay_method || defaultMethod ? { payment_method:c.pay_method || defaultMethod } : {}),
    }) : await yookassa('POST','/payments',{
      amount:{ value:c.amount.toFixed(2), currency:'RUB' },capture:true,description,
      confirmation:{ type:'redirect',return_url:ok },metadata:{ cartId:c.id },
    },c.id);
    const link = c.gateway==='cispay' ? p.payment_url : p.confirmation?.confirmation_url;
    if (typeof p.id!=='string' || !p.id || !/^https:\/\//i.test(link) || (c.gateway==='cispay' &&
        (p.order_id!==c.id || p.amount!==c.amount*100 || (p.payload!=null && p.payload!==c.id) ||
        (p.currency && p.currency!=='RUB') || (p.is_sandbox && !allowSandbox)))) throw failCheck();
    db.prepare(`UPDATE cart_payments SET payment_id=?,pay_url=? WHERE id=? AND status='pending'
      AND (payment_id IS NULL OR payment_id=?)`).run(p.id,link,c.id,p.id);
    if (p.status && !['PENDING','pending'].includes(p.status)) await sync(c.id);
  }

  async function resume(id) {
    const status = await sync(id).catch(()=>{ throw failCheck(); });
    const c = get(id);
    if (c.status!=='pending') return result(id);
    if (status!=='PENDING' || !c.pay_url) throw httpError(409,'Общий счёт обрабатывается. Проверьте «Мои покупки» через пару минут.');
    await checkResume(children(id));
    return result(id,true);
  }

  function checkout(uid,body,validate,prepare) {
    const key = body.reqKey;
    if (typeof key!=='string' || !/^[\w-]{8,64}$/.test(key)) throw httpError(400,'Обновите страницу корзины.');
    const digest = digestCart(body), lock = uid+'|'+key;
    const reused = () => httpError(409,'Состав заказа изменился. Проверьте «Мои покупки».','CART_REUSED');
    const active = checkouts.get(lock);
    if (active) {
      if (active.digest!==digest) throw reused();
      return active.promise;
    }
    const run = async () => {
      const current = existing(uid,key);
      if (current) {
        if (current.digest!==digest) throw reused();
        return { ...(current.status==='pending' ? await resume(current.id) : result(current.id)), repeat:true };
      }
      const costs = await validate();
      const c = insert(uid,key,digest,()=>prepare(costs));
      if (c.status==='paid') void drain();
      else {
        try { await invoice(c); }
        catch (e) {
          console.error('cart invoice:',c.id,e.message);
          // Однозначный отказ в валидации не оставляет резерв на несозданный
          // счёт. При таймауте или дубликате order_id исход пока неизвестен.
          if (e.gatewayStatus===422 && c.gateway==='cispay') {
            inTx(()=>{ const fresh=get(c.id); if (!fresh.payment_id) cancel(fresh); });
            if (get(c.id).status==='canceled') {
              throw httpError(409,'Платёжная система отклонила создание счёта. Выберите другой способ оплаты.','CART_DECLINED');
            }
          }
          // Не повторяем запрос выставления при неизвестном результате.
          // Сверка найдёт исходный платёж по нашему уникальному order_id.
          await sync(c.id).catch(()=>{});
          if (get(c.id).status==='pending') alertAdmin('Проверьте создание счёта корзины '+c.id+'. Новый счёт не выставлен.');
        }
      }
      return result(c.id,true);
    };
    const promise = run().finally(()=>checkouts.delete(lock));
    checkouts.set(lock,{ digest,promise });
    return promise;
  }

  // Вызывается после проверки HMAC. Ни один вебхук корзины не должен
  // попасть в обработчик одиночного заказа по общему payment_id.
  async function webhook(p) {
    const byId = p?.id && db.prepare('SELECT * FROM cart_payments WHERE payment_id=?').get(p.id);
    const id = byId?.id || [p?.payload,p?.order_id].find(s=>typeof s==='string' && s.startsWith('VC-'));
    if (!id) return false;
    const c = byId || get(id);
    if (!c || c.gateway!=='cispay') {
      if (p.status==='PAID') alertAdmin('Платёж корзины не найден. Проверьте '+String(p.id).slice(0,64));
      return true;
    }
    try {
      if (!p.currency || !p.order_id) {
        if (!p.id) throw failCheck();
        p = await cispay('GET','/payments/status?id='+encodeURIComponent(p.id));
      }
      accept(id,p);
    } catch (e) {
      console.error('cart webhook:',id,e.message);
      alertAdmin('Не удалось сверить платёж корзины '+id+'. Проверьте в cisPay.');
      throw failCheck();
    }
    return true;
  }
  async function reconcile() {
    void drain();
    for (const {id} of db.prepare(`SELECT id FROM cart_payments WHERE status='pending'
      AND gateway=? AND created_at<=datetime('now','-30 seconds') ORDER BY checked_at,rowid LIMIT 50`).all(mode)) {
      db.prepare("UPDATE cart_payments SET checked_at=datetime('now') WHERE id=?").run(id);
      await sync(id).catch(e=>console.error('cart sync:',id,e.message));
    }
  }
  // В статусе cisPay частичный возврат остаётся PAID. Сверяем именно сумму
  // возвращённых копеек в реестре. При неопределённом результате — только
  // чтение, повтор POST запрещён и для этой, и для соседних позиций.
  async function refundedAmount(c) {
    for (let offset=0;offset<500;offset+=100) {
      const page = await cispay('GET','/transactions?limit=100&offset='+offset);
      const tx = page.items?.find(t=>t.id===c.payment_id);
      if (tx) {
        if (tx.order_id!==c.id || tx.amount!==c.amount*100 || tx.charged_amount!==tx.amount ||
            (tx.is_sandbox && !allowSandbox) || !Number.isSafeInteger(tx.partial_refund_amount)) return null;
        return tx.status==='REFUNDED' ? tx.amount : tx.status==='PAID' ? tx.partial_refund_amount : null;
      }
      if (!page.has_more) break;
    }
    return null;
  }
  async function refundItem(o,start,authorize) {
    const id=o.cart_id, c=get(id);
    if (!c || c.gateway!=='cispay' || c.payment_id!==o.payment_id || c.status!=='paid' || !o.amount) throw failCheck();
    const path='?id='+encodeURIComponent(c.payment_id);
    const status=async()=>{
      const p=await cispay('GET','/payments/status'+path).catch(()=>null);
      if (!matchesCisInvoice(p,c,c.amount,allowSandbox) || p.order_id!==id ||
          p.charged_amount!==c.amount*100 || p.payment_in_progress) throw failCheck();
      if (p.status==='REFUNDED') { accept(id,p); return true; }
      if (p.status!=='PAID') throw failCheck();
      return false;
    };
    if (await status()) return true;
    const pending = db.prepare('SELECT * FROM cart_refunds WHERE cart_id=? AND confirmed=0');
    const invalid = ()=>httpError(409,'Сверьте частичный возврат корзины '+id+' в cisPay. Не возвращайте весь счёт за один товар.');
    if (start) {
      const before=await refundedAmount(c).catch(()=>null);
      const prior=db.prepare('SELECT coalesce(sum(amount),0) n FROM cart_refunds WHERE cart_id=? AND confirmed=1').get(id).n;
      const amount=o.amount*100;
      if (pending.get(id) || before!==prior || before+amount>c.amount*100) throw invalid();
      inTx(()=>{
        authorize();
        db.prepare('INSERT INTO cart_refunds(order_id,cart_id,amount,target) VALUES(?,?,?,?)').run(o.id,id,amount,before+amount);
      });
      // Никогда не опускаем amount: без него шлюз вернёт весь остаток счёта.
      await cispay('POST','/payments/refund'+path,{ amount,confirm_amount:amount }).catch(e=>{
        console.error('cart refund:',o.id,e.gatewayStatus || 'unknown');
      });
      if (await status().catch(()=>false)) return true;
    }
    if (get(id).status==='refunded') return true;
    const r=pending.get(id);
    if (!r || r.order_id!==o.id) throw invalid();
    const current=await refundedAmount(c).catch(()=>null);
    if (current!==r.target || current===c.amount*100) return false;
    const updated=inTx(()=>{
      const ok=db.prepare('UPDATE cart_refunds SET confirmed=1 WHERE order_id=? AND confirmed=0').run(o.id);
      if (ok.changes) fullRefund.apply(o);
      return ok.changes;
    });
    if (updated) fullRefund.notify(o);
    return true;
  }

  return { get, checkout, details, sync, resume, webhook, reconcile, drain, refundItem };
}
