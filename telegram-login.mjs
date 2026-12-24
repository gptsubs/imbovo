// Вход, регистрация и привязка Telegram через бота. Сайт даёт личную ссылку, человек нажимает в боте «Старт»
// и подтверждает, что это он. Войти может только тот браузер, который просил ссылку. Ссылку и QR-код мог увидеть
// посторонний и подтвердить своим Telegram. Поэтому при привязке и при входе с компьютера сайт спрашивает, чей он.
import { createHash, randomBytes } from 'node:crypto';

const TTL = 15 * 60e3, KEEP = 24 * 3600e3;
const START = /^\/start(?:@\w+)?\s+in_([\w-]{24})$/, PRESS = /^tg:(yes|no|out):([\w-]{43})$/;
const NOT_ME = 'Это не я';
const digest = s => createHash('sha256').update(String(s)).digest('base64url');
// Человек узнаёт свой профиль, но чужую почту целиком не видит.
const profileName = ({ name, email }) => [...name.replace(/[\p{C}\s]+/gu,' ').trim()].slice(0,40).join('')
  + (email ? ` (${email.split('@')[0].slice(0,2)}•••${email.slice(email.lastIndexOf('@'))})` : '');

// event(id) — открыт ли покупателю новогодний ивент, empty(id) — пустой ли профиль.
// link, unlink и signIn могут отказать: их текст видит и бот, и сайт.
export function createTelegramLogin({ db, httpError, bot, send, link, unlink, endSession, revoke, empty, event = () => false, now = Date.now }) {
  // token и browser — отпечатки: сама ссылка и cookie браузера в базу не попадают.
  // consent — нужно ли «Да» на сайте. entered и mail — в какой профиль вошли и была ли у него тогда почта: чтобы отменить чужой вход.
  db.exec(`CREATE TABLE IF NOT EXISTS tg_logins(
      token TEXT PRIMARY KEY, browser TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      device TEXT NOT NULL, consent INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'wait' CHECK(state IN ('wait','yes','no')),
      tg TEXT, name TEXT NOT NULL DEFAULT '', nick TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', session TEXT,
      entered INTEGER, mail INTEGER, expires INTEGER NOT NULL)`);
  const find = db.prepare('SELECT * FROM tg_logins WHERE token=?');
  const owner = db.prepare(`SELECT u.id,u.name,u.email FROM identities i JOIN users u ON u.id=i.user_id
    WHERE i.provider='telegram' AND i.subject=?`);
  const person = db.prepare('SELECT id,name,email FROM users WHERE id=?');
  const close = (row, note) => db.prepare("UPDATE tg_logins SET state='no',note=? WHERE token=?").run(note,row.token);
  const alive = row => row.expires > now();
  const linkedTo = (row, id) => owner.get(row.tg)?.id === id;

  // ── Сайт ──
  // Гостя впускаем, вошедшему (link) привязываем Telegram к его профилю. phone — сайт открыт на телефоне, QR-кода на экране нет.
  function begin({ user, link:linking, phone, browser, device }) {
    if (!bot) throw httpError(503,'Вход через бота сейчас недоступен. Войдите другим способом.');
    if (linking && !user) throw httpError(401,'Войдите в аккаунт.');
    if (!linking && user) return { user };
    if (linking && db.prepare("SELECT 1 FROM identities WHERE provider='telegram' AND user_id=?").get(user.id))
      throw httpError(409,'Telegram уже привязан к вашему профилю. Обновите страницу.');
    const key = randomBytes(18).toString('base64url'), start = 'in_' + key;
    db.prepare('DELETE FROM tg_logins WHERE expires<?').run(now() - KEEP);
    db.prepare('INSERT INTO tg_logins(token,browser,user_id,device,consent,expires) VALUES(?,?,?,?,?,?)')
      .run(digest(key),digest(browser),linking ? user.id : null,device,+(linking || !phone),now() + TTL);
    // Второй адрес открывает приложение напрямую, если сайт t.me недоступен.
    return { start, url:`https://t.me/${bot}?start=${start}`, app:`tg://resolve?domain=${bot}&start=${start}`, left:TTL };
  }
  // Браузер спрашивает, подтвердил ли человек вход. signIn создаёт сеанс в этом же ответе.
  // agree — что человек ответил на сайте на вопрос «Это ваш Telegram?»: да, нет или ещё не ответил (undefined).
  function check({ user, browser, start, agree, signIn }) {
    const row = find.get(digest(String(start).slice(3)));
    if (!row) return { state:'old' };
    // Пока ждали, вошли в другой вкладке или другим способом.
    if (user && !row.user_id) return { state:'ok', user };
    if (row.user_id && !user) throw httpError(401,'Войдите в аккаунт.');
    if (!browser) return { state:'no', text:'Браузер не сохранил cookie, поэтому войти через Telegram не получится. Разрешите cookie или войдите по почте.' };
    if (row.browser !== digest(browser) || row.user_id !== (user?.id ?? null)) return { state:'old' };
    const refuse = text => { close(row,text); return { state:'no', text }; };
    if (row.state === 'no') return { state:'no', text:row.note };
    const done = row.user_id && row.state === 'yes' && linkedTo(row,row.user_id); // прошлый ответ мог не дойти
    if (!done && !alive(row)) return { state:'old' };
    if (row.state === 'wait') return { state:'wait', open:!!row.tg };
    // Ответ о входе тоже мог не дойти. Сеанс, о котором браузер не узнал, завершаем и впускаем в тот же профиль.
    // Если этот сеанс уже завершил сам хозяин, второй раз не впускаем.
    if (row.session && !(linkedTo(row,row.entered) && endSession(row.session))) return { state:'old' };
    try {
      if (agree === false) {
        if (done) unlink(row.user_id);
        return refuse((row.user_id ? 'Telegram не привязан.' : 'Вход отменён.') + ' Вашу ссылку или код открыл кто-то другой. Никому их не показывайте.');
      }
      if (row.consent && !agree && !done && !row.session) return { state:'ask', name:row.name, nick:row.nick };
      if (row.user_id) {
        if (!done) link(row.user_id,row.tg);
        return { state:'ok', event:event(row.user_id) };
      }
      const result = signIn({ subject:row.tg, email:null, name:row.name });
      db.prepare('UPDATE tg_logins SET session=?,entered=?,mail=coalesce(mail,?) WHERE token=?')
        .run(result.session,result.id,+!!result.email,row.token);
      return { state:'ok', user:result };
    } catch (e) {
      if (!e.status) throw e;
      return refuse(e.message);
    }
  }

  // Хозяин профиля закрыл другие сеансы, сменил пароль или отвязал Telegram: подтверждённый, но ещё не выполненный вход отменяем тоже.
  const cancel = uid => db.prepare(`UPDATE tg_logins SET state='no',note='Вход отменили на сайте.' WHERE state='yes' AND user_id IS NULL AND session IS NULL
    AND tg IN (SELECT subject FROM identities WHERE provider='telegram' AND user_id=?)`).run(uid);

  // ── Бот ──
  // Ответ бота: text, rows — кнопки под сообщением.
  // Имя профиля придумывает покупатель. Отмечаем его как код, чтобы в чате оно не стало ссылкой.
  const about = (text, who, more = {}) => {
    const mark = profileName(who);
    return { text:text.replace('%',() => mark), entities:[{ type:'code', offset:text.indexOf('%'), length:mark.length }], ...more };
  };
  const button = (text, act, row) => ({ text, callback_data:`tg:${act}:${row.token}` });
  const OLD = { text:'Ссылка устарела. Вернитесь на сайт и нажмите кнопку Telegram ещё раз.' };
  const LATE = { text:'Прошло больше суток, отсюда уже не отменить. Напишите сюда, мы поможем.' };
  const SAFE = '\n\nНе открывайте ссылки на бота, которые вам прислали другие люди.';
  function ask(row, tg) {
    const who = row.user_id ? person.get(row.user_id) : owner.get(tg);
    const yes = row.user_id ? 'Да, это мой профиль' : who ? 'Да, войти' : 'Создать профиль';
    const lines = [row.user_id ? '🔗 Привязка Telegram на vaigame.com' : who ? '🔐 Вход на vaigame.com' : '👋 Регистрация на vaigame.com', '',
      ...(who ? ['Профиль: %'] : []), 'Устройство: ' + row.device, '',
      (row.user_id ? 'Это ваш профиль?' : who ? 'Это вы?' : 'Создадим вам профиль с этим Telegram.') + ` Нажмите «${yes}».`, '',
      `Если вы сейчас ничего не нажимали на сайте или ссылку вам прислали, нажмите «${NOT_ME}».`,
      ...(who ? [] : ['', `Уже покупали у нас и входили по почте? Тоже нажмите «${NOT_ME}», потом войдите на сайте по почте и привяжите Telegram в профиле.`])];
    const more = { rows:[[button(yes,'yes',row)],[button(NOT_ME,'no',row)]] };
    return who ? about(lines.join('\n'),who,more) : { text:lines.join('\n'), ...more };
  }
  function ready(row) {
    const more = { rows:[[button(row.user_id ? 'Это не мой профиль' : 'Это был не я','out',row)]] };
    const step = act => `👍 Остался один шаг. Вернитесь в браузер и нажмите «Да, ${act}».`;
    if (row.user_id) return about((linkedTo(row,row.user_id) ? '✅ Готово, Telegram привязан.' : step('привязать')) + '\n\nПрофиль: %',person.get(row.user_id),more);
    if (row.consent && !row.session) return { text:step('войти'), ...more };
    return { text:'✅ Готово, вход подтверждён.' + (event(owner.get(row.tg)?.id) ? '\n\nНовогодний ивент уже открыт.' : '')
      + '\n\nВернитесь в браузер, страница обновится сама.', ...more };
  }
  function opened(row, tg, name, nick) {
    if (row?.state === 'yes' && row.tg === tg) return ready(row);
    if (row?.state !== 'wait' || !alive(row)) return OLD;
    // Пустой профиль, случайно созданный входом через Telegram, привязке не мешает.
    const other = row.user_id && owner.get(tg);
    if (other && other.id !== row.user_id && !empty(other.id)) {
      close(row,'Этот Telegram уже привязан к другому профилю Vaigame. Выйдите из этого профиля и войдите через Telegram или напишите в поддержку.');
      return about('Этот Telegram уже привязан к другому профилю: %\n\nЧтобы попасть в него, выйдите на сайте и войдите через Telegram. Нужен именно новый профиль? Напишите сюда, мы поможем.',other);
    }
    // Пока вход не подтверждён, действует последний, кто нажал «Старт».
    db.prepare('UPDATE tg_logins SET tg=?,name=?,nick=? WHERE token=?').run(tg,name,nick,row.token);
    return ask(row,tg);
  }
  function answer(row, tg, act) {
    if (!row && act === 'out') return LATE;
    if (row?.tg !== tg) return OLD;
    if (act === 'out') return undo(row);
    if (row.state === 'yes') return ready(row);
    if (row.state === 'no') return { text:'Уже отменено. Чтобы попробовать ещё раз, вернитесь на сайт.' };
    if (!alive(row)) return OLD;
    if (act === 'no') {
      close(row,row.user_id ? 'Привязку отменили в Telegram.' : 'Вход отменили в Telegram. Если вы уже покупали у нас, войдите по почте.');
      return { text:'Отменено.' + SAFE };
    }
    // На возвращение в браузер снова есть 15 минут.
    db.prepare("UPDATE tg_logins SET state='yes',expires=? WHERE token=?").run(now() + TTL,row.token);
    return ready(row);
  }
  // «Это был не я»: посторонний мог прислать свою ссылку, чтобы войти в чужой профиль.
  function undo(row) {
    if (row.state === 'no') return { text:'Уже отменено.' };
    if (!row.user_id) {
      // Telegram уже отвязали. Кто из двоих хозяин профиля, бот не знает, поэтому ничего не меняет.
      if (row.session && !linkedTo(row,row.entered)) return { text:'Этот Telegram больше не привязан к профилю, в который входили. Напишите сюда, мы проверим и поможем.' };
      close(row,'Вход отменили в Telegram.');
      if (row.session) revoke({ uid:row.entered, tg:row.tg, since:row.expires - TTL, mail:!!row.mail });
      return { text:(row.session ? 'Вход отменён. Профиль закрыт на всех устройствах, способы входа, добавленные после этого, убраны. Если на балансе были деньги или в покупках коды, напишите сюда, мы проверим.' : 'Вход отменён.') + SAFE };
    }
    if (linkedTo(row,row.user_id)) try { unlink(row.user_id); } catch (e) {
      if (!e.status) throw e;
      return { text:e.message + '\n\nНапишите сюда, мы поможем.' };
    }
    close(row,'Привязку отменили в Telegram.');
    return about('Отменено. Telegram не привязан к профилю: %' + SAFE,person.get(row.user_id));
  }

  const message = ({ text, entities, rows }) => ({ text, disable_web_page_preview:true, ...(entities ? { entities } : {}),
    ...(rows ? { reply_markup:{ inline_keyboard:rows } } : {}) });
  async function handle(update) {
    const cb = update.callback_query, msg = cb ? cb.message : update.message;
    if (!msg?.chat) return false;
    const press = cb && String(cb.data).match(PRESS), start = !cb && String(msg.text || '').trim().match(START);
    if (!press && !start) return false;
    // Номер чата совпадает с номером человека только в личной переписке. Из групп команды не принимаем.
    const { from } = cb || msg, tg = String(msg.chat.id);
    if (String(from?.id) !== tg) return true;
    if (press) {
      await send('answerCallbackQuery',{ callback_query_id:cb.id }).catch(() => {});
      await send('editMessageText',{ chat_id:tg, message_id:msg.message_id, ...message(answer(find.get(press[2]),tg,press[1])) });
    } else {
      const name = [from.first_name,from.last_name].filter(Boolean).join(' ') || from.username || '';
      await send('sendMessage',{ chat_id:tg, ...message(opened(find.get(digest(start[1])),tg,name,from.username || '')) });
    }
    return true;
  }
  return { on:!!bot, begin, check, cancel, handle };
}
