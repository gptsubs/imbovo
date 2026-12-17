import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { allocate, createCartPayments, priceCart } from '../cart.mjs';

const total = a=>a.reduce((n,x)=>n+x,0);
const lines = [180,120].map((price,i)=>({ price,gameId:i ? 'pubg':'genshin',packageId:'pack',
  account:'test'+i, title:'Test '+i, data:{ account:'test'+i }, refEligible:true }));

test('Разбивка на целые рубли детерминирована, нулевая доля ничего не получает',()=>{
  assert.deepEqual(allocate(2,[1,1,1,0]),[1,1,0,0]);
  assert.deepEqual(allocate(0,[0,0]),[0,0]);
  assert.deepEqual(allocate(12,[180,120]),[7,5]);
  assert.throws(()=>allocate(1,[0]));
  assert.throws(()=>allocate(-10,[1,2]));
  for (let n=1;n<=10;n++) {
    for (let k=1;k<=80;k++) {
      const prices=Array.from({ length:n },(_,i)=>1+((k*131+i*207)%507));
      const q=priceCart(prices.map(price=>({price})),{discount:k*4,feePct:4,bonusAvailable:k});
      assert.equal(q.total, total(q.items.map(l=>l.amount)));
      assert.equal(q.subtotal,q.total-q.fee+q.bonus+q.discount);
      assert.equal(q.eventAmount,q.total-q.fee);
      assert.equal(q.fee,Math.ceil(q.eventAmount*4/100));
      for (const l of q.items) {
        assert.equal(l.amount,l.price-l.discount-l.bonus+l.fee);
        assert.ok(l.amount>=l.fee && l.discount<l.price);
      }
    }
  }
});

test('Приглашение и бонусы. Steam не влияет на порог задания и не получает скидку друга',()=>{
  const q=priceCart([...lines,{ price:300,gameId:'steam',refEligible:false }],
    { discount:30,ref:true,bonusAvailable:57,feePct:4 });
  assert.equal(q.items[2].discount,0);
  assert.equal(q.eventAmount,243);
  assert.equal(q.total,513+21);
  const bonus=priceCart(lines,{ discount:0,bonusAvailable:500,feePct:4 });
  assert.equal(bonus.total,0);
  assert.equal(bonus.eventAmount,0);
  assert.equal(bonus.bonus,300);
});

// Изолированные заказы и платёжный шлюз, без конфигурации .env и внешней сети.
function fixture(options={}) {
  const db=new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,balance INTEGER);
    INSERT INTO users VALUES(1,1000);
    CREATE TABLE promos(code TEXT PRIMARY KEY,uses INTEGER);
    INSERT INTO promos VALUES('PROMO',0);
    CREATE TABLE orders(id TEXT PRIMARY KEY,cart_id TEXT,user_id INTEGER,game_id TEXT,package_id TEXT,title TEXT,
      account TEXT,account_data TEXT,amount INTEGER,promo_code TEXT,discount INTEGER,pay_method TEXT,pay_fee INTEGER,
      ref_user INTEGER,ref_disc INTEGER,src TEXT,ym_uid TEXT,ny_bonus INTEGER,payment_id TEXT,
      ny_paid_at INTEGER,status TEXT DEFAULT 'pending',sup_status TEXT,updated_at TEXT);
  `);
  const inTx=fn=>{
    db.exec('BEGIN IMMEDIATE');
    try { const r=fn(); db.exec('COMMIT'); return r; } catch(e) { db.exec('ROLLBACK'); throw e; }
  };
  const httpError=(status,message)=>Object.assign(new Error(message),{ status });
  const calls=[], paid=[], issued=[], bank=new Map();
  let time=100;
  const cispay=async(method,path,body)=>{
    calls.push({ method,path,body });
    if (path==='/payments') {
      if (options.decline) throw Object.assign(new Error('invalid'),{gatewayStatus:422});
      const p={ ...body,id:randomUUID(),status:'PENDING',charged_amount:body.amount,
        payment_url:'https://example.invalid/invoice',partial_refund_amount:0 };
      bank.set(p.id,p);
      if (options.lost) throw new Error('timeout');
      return p;
    }
    if (path.startsWith('/transactions?')) return { items:[...bank.values()] };
    const id=path.split('?id=')[1], p=bank.get(id) || [...bank.values()].find(x=>path.endsWith('?order_id='+x.order_id));
    if (path.startsWith('/payments/status?')) return p;
    if (path.startsWith('/payments/refund?')) {
      assert.equal(body.confirm_amount,body.amount);
      p.partial_refund_amount+=body.amount;
      if (p.partial_refund_amount===p.amount) p.status='REFUNDED';
      return { transaction_id:id,status:p.status };
    }
    throw new Error('unexpected gateway call');
  };
  const balanceOf=uid=>db.prepare('SELECT balance FROM users WHERE id=?').get(uid).balance;
  const deps={ db,inTx,httpError,balanceOf,cispay,mode:'cispay',publicUrl:'https://example.invalid',
    checkResume:async()=>{},alertAdmin:()=>{},publicOrder:o=>o,paidAt:()=>++time,
    fullRefund:{ apply:o=>db.prepare("UPDATE orders SET status='refunded' WHERE id=?").run(o.id),notify:()=>{} },
    bonus:{ balance:()=>({ amount:0 }),spend:()=>{} },
    balanceMove:(uid,delta)=>{
      if (balanceOf(uid)+delta<0) throw httpError(400,'Недостаточно денег');
      db.prepare('UPDATE users SET balance=balance+? WHERE id=?').run(delta,uid);
    },
    markPaid:(id,pid,at,cid)=>db.prepare(`UPDATE orders SET status='paid',payment_id=?,ny_paid_at=?
      WHERE id=? AND cart_id=? AND status='pending'`).run(pid,at,id,cid).changes,
    dispatch:async id=>{ paid.push(id); issued.push(db.prepare('SELECT status FROM orders ORDER BY rowid').all().map(o=>o.status)); },
  };
  const c=createCartPayments(deps);
  const run=(body,method='SBP')=>c.checkout(1,body,async()=>new Map(),()=>({
    ...priceCart(lines,{ discount:0,bonusAvailable:0,feePct:method==='SBP' ? 4 : 0 }),
    source:null,ym:null,method,refUser:null,promoCode:'PROMO',ref:false,
  }));
  const rows=()=>db.prepare('SELECT * FROM orders ORDER BY rowid').all();
  return { db,c,run,rows,bank,calls,paid,issued,balanceOf };
}

test('Общий счёт. Двойной клик, чужая сумма, повтор вебхука и сверка не создают новую оплату или выдачу',async t=>{
  const { c,db,run,rows,bank,paid,issued }=fixture();
  const body={ reqKey:randomUUID() };
  const [a,b]=await Promise.all([run(body),run(body)]);
  assert.equal(a.cartId,b.cartId);
  assert.equal(bank.size,1);
  assert.equal(rows().length,2);
  assert.equal(a.total,312);
  const p=[...bank.values()][0];
  assert.equal(p.amount,31200);
  assert.equal((await c.resume(a.cartId)).confirmationUrl,a.confirmationUrl);
  await assert.rejects(run({ ...body,x:1 }),{ status:409 });
  const logs=t.mock.method(console,'error',()=>{});
  for (const patch of [{amount:18700},{currency:'USD'},{payload:'other'},{id:'other'},{order_id:'other'}]) {
    await assert.rejects(c.webhook({ ...p,status:'PAID',...patch }),{ status:409 });
  }
  logs.mock.restore();
  assert.ok(rows().every(o=>o.status==='pending'));
  p.status='PAID';
  await Promise.all([c.webhook(p),c.sync(a.cartId),c.webhook(p)]);
  assert.deepEqual(paid,rows().map(o=>o.id));
  assert.deepEqual(issued[0],['paid','paid']);
  assert.ok(rows().every(o=>o.ny_paid_at===101));
  assert.equal(db.prepare('SELECT uses FROM promos').get().uses,1);
  assert.equal((await run(body)).status,'paid');
  assert.equal(bank.size,1);
  await c.webhook({ ...p,status:'REFUNDED' });
  assert.ok(rows().every(o=>o.status==='refunded'));
});

test('Отказ в середине списания откатывает всю корзину, повтор успешной оплаты не списывает снова',async()=>{
  const { db,run,rows,balanceOf,bank }=fixture();
  const b={reqKey:randomUUID()};
  db.exec('UPDATE users SET balance=200');
  await assert.rejects(run(b,'BALANCE'),{status:400});
  assert.equal(balanceOf(1),200);
  assert.equal(rows().length,0);
  assert.equal(db.prepare('SELECT count(*) n FROM cart_payments').get().n,0);
  db.exec('UPDATE users SET balance=300');
  const r=await run(b,'BALANCE');
  assert.equal(r.status,'paid');
  assert.equal((await run(b,'BALANCE')).cartId,r.cartId);
  assert.equal(balanceOf(1),0);
  assert.equal(bank.size,0);
});

test('Истёкший счёт отменяет всю группу, при незавершённой оплате отменять нельзя',async()=>{
  const { c,run,rows,bank }=fixture();
  const {cartId}=await run({reqKey:randomUUID()});
  const p=[...bank.values()][0];
  p.status='EXPIRED'; p.payment_in_progress=true;
  await c.sync(cartId);
  assert.ok(rows().every(o=>o.status==='pending'));
  p.payment_in_progress=false;
  await c.sync(cartId);
  assert.ok(rows().every(o=>o.status==='canceled'));
});

test('Возврат позиции подтверждается по сумме из реестра, соседний заказ остаётся оплаченным',async()=>{
  const { c,run,rows,bank,calls }=fixture();
  await run({reqKey:randomUUID()});
  const p=[...bank.values()][0];
  p.status='PAID'; await c.webhook(p);
  assert.ok(await c.refundItem(rows()[0],true,()=>{}));
  const refunds=calls.filter(x=>x.path.startsWith('/payments/refund?'));
  assert.equal(refunds.length,1);
  assert.deepEqual(refunds[0].body,{ amount:18700,confirm_amount:18700 });
  assert.deepEqual(rows().map(o=>o.status),['refunded','paid']);
  assert.equal(p.partial_refund_amount,18700);
});

test('Ошибка создания счёта. При отказе снимаем резерв, после обрыва находим исходную оплату по order_id',async t=>{
  t.mock.method(console,'error',()=>{});
  const failed=fixture({decline:true});
  await assert.rejects(failed.run({reqKey:randomUUID()}),{status:409});
  assert.ok(failed.rows().every(o=>o.status==='canceled'));
  const lost=fixture({lost:true});
  const b={reqKey:randomUUID()}, result=await lost.run(b);
  assert.equal(result.status,'pending');
  assert.equal(result.confirmationUrl,undefined);
  await assert.rejects(lost.run(b),{status:409});
  assert.equal(lost.bank.size,1);
  const p=[...lost.bank.values()][0];
  p.status='PAID';
  await lost.c.sync(result.cartId);
  assert.ok(lost.rows().every(o=>o.status==='paid'));
});
