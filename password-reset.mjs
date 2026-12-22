// «Забыли пароль?»: код из письма доказывает, что почта ваша, и вместе с ним сохраняется новый пароль.
// Код, а не ссылка: покупатель остаётся в том же окне и продолжает заказ. В базе лежит только хеш кода.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const TTL = 15 * MIN;    // столько действует код
const PAUSE = MIN;       // не чаще письма в минуту на аккаунт
const TRIES = 5;         // столько ошибок выдерживает код
// Письма: на один аккаунт, с одного адреса, со всего сайта. У Resend бесплатно 100 писем в день.
const USER_HOUR = 4, USER_DAY = 8, IP_HOUR = 10, SITE_DAY = 90;

const digest = (salt, code) => createHash('sha256').update(`vaigame-reset:${salt}:${code}`).digest();

export function letter(code) {
  const text = `Ваш код для нового пароля на Vaigame: ${code}

Введите его в окне на сайте vaigame.com. Код действует 15 минут.

Не запрашивали код? Ничего не делайте: пароль останется прежним.
Никому не сообщайте этот код. Поддержка его не спрашивает.

Vaigame, донат в игры
Вопросы: support@vaigame.com`;
  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Код для нового пароля</title></head>
<body style="margin:0;padding:24px 12px;background:#f1f2f4;color:#17181c;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background:#ffffff;border-radius:18px"><tr><td style="padding:30px 28px">
<p style="margin:0 0 22px;font-size:18px;line-height:24px;font-weight:bold">Vaigame</p>
<p style="margin:0 0 8px;font-size:16px;line-height:24px">Ваш код для нового пароля:</p>
<p style="margin:0 0 18px;font-size:36px;line-height:44px;font-weight:bold;letter-spacing:6px">${code}</p>
<p style="margin:0 0 22px;font-size:16px;line-height:24px">Введите его в окне на сайте vaigame.com. Код действует 15 минут.</p>
<p style="margin:0;font-size:14px;line-height:21px;color:#5f6470">Не запрашивали код? Ничего не делайте: пароль останется прежним. Никому не сообщайте этот код. Поддержка его не спрашивает.</p>
</td></tr></table>
<p style="margin:16px 0 0;font-size:13px;line-height:20px;color:#5f6470">Vaigame, донат в игры<br>Вопросы: <a href="mailto:support@vaigame.com" style="color:#5f6470">support@vaigame.com</a></p>
</td></tr></table>
</body></html>`;
  return { subject: `Код ${code} для нового пароля на Vaigame`, text, html };
}

export function createPasswordReset({ db, mailer, httpError, onFail = () => {}, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS password_codes (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    ip TEXT,
    at INTEGER NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0,
    used INTEGER NOT NULL DEFAULT 0
  )`);
  const count = (since, column, value) => db.prepare(
    `SELECT COUNT(*) n FROM password_codes WHERE at > ?${column ? ` AND ${column} = ?` : ''}`).get(...(column ? [since, value] : [since])).n;
  // Если просили ещё одно письмо, подходит код из любого: первое могло прийти позже второго.
  const live = userId => db.prepare('SELECT * FROM password_codes WHERE user_id = ? AND used = 0 AND tries < ? AND at > ? ORDER BY at DESC')
    .all(userId, TRIES, now() - TTL);

  // Отправить код. wait — через сколько секунд можно просить следующий; sent: false — нового письма нет, подойдёт код из прежнего.
  async function request(user, ip) {
    const t = now(), last = live(user.id)[0];
    if (last && t - last.at < PAUSE) return { sent: false, wait: Math.ceil((last.at + PAUSE - t) / 1000) };
    if (count(t - HOUR, 'user_id', user.id) >= USER_HOUR || count(t - DAY, 'user_id', user.id) >= USER_DAY || count(t - HOUR, 'ip', ip) >= IP_HOUR) {
      const note = 'Мы уже отправили несколько писем. Проверьте папку «Спам» или попробуйте через час.';
      if (last) return { sent: false, wait: PAUSE / 1000, note };
      throw httpError(429, note, 'LIMIT');
    }
    if (count(t - DAY) >= SITE_DAY) { onFail('дневной лимит писем'); throw httpError(503, 'Сейчас письма не отправляются. Напишите в поддержку.', 'MAIL'); }
    db.prepare('DELETE FROM password_codes WHERE at < ?').run(t - 2 * DAY);
    const code = String(randomInt(1e6)).padStart(6, '0'), salt = randomBytes(16).toString('hex');
    // Записываем до отправки: два одновременных запроса не отправят два письма.
    const id = Number(db.prepare('INSERT INTO password_codes (user_id, salt, hash, ip, at) VALUES (?, ?, ?, ?, ?)')
      .run(user.id, salt, digest(salt, code).toString('hex'), ip, t).lastInsertRowid);
    try { await mailer.send({ to: user.email, ...letter(code), idem: `password-code/${salt}` }); }
    catch (e) {
      // Отказ — письма точно нет. После сбоя связи оно ещё может прийти: код оставляем, но минуту ждать не просим.
      if (e.again === false) db.prepare('DELETE FROM password_codes WHERE id = ?').run(id);
      else db.prepare('UPDATE password_codes SET at = at - ? WHERE id = ?').run(PAUSE, id);
      onFail(e.message);
      throw httpError(502, 'Письмо не отправилось. Попробуйте ещё раз через минуту или напишите в поддержку.', 'MAIL');
    }
    return { sent: true, wait: PAUSE / 1000 };
  }

  // Код верный — молчит, иначе бросает ошибку. Ошибка засчитывается всем действующим кодам аккаунта.
  function check(userId, input) {
    const code = String(input ?? '').replace(/\D/g, '');
    if (code.length !== 6) throw httpError(400, 'Введите 6 цифр из письма.', 'CODE');
    const rows = userId ? live(userId) : [];
    if (!rows.length) throw httpError(400, 'Этот код уже не действует. Запросите новый.', 'CODE');
    if (rows.some(r => timingSafeEqual(digest(r.salt, code), Buffer.from(r.hash, 'hex')))) return;
    for (const r of rows) db.prepare('UPDATE password_codes SET tries = tries + 1 WHERE id = ?').run(r.id);
    const left = TRIES - 1 - Math.min(...rows.map(r => r.tries));
    throw httpError(400, left ? `Код не подошёл. Проверьте цифры в письме. Осталось попыток: ${left}.`
      : 'Код не подошёл, попытки закончились. Запросите новый.', 'CODE');
  }
  const done = userId => db.prepare('UPDATE password_codes SET used = 1 WHERE user_id = ?').run(userId);

  return { on: mailer.on, request, check, done };
}
