import { BONUS_END, DAY, END, INITIAL, MSK, midnight } from './winter-rules.mjs';

// Отдельные таблицы акции. Дата запуска сохраняется один раз, рестарт сервера
// не открывает календарь заново и не сбрасывает паузу или остатки.
export function setupWinter(db, inTx, start, now) {
  inTx(() => {
    const cols = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c => c.name));
    for (const [name, type] of [['cart_id','TEXT'], ['ny_paid_at','INTEGER'], ['ny_bonus','INTEGER NOT NULL DEFAULT 0'],
      ['ny_award','INTEGER'], ['ny_budget','INTEGER NOT NULL DEFAULT 0'], ['ny_returned','INTEGER NOT NULL DEFAULT 0']]) {
      if (!cols.has(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${type}`);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS ny_buys ON orders(user_id,ny_paid_at) WHERE ny_paid_at IS NOT NULL;
      CREATE INDEX IF NOT EXISTS ny_orders ON orders(ny_award) WHERE ny_award IS NOT NULL;
      CREATE TABLE IF NOT EXISTS ny_config(
        id INTEGER PRIMARY KEY CHECK(id=1), starts INTEGER NOT NULL, paused INTEGER, reason TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 1, claim_end INTEGER NOT NULL, fund TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ny_members(
        user_id INTEGER PRIMARY KEY REFERENCES users(id), telegram TEXT NOT NULL UNIQUE,
        joined INTEGER NOT NULL, rules TEXT NOT NULL, frozen TEXT, extra_until INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS ny_visits(
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES ny_members(user_id),
        ip TEXT NOT NULL, dev TEXT NOT NULL, UNIQUE(user_id,ip,dev)
      );
      CREATE INDEX IF NOT EXISTS ny_visit_ip ON ny_visits(ip);
      CREATE INDEX IF NOT EXISTS ny_visit_dev ON ny_visits(dev);
      CREATE TABLE IF NOT EXISTS ny_matches(
        user_id INTEGER PRIMARY KEY REFERENCES users(id), earlier INTEGER NOT NULL REFERENCES ny_members(user_id),
        reason TEXT NOT NULL CHECK(reason IN ('ip','dev','both')), at INTEGER NOT NULL, allowed INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS ny_days(
        user_id INTEGER NOT NULL REFERENCES ny_members(user_id), day INTEGER NOT NULL, restored INTEGER NOT NULL,
        at INTEGER NOT NULL, PRIMARY KEY(user_id,day)
      );
      CREATE TABLE IF NOT EXISTS ny_tasks(
        user_id INTEGER NOT NULL REFERENCES ny_members(user_id), task TEXT NOT NULL, amount INTEGER NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY(user_id,task)
      );
      CREATE TABLE IF NOT EXISTS ny_pairs(
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES ny_members(user_id), secret TEXT NOT NULL,
        hash TEXT NOT NULL, client TEXT NOT NULL, nonce INTEGER NOT NULL DEFAULT 0, revealed INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS ny_current_pair ON ny_pairs(user_id) WHERE revealed IS NULL;
      CREATE TABLE IF NOT EXISTS ny_gifts(
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES ny_members(user_id), pair_id INTEGER NOT NULL REFERENCES ny_pairs(id),
        nonce INTEGER NOT NULL, roll INTEGER NOT NULL, tier INTEGER NOT NULL, stock TEXT NOT NULL, created INTEGER NOT NULL,
        chosen INTEGER, released INTEGER NOT NULL DEFAULT 0, UNIQUE(pair_id,nonce)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS ny_pending_gift ON ny_gifts(user_id) WHERE chosen IS NULL;
      CREATE INDEX IF NOT EXISTS ny_stock ON ny_gifts(tier,released);
      CREATE TABLE IF NOT EXISTS ny_awards(
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES ny_members(user_id), origin TEXT NOT NULL, gift_id INTEGER REFERENCES ny_gifts(id),
        item TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>=0), points INTEGER NOT NULL DEFAULT 0, contact TEXT,
        state TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, updated INTEGER NOT NULL, reviewer INTEGER
      );
      CREATE INDEX IF NOT EXISTS ny_my_awards ON ny_awards(user_id,id);
      CREATE UNIQUE INDEX IF NOT EXISTS ny_one_choice ON ny_awards(gift_id) WHERE gift_id IS NOT NULL AND state<>'returned';
      CREATE TABLE IF NOT EXISTS ny_recipients(
        award_id INTEGER PRIMARY KEY REFERENCES ny_awards(id), recipient TEXT NOT NULL, earlier INTEGER
      );
      CREATE INDEX IF NOT EXISTS ny_recipient ON ny_recipients(recipient);
      CREATE TABLE IF NOT EXISTS ny_budget_notices(
        percent INTEGER PRIMARY KEY, amount INTEGER NOT NULL, created INTEGER NOT NULL,
        retry_at INTEGER NOT NULL DEFAULT 0, sent INTEGER
      );
      CREATE TABLE IF NOT EXISTS ny_credits(
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES ny_members(user_id), source TEXT NOT NULL UNIQUE,
        amount INTEGER NOT NULL CHECK(amount>0), remaining INTEGER NOT NULL CHECK(remaining BETWEEN 0 AND amount),
        issued INTEGER NOT NULL, expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ny_wallet ON ny_credits(user_id,expires);
      CREATE TABLE IF NOT EXISTS ny_uses(
        credit_id INTEGER NOT NULL REFERENCES ny_credits(id), order_id TEXT NOT NULL REFERENCES orders(id),
        amount INTEGER NOT NULL CHECK(amount>0), PRIMARY KEY(credit_id,order_id)
      );
      CREATE INDEX IF NOT EXISTS ny_reserved ON ny_uses(order_id);
      CREATE TABLE IF NOT EXISTS ny_dispatch(
        order_id TEXT PRIMARY KEY REFERENCES orders(id), started INTEGER
      );
      CREATE TABLE IF NOT EXISTS ny_actions(
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, token TEXT NOT NULL, action TEXT NOT NULL, digest TEXT NOT NULL,
        result TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(user_id,token)
      );
      CREATE TABLE IF NOT EXISTS ny_changes(
        id INTEGER PRIMARY KEY, admin_id INTEGER NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ny_incidents(
        ref TEXT PRIMARY KEY, user_id INTEGER NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, resolved INTEGER
      );
      -- Отмена неоплаченного заказа снимает резерв с тех же начислений.
      -- Исходные сроки сохраняются, даже если отменяют заказ несколько раз.
      CREATE TRIGGER IF NOT EXISTS ny_unreserve AFTER UPDATE OF status ON orders
      WHEN NEW.ny_bonus>0 AND OLD.status='pending' AND NEW.status='canceled'
      BEGIN
        UPDATE ny_credits SET remaining=remaining+(
          SELECT amount FROM ny_uses WHERE credit_id=ny_credits.id AND order_id=NEW.id
        ) WHERE user_id=NEW.user_id AND id IN (SELECT credit_id FROM ny_uses WHERE order_id=NEW.id);
      END;
      -- При возврате выполненной оплаты восстанавливаем скидку с запасом на использование.
      -- Все пути смены статуса (включая вебхук и решение админа) проходят здесь один раз.
      CREATE TRIGGER IF NOT EXISTS ny_refund_paid AFTER UPDATE OF status ON orders
      WHEN NEW.ny_bonus>0 AND NEW.status IN ('canceled','refunded') AND OLD.status NOT IN ('canceled','refunded')
        AND NOT (OLD.status='pending' AND NEW.status='canceled')
      BEGIN
        INSERT INTO ny_credits(user_id,source,amount,remaining,issued,expires)
        VALUES(NEW.user_id,'refund:'||NEW.id,NEW.ny_bonus,NEW.ny_bonus,unixepoch()*1000,
          max(${BONUS_END},((unixepoch()*1000+${MSK})/${DAY}+8)*${DAY}-${MSK}))
        ON CONFLICT(source) DO NOTHING;
      END;
      -- Доставленный с опозданием заказ сохраняет исходную дату оплаты.
      -- Даём время на обмен покупателю и пригласившему его участнику, если
      -- именно этот заказ впервые выполнил условие задания про друга.
      CREATE TRIGGER IF NOT EXISTS ny_late_delivery AFTER UPDATE OF status ON orders
      WHEN NEW.status='done' AND OLD.status<>'done' AND NEW.ny_paid_at IS NOT NULL
        AND NEW.ny_paid_at<${END} AND NEW.ny_award IS NULL
        AND unixepoch(NEW.updated_at)*1000>=${END}
      BEGIN
        UPDATE ny_members SET extra_until=max(extra_until,unixepoch(NEW.updated_at)*1000+${3*DAY})
          WHERE user_id=NEW.user_id OR user_id IN (
            SELECT u.ref_by FROM users u JOIN ny_members m ON m.user_id=u.id, ny_config c
            WHERE u.id=NEW.user_id AND u.ref_by IS NOT NULL AND u.ref_by<>u.id
              AND unixepoch(u.created_at)>=c.starts/1000 AND unixepoch(u.created_at)<${END/1000}
              AND NEW.amount-coalesce(NEW.pay_fee,0)-NEW.ny_returned+coalesce(
                (SELECT amount FROM order_adjustments WHERE order_id=NEW.id AND state='paid'),0)>=300
              AND NEW.id=(SELECT id FROM orders WHERE user_id=NEW.user_id AND ny_paid_at IS NOT NULL
                ORDER BY ny_paid_at,rowid LIMIT 1)
          );
      END;
      -- Порог впервые набран несколькими позициями первой корзины друга.
      CREATE TRIGGER IF NOT EXISTS ny_late_cart AFTER UPDATE OF status ON orders
      WHEN NEW.cart_id IS NOT NULL AND NEW.status='done' AND OLD.status<>'done'
        AND NEW.ny_paid_at IS NOT NULL AND NEW.ny_paid_at<${END} AND NEW.ny_award IS NULL
        AND unixepoch(NEW.updated_at)*1000>=${END}
      BEGIN
        UPDATE ny_members SET extra_until=max(extra_until,unixepoch(NEW.updated_at)*1000+${3*DAY})
          WHERE user_id IN (
            SELECT u.ref_by FROM users u JOIN ny_members m ON m.user_id=u.id, ny_config c
            WHERE u.id=NEW.user_id AND u.ref_by IS NOT NULL AND u.ref_by<>u.id
              AND unixepoch(u.created_at)>=c.starts/1000 AND unixepoch(u.created_at)<${END/1000}
              AND NEW.cart_id=(SELECT cart_id FROM orders WHERE user_id=u.id AND ny_paid_at IS NOT NULL
                ORDER BY ny_paid_at,rowid LIMIT 1)
              AND (SELECT sum(max(0,o.amount-coalesce(o.pay_fee,0)-o.ny_returned+coalesce(a.amount,0)))
                FROM orders o LEFT JOIN order_adjustments a ON a.order_id=o.id AND a.state='paid'
                WHERE o.cart_id=NEW.cart_id AND o.user_id=u.id AND o.status='done' AND o.ny_paid_at IS NOT NULL
                  AND o.game_id<>'steam' AND o.ny_award IS NULL)>=300
          );
      END;
      CREATE TRIGGER IF NOT EXISTS ny_no_reuse BEFORE UPDATE OF status ON orders
      WHEN (OLD.ny_bonus>0 OR OLD.ny_award IS NOT NULL) AND OLD.status IN ('canceled','refunded')
        AND NEW.status NOT IN ('canceled','refunded')
      BEGIN SELECT RAISE(ABORT,'NY_ORDER_CLOSED'); END;
    `);
    // Уровень фиксируется в момент обмена. Прежние выдачи не уменьшают фонд повторно.
    if (!db.prepare('PRAGMA table_info(ny_awards)').all().some(col=>col.name==='stock_tier')) {
      db.exec('ALTER TABLE ny_awards ADD COLUMN stock_tier INTEGER');
    }
    db.exec(`CREATE INDEX IF NOT EXISTS ny_stock_shop ON ny_awards(stock_tier)
      WHERE stock_tier IS NOT NULL AND state<>'returned'`);
    if (start && !db.prepare('SELECT 1 FROM ny_config').get()) {
      const ms = start === 'now' ? now : Date.parse(start);
      if (!(ms >= Date.parse('2026-12-16T00:00:00+03:00') && ms < END)) throw new Error('Проверьте NY_EVENT_START');
      db.prepare('INSERT INTO ny_config(id,starts,claim_end,fund) VALUES(1,?,?,?)').run(ms, END, JSON.stringify(INITIAL));
    }
  });
}

export function createBonusWallet(db, clock, fail) {
  const credits = db.prepare(`SELECT id,remaining,expires FROM ny_credits WHERE user_id=? AND remaining>0 AND expires>? ORDER BY expires,id`);
  function balance(uid) {
    const lots = credits.all(uid, clock());
    const expires = lots[0]?.expires || null;
    return { amount: lots.reduce((s,x) => s + x.remaining,0), expires,
      expiring: lots.filter(x => x.expires === expires).reduce((s,x) => s + x.remaining,0) };
  }
  // Никаких записей в balance_tx. Бонусы нельзя вывести или начислить рублями.
  function grant(uid, award, amount) {
    const now = clock();
    db.prepare('INSERT INTO ny_credits(user_id,source,amount,remaining,issued,expires) VALUES(?,?,?,?,?,?)')
      .run(uid, 'award:' + award, amount, amount, now, Math.max(BONUS_END, midnight(now) + 8 * DAY));
  }
  // Вызывается внутри той же транзакции, что вставляет заказ и списывает денежную часть.
  function spend(uid, id, amount) {
    if (!amount) return;
    if (!Number.isSafeInteger(amount) || amount < 0) fail('Проверьте сумму бонусов.');
    let rest = amount;
    for (const c of credits.all(uid, clock())) {
      const used = Math.min(c.remaining, rest);
      db.prepare('UPDATE ny_credits SET remaining=remaining-? WHERE id=?').run(used,c.id);
      db.prepare('INSERT INTO ny_uses(credit_id,order_id,amount) VALUES(?,?,?)').run(c.id,id,used);
      rest -= used;
      if (!rest) return;
    }
    fail('Бонусный баланс изменился. Обновите сумму заказа.', 'BONUS_CHANGED');
  }
  return { balance, grant, spend };
}
