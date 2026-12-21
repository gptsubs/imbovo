// Загруженные файлы находятся вне public. До подтверждения Telegram они нужны
// для повтора из очереди, после подтверждения достаточно Telegram file_id.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const SUPPORT_LIMIT = 20 * 1024 * 1024;
export const SUPPORT_CHUNK = 768 * 1024;
export const SUPPORT_MAX_FILES = 10;
const PHOTO_LIMIT = 10 * 1024 * 1024;
const TOKEN = /^[a-f0-9]{40}$/;
const HOUR = 3600_000;

export function safeName(s, fallback = 'file') {
  const name = String(s || '').replace(/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '').slice(-160).toWellFormed();
  return name || fallback;
}

export function imageType(b) {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export const canPreview = f => f.type === 'photo' || (f.type === 'document' &&
  (/^image\/(png|jpe?g|gif|webp)$/i.test(f.mime) || /\.(png|jpe?g|gif|webp)$/i.test(f.file_name)));

// Внутри nginx обычный лимит тела 1 МБ. Передаём двоичные части и проверяем
// смещение. Чужой сеанс не может продолжить загрузку или прикрепить её к другому диалогу.
export function createUploads({ db, dir, httpError }) {
  db.exec(`CREATE TABLE IF NOT EXISTS support_uploads (
    token TEXT PRIMARY KEY, actor TEXT NOT NULL, thread_id INTEGER NOT NULL REFERENCES support_threads(id),
    file_name TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL, claimed INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID`);
  if (dir) fs.mkdirSync(dir, {recursive:true, mode:0o700});
  const pathname = key => {
    if (!dir || typeof key !== 'string' || !TOKEN.test(key)) throw httpError(404, 'Вложение не найдено.');
    return path.join(dir,key);
  };
  const lookup = db.prepare('SELECT * FROM support_uploads WHERE token=? AND actor=? AND thread_id=? AND claimed=0 AND created>?');
  const get = (id, actor, key) => {
    if (!actor || typeof key !== 'string' || !TOKEN.test(key)) throw httpError(400, 'Неизвестная загрузка.');
    const row = lookup.get(key, actor, id, Date.now() - HOUR);
    if (!row) throw httpError(409, 'Файл не найден или срок загрузки истёк. Прикрепите файл заново.');
    return row;
  };
  function start(id, actor, {name,size}, reopen=false) {
    if (!dir || !actor) throw httpError(403, 'Загрузка недоступна.');
    if (!db.prepare('SELECT 1 FROM support_threads WHERE id=? AND (closed=0 OR ?=1)').get(id,+reopen)) throw httpError(409, 'Обращение закрыто или не найдено.');
    if (typeof name !== 'string' || !name.trim() || !Number.isSafeInteger(size) || size < 1 || size > SUPPORT_LIMIT)
      throw httpError(400, 'Выберите непустой файл размером до 20 МБ.');
    const pending = db.prepare('SELECT count(*) n,coalesce(sum(size),0) size FROM support_uploads WHERE actor=? AND claimed=0 AND created>?')
      .get(actor, Date.now() - HOUR);
    if (pending.n >= 100 || pending.size + size > 5 * SUPPORT_LIMIT) throw httpError(429, 'Слишком много незавершённых загрузок.');
    const token = randomBytes(20).toString('hex');
    db.prepare('INSERT INTO support_uploads(token,actor,thread_id,file_name,size,created) VALUES(?,?,?,?,?,?)')
      .run(token, actor, id, safeName(name), size, Date.now());
    fs.writeFileSync(pathname(token), '', {mode:0o600, flag:'wx'});
    return { token, chunk: SUPPORT_CHUNK };
  }
  function append(id, actor, token, offset, bytes) {
    const row = get(id, actor, token);
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > SUPPORT_CHUNK || !Number.isSafeInteger(offset) ||
        offset < 0 || offset + bytes.length > row.size) throw httpError(400, 'Некорректная часть файла.');
    const file = pathname(token);
    const current = fs.statSync(file).size;
    if (current !== offset) throw httpError(409, 'Неверное смещение файла. Повторите отправку.');
    fs.appendFileSync(file, bytes);
    return { received: current + bytes.length };
  }
  // Вызывается внутри той же транзакции, что и запись ответа.
  function claim(id, actor, tokens, asFiles) {
    if (!Array.isArray(tokens) || tokens.length > SUPPORT_MAX_FILES || tokens.length !== new Set(tokens).size)
      throw httpError(400, 'В ответе может быть до 10 разных вложений.');
    let total = 0;
    const files = tokens.map(key => {
      const row = get(id, actor, key);
      total += row.size;
      if (total > SUPPORT_LIMIT) throw httpError(413, 'Общий размер вложений не должен превышать 20 МБ.');
      const file = pathname(key);
      if (fs.statSync(file).size !== row.size) throw httpError(409, 'Загрузка ещё не завершена.');
      const fd = fs.openSync(file,'r'), head = Buffer.alloc(12);
      try { fs.readSync(fd,head,0,head.length,0); } finally { fs.closeSync(fd); }
      const mime = imageType(head);
      const photo = !asFiles && (mime === 'image/png' || mime === 'image/jpeg') && row.size <= PHOTO_LIMIT;
      db.prepare('UPDATE support_uploads SET claimed=1 WHERE token=?').run(key);
      return { type:photo ? 'photo' : 'document', fileName:row.file_name, size:row.size, mime, key };
    });
    // В Telegram нельзя смешать документы с фотографиями в одном альбоме.
    if (files.some(x => x.type === 'document')) for (const f of files) f.type='document';
    return files;
  }
  const read = key => fs.promises.readFile(pathname(key));
  function remove(key) {
    try {
      fs.rmSync(pathname(key), {force:true});
      db.prepare('DELETE FROM support_uploads WHERE token=?').run(key);
    } catch (e) { console.warn('support cleanup', e.code || 'error'); }
  }
  function cleanup() {
    // Отменённые черновики удаляем через час. Для недоставленных
    // вложений оставляем неделю на разбор, активную очередь не трогаем.
    if (!dir) return;
    const expired = db.prepare(`SELECT u.token FROM support_uploads u WHERE (u.claimed=0 AND u.created<?)
      OR (u.claimed=1 AND NOT EXISTS(SELECT 1 FROM support_media f JOIN support_messages m ON m.id=f.message_id
        JOIN support_threads t ON t.id=m.thread_id
        WHERE f.local_key=u.token AND (m.delivery='queued' OR u.created>? OR (t.chat_id LIKE 'web:%' AND u.created>?))))`).all(Date.now()-HOUR, Date.now()-7*24*HOUR,Date.now()-30*24*HOUR);
    for (const {token} of expired) {
      db.prepare('UPDATE support_media SET local_key=NULL WHERE local_key=?').run(token);
      remove(token);
    }
  }
  return {start, append, claim, read, remove, cleanup};
}

// Имя и расширение от отправителя не определяют тип ответа. Содержимое можно
// показать в браузере только при известной сигнатуре растрового изображения.
export async function serveSupportFile({ file, mode, res, uploads, tgCall, token, httpError, web=false }) {
  if (!file) throw httpError(404, 'Вложение не найдено.');
  if (file.size>SUPPORT_LIMIT) throw httpError(413, web?'Вложение больше 20 МБ. Попросите прислать файл поменьше.':'Вложение больше 20 МБ. Откройте его в Telegram.');
  const inline = mode === 'preview' || mode === 'thumb';
  let bytes, ext = 'bin';
  try {
    if (file.local_key) {
      bytes = await uploads.read(file.local_key);
    } else {
      const file_id = (mode === 'thumb' && file.thumbnail) || file.file_id;
      if (!file_id) throw new Error();
      const info = await tgCall('getFile', {file_id});
      const segments = info?.file_path?.split('/');
      if (!segments || segments.some(s=>!s || s==='.' || s==='..' || /[\\\0]/.test(s)) || info.file_size > SUPPORT_LIMIT) throw new Error();
      const remote = segments.map(encodeURIComponent).join('/');
      const r = await fetch(`https://api.telegram.org/file/bot${token}/${remote}`, {
        redirect:'error', signal:AbortSignal.timeout(25000),
      });
      if (!r.ok || Number(r.headers.get('content-length')) > SUPPORT_LIMIT) throw new Error();
      const chunks = [];
      let size = 0;
      for await (const chunk of r.body) {
        size += chunk.length;
        if (size > SUPPORT_LIMIT) throw new Error();
        chunks.push(chunk);
      }
      bytes = Buffer.concat(chunks);
      ext = info.file_path.match(/\.(jpe?g|png|webp|gif|pdf|mp4|ogg|mp3|mov|webm|m4a|txt)$/i)?.[1] || ext;
    }
  } catch { throw httpError(502, web?'Вложение недоступно. Попросите отправить его ещё раз.':'Файл недоступен. Откройте вложение в Telegram.'); }
  const mime = imageType(bytes);
  if (inline && !mime) throw httpError(415, 'Просмотр недоступен. Скачайте вложение.');
  if (mime) ext = mime === 'image/jpeg' ? 'jpg' : mime.slice(6);
  const fallback = `vaigame-${Number(file.id)}.${ext}`;
  const name = safeName(file.file_name, fallback);
  const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  res.writeHead(200, {
    'Content-Type': inline ? mime : 'application/octet-stream',
    'Cache-Control':'private, no-store', 'Content-Length':bytes.length,
    'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; sandbox",
    'Content-Disposition':`${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`,
  });
  res.end(bytes);
}
