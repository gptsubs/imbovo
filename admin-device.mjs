// Отдельное доказательство владения браузером, только для уже вошедшего администратора.
// Удаление сеанса отзывает доверие, автоматическое открытие не продлевает его срок.
import { randomBytes, createHash } from 'node:crypto';
import { isIP } from 'node:net';

const digest = value => createHash('sha256').update(value).digest('hex');
const maxAge = 30 * 86400;
export function adminDevices({ db, secure, setCookie, now=Date.now }) {
  const name = secure ? '__Host-vg-admin-device' : 'vg_admin_device';
  db.exec(`CREATE TABLE IF NOT EXISTS admin_devices(
    session_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    proof_hash TEXT NOT NULL, expires INTEGER NOT NULL
  ) WITHOUT ROWID`);
  const remove = db.prepare('DELETE FROM admin_devices WHERE session_hash=?');
  const grant = db.prepare(`INSERT INTO admin_devices(session_hash,proof_hash,expires)
    SELECT s.token_hash,?,min(s.expires_at,?) FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND u.is_admin=1 AND u.is_banned=0 AND u.totp_on_at IS NOT NULL`);
  const lookup = db.prepare('SELECT proof_hash,expires FROM admin_devices WHERE session_hash=?');
  function forget(hash,res) {
    if (remove.run(hash).changes && res) setCookie(res,name,'',0);
  }
  function remember(hash,res,enabled) {
    forget(hash,res);
    if (!enabled) return;
    const secret=randomBytes(32).toString('base64url');
    if (grant.run(digest(secret),now()+maxAge*1000,hash).changes) setCookie(res,name,secret,maxAge,'/','Strict');
  }
  function sameClient(s,ip,ua) {
    return !!isIP(ip) && !!ua && s.adm_net===ip && s.adm_ua===digest(ua);
  }
  function check(s,cookies,ip,ua) {
    if (!s.is_admin || !s.totp_on_at || !sameClient(s,ip,ua)) return {allowed:false,remembered:false};
    const device=lookup.get(s.token_hash);
    if (!device) return {allowed:true,remembered:false};
    const proof=cookies[name];
    const valid=device.expires>now() && !!proof && device.proof_hash===digest(proof);
    return {allowed:valid,remembered:valid};
  }
  return {remember,forget,check,sameClient};
}
