import { digest } from './winter-rules.mjs';

// Только посещения акции. IP и браузер в одной строке относятся к одному запросу.
// Совпадения из разных сеансов нельзя складывать в основание для блокировки.
export function createWinterAccess(db) {
  const match = db.prepare('SELECT * FROM ny_matches WHERE user_id=?');
  const first = db.prepare('SELECT min(id) id FROM ny_visits WHERE user_id=?');
  const record = db.prepare('INSERT OR IGNORE INTO ny_visits(user_id,ip,dev) VALUES(?,?,?)');
  const find = db.prepare(`SELECT v.user_id, CASE WHEN v.ip=$ip AND v.dev=$dev AND $ip<>'' AND $dev<>'' THEN 'both'
      WHEN v.dev=$dev AND $dev<>'' THEN 'dev' ELSE 'ip' END reason
    FROM ny_visits v
    WHERE v.user_id<>$uid AND ((v.ip=$ip AND $ip<>'') OR (v.dev=$dev AND $dev<>''))
      AND (SELECT min(id) FROM ny_visits WHERE user_id=v.user_id)<$rank
      AND NOT EXISTS (SELECT 1 FROM ny_matches WHERE user_id=v.user_id AND reason='both' AND allowed=0)
    ORDER BY reason='both' DESC, reason='dev' DESC, v.id LIMIT 1`);
  const save = db.prepare(`INSERT INTO ny_matches(user_id,earlier,reason,at) VALUES(?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET earlier=excluded.earlier,reason=excluded.reason,at=excluded.at
    WHERE ny_matches.allowed=0 AND ny_matches.reason<>'both' AND excluded.reason='both'`);
  const blocked = m => m?.reason==='both' && !m.allowed;
  // Порядок задаётся вступлением, в том числе при одинаковой миллисекунде.
  // До вступления посетитель не занимает браузер и сеть для других покупателей.
  const signature = ctx => [ctx?.ip ? digest('ip:'+ctx.ip) : '',ctx?.dev ? digest('dev:'+ctx.dev) : ''];
  function observe(uid, ctx, joined, now) {
    const old = match.get(uid);
    if (blocked(old) || (!ctx?.ip && !ctx?.dev)) return old;
    const [ip,dev] = signature(ctx);
    const rank = first.get(uid).id ?? Number.MAX_SAFE_INTEGER;
    const hit = find.get({ip,dev,uid,rank});
    if (hit && (!old || hit.reason==='both' && !old.allowed)) save.run(uid,hit.user_id,hit.reason,now);
    const current = hit ? match.get(uid) : old;
    if (joined && !blocked(current)) record.run(uid,ip,dev);
    return current;
  }
  const previous = db.prepare(`SELECT a.user_id FROM ny_recipients r JOIN ny_awards a ON a.id=r.award_id
    WHERE r.recipient=? AND a.state<>'returned' AND a.user_id<>? ORDER BY r.award_id LIMIT 1`);
  function recipient(uid,it,details) {
    // У кода в профиле и активации нет внешнего получателя на этапе выбора.
    if (!details?.data.account) return null;
    const { account, sum, currency, ...extra } = details.data;
    // Для Steam сумма не является частью логина, а для игровых UID важны игра и сервер.
    const key = digest(JSON.stringify([it.gameId,account.toLowerCase(),extra]));
    return { key, earlier:previous.get(key,uid)?.user_id || null };
  }
  return { observe, blocked, recipient, get:uid=>match.get(uid),
    join:(uid,ctx)=>record.run(uid,...signature(ctx)) };
}
