// Telegram задаёт позиции сущностей в UTF-16, как String.slice в JavaScript.
// В истории и в исходящем тексте показываем реальный адрес скрытой ссылки.
export function expandLinks(text, entities) {
  if (!Array.isArray(entities) || !text) return text;
  let out = '', pos = 0;
  for (const e of entities.filter(x => x?.type === 'text_link').sort((a,b) => a.offset-b.offset)) {
    const {offset, length, url} = e;
    if (!Number.isInteger(offset) || !Number.isInteger(length) || length < 1 || offset < pos ||
        offset+length > text.length || typeof url !== 'string' || url.length > 4096) continue;
    if (!/^(?:https?:\/\/|tg:\/\/|mailto:)/i.test(url) || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(url)) continue;
    const label = text.slice(offset,offset+length);
    out += text.slice(pos,offset+length);
    if (url !== label) out += '(' + url + ')';
    pos = offset+length;
  }
  return out + text.slice(pos);
}

const mediaTypes = ['photo','animation','video','audio','voice','video_note','sticker','document'];
export function payload(msg) {
  const type = mediaTypes.find(k => msg[k]);
  const file = type === 'photo' ? msg.photo.at(-1) : msg[type];
  const text = expandLinks(msg.text || msg.caption || '', msg.text ? msg.entities : msg.caption_entities);
  if (type) {
    const thumb = type === 'photo' ? msg.photo.find(p => Math.max(p.width,p.height) >= 320) : file?.thumbnail;
    return { type, text, fileId:file?.file_id || null, fileName:file?.file_name || null, size:file?.file_size ?? null,
      thumbnail:thumb?.file_id || null, mime:file?.mime_type || null };
  }
  if (text) return {type:'text', text};
  if (msg.contact || msg.location || msg.venue || msg.poll || msg.dice || msg.game) return {type:'other', text:''};
  return null;
}

export function textChunks(text) {
  const chunks = [];
  while (text.length > 4096) {
    let n = text.lastIndexOf('\n',4095) + 1;
    if (n < 2048) n = 4096;
    if (/[\uD800-\uDBFF]/.test(text[n-1])) n--;
    chunks.push(text.slice(0,n));
    text = text.slice(n);
  }
  if (text) chunks.push(text);
  return chunks;
}

export function sentFile(type, item) {
  const photo = item?.photo;
  const f = type === 'photo' ? photo?.at(-1) : item?.[type];
  const thumb = type === 'photo' ? photo?.find(p => Math.max(p.width,p.height)>=320) : f?.thumbnail;
  return { fileId:f?.file_id || null, thumbnail:thumb?.file_id || null };
}

// При пересылке от бота достаточно file_id. С компьютера оператора —
// multipart/form-data с теми же методами Bot API. Данные не публикуются по URL.
export async function sendFiles(tgCall, uploads, chat_id, files, captions) {
  const group = files.length > 1, parts = [];
  for (const [i,f] of files.entries()) {
    if (!f.local_key) continue;
    const bytes = await uploads.read(f.local_key);
    parts.push({ index:i, name:f.file_name, data:new Blob([bytes], {type:f.mime || 'application/octet-stream'}) });
  }
  async function send(documents) {
    const type = documents ? 'document' : files[0].type;
    const api = group ? 'sendMediaGroup' : 'send' + type.split('_').map(s=>s[0].toUpperCase()+s.slice(1)).join('');
    const body = {chat_id};
    if (group) {
      body.media = files.map((f,i) => ({
        type:documents ? 'document' : f.type, media:f.local_key ? 'attach://file'+i : f.file_id,
        ...(captions[i] ? {caption:captions[i]} : {}),
      }));
    } else {
      if (!parts.length) body[type] = files[0].file_id;
      if (captions[0]) body.caption = captions[0];
    }
    let payload = body;
    if (parts.length) {
      payload = new FormData();
      for (const [k,v] of Object.entries(body)) payload.set(k,typeof v === 'string' ? v : JSON.stringify(v));
      for (const p of parts) payload.set(group ? 'file'+p.index : type, p.data, p.name);
    }
    const result = await tgCall(api,payload);
    const messages = group ? result : [result];
    if (!Array.isArray(messages) || messages.length !== files.length || messages.some(x=>!x?.message_id)) {
      throw new Error('Empty Telegram response');
    }
    return messages.map((x,i) => {
      const t = documents ? 'document' : files[i].type;
      return {id:x.message_id, type:t, ...sentFile(t,x)};
    });
  }
  try { return await send(false); }
  catch (e) {
    // Только явный отказ из-за формата фото. При обрыве связи не дублируем запрос другим методом.
    if (parts.length === files.length && files.every(f=>f.type === 'photo') && e.tgStatus === 400 &&
        /PHOTO_INVALID_DIMENSIONS|IMAGE_PROCESS_FAILED|PHOTO_INVALID|failed to process|can't parse (?:input media|image)|invalid (?:image|photo)/i.test(e.message)) {
      return send(true);
    }
    throw e;
  }
}
