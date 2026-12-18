import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createCodeStock } from '../supplier-code-stock.mjs';
import { createSupplierHistory } from '../supplier-history.mjs';

const gift = { supplier:'resellcodes',kind:'giftcards',category_id:'roblox_global',card_id:'500_robux' };
const result = { number:555,type:'gift_card',category_id:gift.category_id,card_id:gift.card_id,quantity:1,
  status:'completed',charged_usd:'4.75',codes:['STOCK-CODE'] };

function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE orders(
    id TEXT PRIMARY KEY, user_id INTEGER, game_id TEXT DEFAULT 'roblox', package_id TEXT DEFAULT 'r500',
    status TEXT DEFAULT 'paid', amount INTEGER DEFAULT 540, pay_fee INTEGER DEFAULT 21, pay_method TEXT DEFAULT 'SBP',
    payment_id TEXT DEFAULT 'payment', ny_award TEXT, code TEXT, code_set_at TEXT, code_revealed_at TEXT, updated_at TEXT,
    sup_supplier TEXT,sup_order_id TEXT,sup_status TEXT,sup_cost_usd REAL,sup_cost_rub REAL,sup_cur TEXT,sup_attempts INTEGER DEFAULT 0,
    sup_request TEXT,sup_error TEXT,sup_started_at TEXT,sup_updated_at TEXT);
    INSERT INTO orders(id,user_id,status,code,sup_supplier,sup_order_id,sup_status,sup_cost_rub)
      VALUES('old',1,'done','BULK-CODE','bulkepin','bulk-ticket','completed',401.22);
    INSERT INTO orders(id,user_id) VALUES('buyer',2),('other',3),('same-user',1);`);
  const history=createSupplierHistory(db);
  const inTx=fn=>{
    db.exec('BEGIN IMMEDIATE');
    try {const value=fn(); db.exec('COMMIT'); return value;}
    catch (e) {db.exec('ROLLBACK');throw e;}
  };
  const make=(getOrder=async number=>{assert.equal(number,'555');return result;})=>createCodeStock({db,inTx,history,getOrder});
  const stock=make();
  db.exec(`INSERT INTO supplier_code_stock(origin_order,original_attempt,game_id,package_id,supplier,supplier_order,category_id,card_id,
      cost_usd,cost_rub,original_request,status) VALUES('old',1,'roblox','r500','resellcodes','555','roblox_global','500_robux',4.75,397.88,'{}','waiting')`);
  const item=()=>db.prepare('SELECT * FROM supplier_code_stock').get();
  const order=id=>db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  const due=()=>db.exec('UPDATE supplier_code_stock SET checked_at=NULL');
  return {db,order,item,due,make,stock,history};
}

test('В резерв попадает только готовый код. Не меняем первоначальный заказ и не выдаём дважды', async t=>{
  const {db,order,item,stock,make,history}=fixture(t);
  const old=order('old'), buyer=order('buyer'), other=order('other');
  assert.equal(stock.claim(buyer,gift),null);
  assert.ok(stock.reservedForAnother(555,'old'));
  await stock.poll();
  assert.equal(item().status,'ready');
  assert.equal(stock.claim(order('same-user'),gift),null);
  const app=make();
  assert.deepEqual(app.claim(buyer,gift),{ok:true,fromStock:true,supplierOrderId:'555'});
  assert.equal(app.claim(buyer,gift),null);
  assert.equal(app.claim(other,gift),null);
  assert.equal(app.reservedForAnother(555,'buyer'),false);
  assert.ok(app.reservedForAnother(555,'old'));
  const paid=order('buyer');
  assert.equal(paid.code,'STOCK-CODE');
  assert.equal(paid.status,'done');
  assert.equal(paid.sup_status,'completed');
  assert.equal(paid.sup_order_id,'555');
  assert.equal(paid.sup_cost_rub,397.88);
  assert.equal(paid.sup_cost_usd,4.75);
  assert.equal(paid.sup_attempts,0);
  assert.equal(paid.amount,buyer.amount);
  assert.equal(paid.code_revealed_at,null);
  assert.equal(item().assigned_order,'buyer');
  assert.equal(item().code,null);
  assert.deepEqual(order('old'),old);
  assert.deepEqual(order('other'),other);
  assert.deepEqual(history.list('old').map(e=>e.kind),['stock_ready','stock_assigned']);
  assert.deepEqual(history.list('buyer').map(e=>e.kind),['stock_used']);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM supplier_events').all()),/STOCK-CODE|BULK-CODE/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('Перезапуск, повтор после сетевой ошибки, ожидание кодов и ограничение частоты проверки',async t=>{
  const {make,order,item,due}=fixture(t);
  let count=0;
  const stock=make(async()=>{
    count++;
    if (count===1) throw Error('offline');
    return {...result,status:count===2?'processing':'completed',codes:[]};
  });
  const old=order('old');
  await assert.rejects(stock.poll(),/offline/);
  await stock.poll();
  assert.equal(count,1);
  due();
  await Promise.all([stock.poll(),stock.poll()]);
  assert.equal(count,2);
  assert.equal(item().status,'waiting');
  due();
  await stock.poll();
  assert.equal(item().status,'waiting');
  due();
  await make(async()=>({...result,codes:[{code:' ONE '}]})).poll();
  assert.equal(item().code,'ONE');
  assert.equal(item().status,'ready');
  due();
  await stock.poll();
  assert.equal(count,3);
  assert.deepEqual(order('old'),old);
});

test('Чужой номер, другой товар, возврат, несколько кодов и дубликат исключают автоматическую выдачу',async t=>{
  for (const [status,changes] of [
    ['review',{number:7}],['review',{category_id:'roblox_us'}],['review',{card_id:'1000_robux'}],
    ['review',{type:'game_topup'}],['review',{quantity:2}],['review',{charged_usd:7}],
    ['review',{codes:['x','y']}],['review',{codes:['bulk-code']}],['review',{codes:['a\nb']}],
    ['review',{codes:[' ']}],['refunded',{status:'refund'}],['failed',{status:'failed'}],
  ]) {
    const {make,item,order}=fixture(t);
    const stock=make(async()=>({...result,...changes}));
    await stock.poll();
    assert.equal(item().status,status);
    assert.equal(item().code,null);
    assert.equal(stock.claim(order('buyer'),gift),null);
    assert.equal(order('buyer').code,null);
    assert.equal(order('old').code,'BULK-CODE');
  }
});

test('Только новая оплаченная покупка того же лота, включая повторную проверку внутри транзакции',async t=>{
  const {db,stock,item,order}=fixture(t);
  const buyer=order('buyer');
  await stock.poll();
  for (const wrong of [null,{...gift,kind:'topups'},{...gift,supplier:'other'},{...gift,category_id:'other'},{...gift,card_id:'other'}])
    assert.equal(stock.claim(buyer,wrong),null);
  for (const [field,value] of Object.entries({
    game_id:'other',package_id:'r50',status:'refunded',payment_id:'manual-5',pay_method:'GIFT',amount:0,
    code:'ANOTHER',code_revealed_at:'now',sup_attempts:1,sup_status:'processing',sup_order_id:'111',sup_request:'{}',ny_award:'gift'
  })) {
    const change=db.prepare(`UPDATE orders SET ${field}=? WHERE id='buyer'`);
    change.run(value);
    assert.equal(stock.claim(buyer,gift),null,field);
    change.run(buyer[field]);
  }
  assert.equal(item().status,'ready');
  assert.ok(stock.claim(buyer,gift));
});

test('Сбой посреди выдачи не расходует код. Код, внесённый вручную в другой заказ, блокируется',async t=>{
  const {db,stock,item,order}=fixture(t);
  const buyer=order('buyer');
  await stock.poll();
  db.exec(`CREATE TRIGGER broken BEFORE UPDATE OF assigned_order ON supplier_code_stock
    BEGIN SELECT RAISE(ABORT,'simulated failure'); END`);
  assert.throws(()=>stock.claim(buyer,gift),/simulated failure/);
  assert.equal(item().status,'ready');
  assert.deepEqual(order('buyer'),buyer);
  db.exec("DROP TRIGGER broken; UPDATE orders SET code='STOCK-CODE' WHERE id='other'");
  assert.equal(stock.claim(buyer,gift),null);
  assert.equal(item().status,'review');
  assert.equal(order('buyer').code,null);
});
