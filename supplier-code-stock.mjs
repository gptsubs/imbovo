// Резерв существует только для уже оплаченных у поставщика подарочных карт,
// которые вручную отделили от исходного заказа. Здесь нет создания закупок.
export function createCodeStock({ db, inTx, history, getOrder }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplier_code_stock (
      id INTEGER PRIMARY KEY,
      origin_order TEXT NOT NULL REFERENCES orders(id),
      original_attempt INTEGER NOT NULL,
      game_id TEXT NOT NULL, package_id TEXT NOT NULL,
      supplier TEXT NOT NULL, supplier_order TEXT NOT NULL,
      category_id TEXT NOT NULL, card_id TEXT NOT NULL,
      cost_usd REAL NOT NULL, cost_rub REAL NOT NULL,
      original_request TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('waiting','ready','assigned','refunded','failed','review')),
      code TEXT, assigned_order TEXT UNIQUE REFERENCES orders(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')), checked_at TEXT, assigned_at TEXT,
      UNIQUE(supplier,supplier_order), UNIQUE(origin_order,original_attempt),
      CHECK(assigned_order IS NULL OR assigned_order<>origin_order),
      CHECK((status='assigned')=(assigned_order IS NOT NULL)),
      CHECK((status='ready')=(code IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS supplier_stock_ready ON supplier_code_stock(game_id,package_id,id) WHERE status='ready';
    CREATE INDEX IF NOT EXISTS supplier_stock_wait ON supplier_code_stock(checked_at) WHERE status='waiting';
  `);
  const reserved = db.prepare(`SELECT 1 FROM supplier_code_stock
    WHERE supplier='resellcodes' AND supplier_order=? AND assigned_order IS NOT ?`);
  const next = db.prepare(`SELECT id,supplier_order,category_id,card_id,origin_order,original_attempt,cost_usd
    FROM supplier_code_stock WHERE supplier='resellcodes' AND status='waiting'
    AND (checked_at IS NULL OR checked_at<=datetime('now',CASE WHEN created_at<datetime('now','-2 hours')
      THEN '-5 minutes' ELSE '-1 minute' END))
    ORDER BY checked_at,id LIMIT 1`);
  const mark = db.prepare(`UPDATE supplier_code_stock SET status=?,code=? WHERE id=? AND status='waiting'`);
  const duplicate = db.prepare(`SELECT 1 FROM orders WHERE
      (sup_supplier='resellcodes' AND sup_order_id=?) OR
      (code IS NOT NULL AND instr(char(10)||upper(trim(code))||char(10),char(10)||upper(?)||char(10))>0)
    UNION ALL SELECT 1 FROM supplier_code_stock WHERE status='ready' AND id<>? AND upper(code)=upper(?) LIMIT 1`);

  function record(item, status, code=null) {
    if (status==='ready' && duplicate.get(item.supplier_order,code,item.id,code)) status='review';
    if (!mark.run(status,status==='ready' ? code : null,item.id).changes) return;
    history.record(item.origin_order,'stock_'+status,{
      sid:'resellcodes',supplierOrderId:item.supplier_order,attempt:item.original_attempt,stockId:item.id,
    });
  }

  // Опрос резерва не меняет ни код, ни статус заказа, уже выданного другим поставщиком.
  // Время сохраняется до запроса. При сетевой ошибке повторяем позже, без нового списания.
  let polling=false;
  async function poll() {
    if (polling) return;
    const item=next.get();
    if (!item) return;
    polling=true;
    try {
      db.prepare("UPDATE supplier_code_stock SET checked_at=datetime('now') WHERE id=? AND status='waiting'").run(item.id);
      const r=await getOrder(item.supplier_order);
      if (!r || r.number==null || !r.status) return;
      inTx(()=>{
        if (String(r.number)!==item.supplier_order) return record(item,'review');
        if (r.status==='refund') return record(item,'refunded');
        if (r.status==='failed') return record(item,'failed');
        if (r.status!=='completed') return;
        if (r.type!=='gift_card' || r.category_id!==item.category_id || r.card_id!==item.card_id ||
            Number(r.quantity)!==1 || Number(r.charged_usd)!==item.cost_usd) return record(item,'review');
        // Иногда completed приходит раньше самого кода.
        if (!Array.isArray(r.codes) || !r.codes.length) return;
        const first=r.codes[0];
        const value=typeof first==='string' ? first : first?.code || first?.key;
        if (r.codes.length!==1 || r.keys?.length || typeof value!=='string' || value.length>2000 ||
            !value.trim() || /[\x00-\x1f\x7f]/.test(value.trim())) return record(item,'review');
        record(item,'ready',value.trim());
      });
    } finally { polling=false; }
  }

  const available=db.prepare(`SELECT s.* FROM supplier_code_stock s
    JOIN orders origin ON origin.id=s.origin_order
    WHERE s.status='ready' AND s.game_id=? AND s.package_id=? AND s.supplier='resellcodes'
      AND s.category_id=? AND s.card_id=? AND origin.user_id<>? AND origin.code IS NOT NULL
    ORDER BY s.id LIMIT 1`);
  const take=db.prepare(`UPDATE supplier_code_stock SET status='assigned',code=NULL,assigned_order=?,assigned_at=datetime('now')
    WHERE id=? AND status='ready' AND assigned_order IS NULL`);
  const deliver=db.prepare(`UPDATE orders SET status='done',updated_at=datetime('now'),code=?,code_set_at=datetime('now'),
      sup_supplier='resellcodes',sup_order_id=?,sup_status='completed',sup_cost_usd=?,sup_cost_rub=?,sup_cur='usd',
      sup_started_at=datetime('now'),sup_updated_at=datetime('now'),sup_error=NULL
    WHERE id=? AND user_id=? AND game_id=? AND package_id=? AND status='paid' AND code IS NULL AND code_revealed_at IS NULL
      AND sup_order_id IS NULL AND sup_status IS NULL AND sup_attempts=0 AND sup_request IS NULL
      AND amount>coalesce(pay_fee,0) AND ny_award IS NULL AND coalesce(pay_method,'') NOT IN ('BONUS','GIFT')
      AND payment_id IS NOT NULL AND payment_id<>'' AND payment_id NOT LIKE 'manual-%' AND payment_id NOT LIKE 'test-%'`);

  // Списание со склада и выдача выполняются в одной транзакции. Никому не
  // передаём сам код через журнал, результат функции или уведомление админа.
  function claim(o, spec) {
    if (o.status!=='paid' || o.sup_status || o.sup_attempts || o.code || spec?.supplier!=='resellcodes' ||
        spec.kind!=='giftcards') return null;
    const args=[o.game_id,o.package_id,spec.category_id,spec.card_id,o.user_id];
    if (!available.get(...args)) return null;
    return inTx(()=>{
      const s=available.get(...args);
      if (!s || s.origin_order===o.id) return null;
      if (duplicate.get(s.supplier_order,s.code,s.id,s.code)) {
        db.prepare("UPDATE supplier_code_stock SET status='review',code=NULL WHERE id=? AND status='ready'").run(s.id);
        history.record(s.origin_order,'stock_review',{sid:s.supplier,supplierOrderId:s.supplier_order,stockId:s.id});
        return null;
      }
      if (!deliver.run(s.code,s.supplier_order,s.cost_usd,s.cost_rub,o.id,o.user_id,o.game_id,o.package_id).changes) return null;
      if (!take.run(o.id,s.id).changes) throw new Error('Не удалось закрепить резервный код за заказом');
      const info={sid:s.supplier,supplierOrderId:s.supplier_order,stockId:s.id};
      history.record(s.origin_order,'stock_assigned',{...info,relatedOrder:o.id});
      history.record(o.id,'stock_used',{...info,relatedOrder:s.origin_order,costUsd:s.cost_usd,costRub:s.cost_rub});
      return {ok:true,fromStock:true,supplierOrderId:s.supplier_order};
    });
  }
  return { poll, claim, reservedForAnother:(number,orderId)=>!!reserved.get(String(number),orderId) };
}
