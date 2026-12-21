// Переписка на сайте и в Telegram. Черновики и выбранные файлы живут только до перезагрузки страницы.
window.createSupportUI = function ({esc, when, toast, STATUS, active, openOrder}) {
  const $ = sel => document.querySelector(sel);
  let supportSeq = 0, supportId = 0, supportOffset = 0, supportBusy = false;
  const drafts = new Map();
  const fileLabel = { photo: 'Фото', video: 'Видео', voice: 'Голосовое сообщение', audio: 'Аудио', document: 'Документ',
    animation: 'Анимация', sticker: 'Стикер', video_note: 'Видеосообщение', other: 'Вложение в Telegram' };
  function ticketStatus(t) {
    if (t.closed) return '<span class="adm-pill">Закрыто</span>';
    if (!t.last_id) return '<span class="adm-pill">Без сообщений</span>';
    if (t.delivery === 'failed') return '<span class="adm-pill bad">Сбой доставки</span>';
    if (t.side === 'customer') return '<span class="adm-pill adm-p">Ждёт ответа</span>';
    if (t.delivery === 'queued') return '<span class="adm-pill">Отправляется</span>';
    return '<span class="adm-pill ok">Ответили</span>';
  }
  const icon = path => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const clip = icon('M21 11.5 12 20.5A6 6 0 0 1 3.5 12l9-9A4 4 0 0 1 18 8.7l-9 9a2 2 0 0 1-2.8-2.8L15 6');
  const download = icon('M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4');
  const fileIcon = icon('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6M8 13h8M8 17h5');
  const cross = icon('m6 6 12 12M6 18 18 6');
  const sizes = n => !n ? '' : n >= 1048576 ? (n/1048576).toLocaleString('ru-RU',{maximumFractionDigits:1})+' МБ' : Math.ceil(n/1024)+' КБ';
  const picture = file => /^image\/(png|jpeg|webp|gif)$/i.test(file.type);
  const labelOf = f => f.name || fileLabel[f.type] || 'Вложение';
  const urlOf = (m,f) => `/api/admin/support-files/${m.id}?part=${f.id}`;

  // Выводим адрес из текстовой ссылки без подмены видимого назначения и без HTML из переписки.
  function linkedText(text) {
    let pos=0, html='';
    const urls = /https?:\/\/[^\s<>"'«»\x00-\x1f]+/gi;
    let match;
    while ((match=urls.exec(text))) {
      // Закрывающая скобка после адреса принадлежит подписи. Скобки
      // внутри самого URL, например в вики-ссылке, сохраняем.
      let raw=match[0], round=0, square=0;
      for (let i=0;i<raw.length;i++) {
        const c=raw[i];
        if (c==='(') round++;
        if (c==='[') square++;
        if ((c===')' && --round<0) || (c===']' && --square<0)) {
          raw=raw.slice(0,i);
          urls.lastIndex=match.index+i;
          break;
        }
      }
      raw=raw.replace(/[.,;:!?…]+$/u,'');
      let url;
      try { url = new URL(raw); } catch { continue; }
      if (!['http:','https:'].includes(url.protocol) || url.username || url.password) continue;
      html+=esc(text.slice(pos,match.index)) + `<a class="help-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer nofollow">${esc(raw)}</a>`;
      pos=match.index+raw.length;
    }
    return html + esc(text.slice(pos));
  }

  function mediaHtml(m) {
    const files = m.files || [], images = files.filter(f=>f.preview && f.available);
    const gallery = images.length ? `<div class="help-gallery" data-count="${images.length}">${images.map((f,i)=>{
      const url=urlOf(m,f), name=esc(f.name || 'Изображение '+(i+1));
      return `<div class="help-tile">
        <button type="button" class="help-photo" data-photo="${url}" data-label="${name}" aria-label="Открыть · ${name}">
          <img alt="${name}" src="${url}&amp;mode=thumb" loading="lazy" decoding="async">
          <span hidden>Предпросмотр недоступен</span>
        </button>
        <a class="help-get" href="${url}" target="_blank" rel="noopener noreferrer" title="Скачать оригинал" aria-label="Скачать · ${name}">${download}</a>
      </div>`;
    }).join('')}</div>` : '';
    return gallery + files.filter(f=>!f.preview || !f.available).map(f=>{
      const name=esc(labelOf(f));
      if (f.tooLarge) return `<small>${name} · ${sizes(f.size)} · откройте файл в Telegram</small>`;
      if (!f.available) return `<small>${name} · вложение недоступно</small>`;
      return `<a href="${urlOf(m,f)}" target="_blank" rel="noopener noreferrer" class="help-file">${fileIcon}<span><b>${name}</b>
        <small>${[sizes(f.size),'Скачать'].filter(Boolean).join(' · ')}</small></span>${download}</a>`;
    }).join('');
  }

  function messageHtml(m,site) {
    const incoming = m.side === 'customer';
    const who = incoming ? 'Покупатель' : m.side === 'operator' ? 'Оператор Telegram' : 'Администратор';
    const status = m.delivery === 'failed' ? (incoming ? 'Не дошло оператору' : 'Не доставлено клиенту')
      : m.delivery === 'queued' ? (incoming ? 'В очереди оператору' : 'В очереди клиенту')
      : incoming ? 'В чате поддержки' : site ? 'Доставлено на сайт' : 'Отправлено в Telegram';
    return `<article class="help-msg${incoming ? '' : ' mine'}" data-mid="${m.id}">
      <small><b>${who}</b> · ${when(m.created_at)}${m.files?.length>1 ? ' · '+m.files.length+' влож.' : ''}</small>
      ${m.files?.length ? mediaHtml(m) : m.type==='text' ? '' : `<div>${esc(fileLabel[m.type] || 'Вложение в Telegram')}</div>`}
      ${m.text ? `<div class="help-text" dir="auto">${linkedText(m.text)}</div>` : ''}
      <small class="${m.delivery === 'failed' ? 'help-error' : ''}">${status}</small>
    </article>`;
  }

  function viewPhoto(button) {
    const album = [...button.closest('.help-gallery').querySelectorAll('[data-photo]')];
    let index = album.indexOf(button);
    const dialog = document.createElement('dialog');
    dialog.className='help-viewer';
    dialog.setAttribute('aria-label','Просмотр изображения');
    dialog.innerHTML=`<header><b></b><small aria-live="polite"></small>
      <a class="help-tool" target="_blank" rel="noopener noreferrer" title="Скачать оригинал" aria-label="Скачать оригинал">${download}</a>
      <button type="button" class="help-tool" data-dismiss autofocus aria-label="Закрыть">${cross}</button></header>
      <div class="help-frame"><img alt=""><p role="status"></p></div>
      ${album.length>1 ? `<button type="button" class="help-tool help-prev" aria-label="Предыдущее">${icon('m15 6-6 6 6 6')}</button>
      <button type="button" class="help-tool help-next" aria-label="Следующее">${icon('m9 6 6 6-6 6')}</button>` : ''}`;
    const frame=dialog.querySelector('.help-frame'), status=frame.querySelector('p');
    function show(i) {
      index=(i+album.length)%album.length;
      const item=album[index], url=item.dataset.photo;
      const image=new Image();
      image.alt=item.dataset.label;
      dialog.querySelector('header b').textContent=image.alt;
      dialog.querySelector('header small').textContent=album.length>1 ? (index+1)+' / '+album.length : '';
      dialog.querySelector('a').href=url;
      frame.classList.remove('zoom');
      frame.scrollTo(0,0);
      status.textContent='Загружаем…';
      image.onload=()=>{ if (image.isConnected) status.textContent=''; };
      image.onerror=()=>{ if (image.isConnected) { image.hidden=true; status.textContent='Не удалось открыть. Попробуйте скачать оригинал.'; } };
      image.onclick=()=>frame.classList.toggle('zoom');
      frame.querySelector('img').replaceWith(image);
      image.src=url+'&mode=preview';
    }
    dialog.querySelector('[data-dismiss]').onclick=()=>dialog.close();
    if (album.length>1) {
      dialog.querySelector('.help-prev').onclick=()=>show(index-1);
      dialog.querySelector('.help-next').onclick=()=>show(index+1);
      dialog.onkeydown=e=>{
        if (['ArrowLeft','ArrowRight'].includes(e.key) && !frame.classList.contains('zoom')) {
          e.preventDefault(); show(index+(e.key==='ArrowRight' ? 1 : -1));
        }
      };
    }
    dialog.onclick=e=>{if (e.target===dialog || e.target===frame) dialog.close();};
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    show(index);
  }

  // Вложения загружаются только после отправки. Переключение между
  // обращениями и фоновое обновление не смешивают черновики.
  const composer = `<form class="help-form">
    <div class="help-draft" hidden><div class="help-tray"></div>
      <div class="help-summary"><small></small>
        <label><input type="checkbox" name="asFiles"> Без сжатия</label></div>
    </div>
    <div class="help-entry">
      <input type="file" name="attachments" multiple hidden>
      <button class="help-attach" type="button" aria-label="Прикрепить фото или файлы" title="Прикрепить фото или файлы">${clip}</button>
      <textarea rows="2" maxlength="4000" aria-label="Ответ клиенту" placeholder="Ответить в Telegram…"></textarea>
      <button type="submit" class="adm-btn adm-btn-accent" disabled>Отправить</button>
    </div>
    <div class="help-upload" role="status" hidden><progress max="100" value="0"></progress><small></small></div>
    <small class="help-limit">До 10 файлов, всего 20 МБ</small>
  </form>`;

  function clearDraft(id) {
    for (const x of drafts.get(id)?.files || []) if (x.url) URL.revokeObjectURL(x.url);
    drafts.delete(id);
  }

  function bindComposer(chat,id) {
    const form=chat.querySelector('form');
    if (!form) return;
    const field=form.querySelector('textarea'), picker=form.elements.attachments, checkbox=form.elements.asFiles;
    const sendButton=form.querySelector('[type=submit]'), strip=form.querySelector('.help-draft');
    const summary=strip.querySelector('small'), tray=strip.querySelector('.help-tray');
    const draft=drafts.get(id) || {text:'',files:[],asFiles:false};
    drafts.set(id,draft);
    field.value=draft.text;
    checkbox.checked=draft.asFiles;
    const size = () => draft.files.reduce((sum,x)=>sum+x.file.size,0);
    function refresh() {
      sendButton.disabled=supportBusy || (!draft.files.length && !field.value.trim());
    }
    function draw() {
      const n=draft.files.length;
      strip.hidden=!n;
      const photos=draft.files.every(x=>/^image\/(?:png|jpeg)$/i.test(x.file.type) && x.file.size<=10*1048576);
      summary.textContent=n+' из 10 · '+sizes(size())+(photos?'':' · отправим файлами');
      checkbox.closest('label').hidden=!photos;
      tray.innerHTML=draft.files.map(({file,url},i)=>`<div class="help-picked">
        ${url ? `<img alt="" src="${esc(url)}">` : fileIcon}
        <span><b title="${esc(file.name)}">${esc(file.name)}</b><small>${sizes(file.size)}</small></span>
        <button type="button" data-remove="${i}" aria-label="Убрать ${esc(file.name)}">${cross}</button>
      </div>`).join('');
      refresh();
    }
    function add(list) {
      if (supportBusy || !list?.length) return;
      const files=Array.from(list);
      if (files.some(f=>!f.size)) return toast('Нельзя отправить пустой файл.');
      if (draft.files.length+files.length>10) return toast('Можно прикрепить до 10 файлов за один раз.');
      if (files.reduce((sum,f)=>sum+f.size,size())>20*1048576) return toast('Общий размер вложений не должен превышать 20 МБ.');
      for (const file of files) draft.files.push({file,url:picture(file)?URL.createObjectURL(file):''});
      draw();
      tray.scrollLeft=tray.scrollWidth;
    }
    tray.onclick=e=>{
      const button=e.target.closest('[data-remove]');
      if (!button || supportBusy) return;
      const [x]=draft.files.splice(Number(button.dataset.remove),1);
      if (x.url) URL.revokeObjectURL(x.url);
      draw();
    };
    form.querySelector('.help-attach').onclick=()=>picker.click();
    picker.onchange=()=>{ add(picker.files); picker.value=''; };
    checkbox.onchange=()=>{ draft.asFiles=checkbox.checked; };
    field.oninput=()=>{ draft.text=field.value; refresh(); };
    field.onpaste=e=>{
      if (e.clipboardData?.files.length) { e.preventDefault(); add(e.clipboardData.files); }
    };
    field.onkeydown=e=>{
      if (e.key==='Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && !sendButton.disabled) {
        e.preventDefault(); form.requestSubmit();
      }
    };
    chat.ondragover=e=>{
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
        if (!supportBusy) chat.classList.add('help-drag');
      }
    };
    chat.ondragleave=e=>{ if (!chat.contains(e.relatedTarget)) chat.classList.remove('help-drag'); };
    chat.ondrop=e=>{ e.preventDefault(); chat.classList.remove('help-drag'); add(e.dataTransfer.files); };
    draw();
    form.sync=refresh;
  }

  async function uploadDraft(id,form,draft) {
    const tokens=[], meter=form.querySelector('.help-upload'), progress=meter.querySelector('progress');
    const total=draft.files.reduce((sum,x)=>sum+x.file.size,0);
    let bytes=0;
    meter.hidden=!total;
    function update(n) {
      const pct=Math.min(100,Math.round((bytes+n)/total*100));
      progress.value=pct;
      meter.querySelector('small').textContent='Загрузка · '+pct+'%';
    }
    if (total) update(0);
    for (const x of draft.files) {
      if (!x.token || Date.now()-x.at > 55*60_000) {
        x.at=Date.now();
        x.token=await API.admin.supportUpload(id,x.file,update);
      }
      tokens.push(x.token);
      bytes+=x.file.size;
      update(0);
    }
    return tokens;
  }

  function resetSupport() {
    document.querySelector('.help-viewer[open]')?.close();
    supportId = 0; supportOffset = 0; supportSeq++;
  }
  async function renderSupport(box, passive = false) {
    if (supportBusy) return;
    const seq = ++supportSeq, q = $('#search').value.trim(), filter = $('#supportFilter').value;
    const current = () => seq === supportSeq && active();
    if (!box.querySelector('.help-layout')) box.innerHTML = '<p class="empty">Загружаем обращения…</p>';
    try {
      const d = await API.admin.support({ q, filter, offset: supportOffset });
      if (!current()) return;
      const badge = $('#helpCnt'); badge.textContent = d.waiting; badge.hidden = !d.waiting;
      const rows = d.threads, mobile = matchMedia('(max-width: 760px)').matches;
      if (!rows.length && supportOffset) { supportOffset = 0; return renderSupport(box); }
      const t = rows.find(row => row.id === supportId) || (!mobile && !passive && rows[0]);
      const prev = box.querySelector('.help-layout');
      if (!prev) box.innerHTML = `<div class="help-layout"><aside class="help-list"></aside><section class="help-chat"></section></div>`;
      const list = box.querySelector('.help-list'), chat = box.querySelector('.help-chat');
      box.querySelector('.help-layout').classList.toggle('has-detail', !!t);
      const html = `${!d.configured ? '<p class="mut">Уведомления в Telegram отключены. Обращения с сайта доступны здесь.</p>' : ''}
        ${rows.map(x => `<button type="button" class="help-row${x === t ? ' selected' : ''}" data-ticket="${x.id}">
          <span><b>${esc(x.name)}</b><time>${when(x.updated_at)}</time></span>
          <span>${esc((x.site?'Сайт':'Telegram')+' · '+(x.order_id||'Общее'))}${ticketStatus(x)}</span>
          <small>${x.file_count>1 ? `Вложения (${x.file_count})${x.preview ? ' · ' : ''}` : ''}${esc(x.preview || (x.file_count>1 ? '' : fileLabel[x.type] || 'Открыт чат с ботом'))}</small>
        </button>`).join('') || '<p class="empty">Обращений нет</p>'}
        ${supportOffset || d.more ? `<div class="help-pages"><button class="adm-btn adm-btn-sm" data-next="-50" ${!supportOffset ? 'disabled' : ''}>Назад</button>
        <button class="adm-btn adm-btn-sm" data-next="50" ${!d.more ? 'disabled' : ''}>Далее</button></div>` : ''}`;
      if (list._html !== html) {
        list.innerHTML = list._html = html;
        list.querySelectorAll('[data-ticket]').forEach(b => b.onclick = () => {
          if (supportBusy) return;
          supportId = Number(b.dataset.ticket);
          if (supportId !== Number(chat.dataset.ticket)) {
            chat.ondrop = chat.ondragover = chat.ondragleave = null;
            chat.innerHTML = '<p class="empty">Загружаем переписку…</p>';
          }
          renderSupport(box);
        });
        list.querySelectorAll('[data-next]').forEach(b => b.onclick = () => {
          supportOffset += Number(b.dataset.next); supportId = 0; renderSupport(box);
        });
      }
      if (!t) {
        supportId = 0;
        chat.ondrop = chat.ondragover = chat.ondragleave = null;
        chat.dataset.ticket = '';
        chat.innerHTML = '<p class="empty">Выберите обращение, чтобы увидеть переписку</p>';
        return;
      }
      supportId = t.id;
      const same = Number(chat.dataset.ticket) === t.id && !!chat.querySelector('.help-log');
      if (!same) {
        chat.ondrop = chat.ondragover = chat.ondragleave = null;
        chat.classList.remove('help-drag');
        chat.dataset.ticket = t.id;
        chat.innerHTML = '<p class="empty">Загружаем переписку…</p>';
      }
      const history = await API.admin.supportHistory(t.id);
      if (!current()) return;
      const messages = history.messages, lastId = messages.at(-1)?.id || 0;
      if (!same || !!chat.querySelector('form') === !!t.closed) {
        chat.innerHTML = `<header class="help-head"></header><div class="help-log" role="log" aria-label="Переписка"></div>
          ${t.closed ? '' : t.site ? composer.replace('Ответить в Telegram…','Ответить на сайте…') : composer}`;
        chat.ondrop = chat.ondragover = chat.ondragleave = null;
        bindComposer(chat,t.id);
        const log = chat.querySelector('.help-log');
        log.onclick=e=>{
          const button=e.target.closest('[data-photo]');
          if (button) viewPhoto(button);
        };
        log.addEventListener('error',e=>{
          const tile=e.target.closest?.('[data-photo]');
          if (!tile) return;
          if (e.target.src.endsWith('mode=thumb')) { e.target.src=tile.dataset.photo+'&mode=preview'; return; }
          e.target.hidden=true;
          tile.querySelector('span').hidden=false;
        },true);
      }
      chat.querySelector('header').innerHTML = `<button class="help-back adm-btn adm-btn-sm">← К списку</button>
        <div><b>№${t.id} · ${esc(t.name)}</b> ${ticketStatus(t)}
        <small>${t.site ? (t.accountId ? 'Сайт · Покупатель №'+t.accountId : 'Сайт · Гость') : 'Telegram · '+esc(t.username ? '@' + t.username : t.chat_id)}</small>
        ${t.order_id ? `<small><button class="user-link" data-order>${esc(t.order_id)}</button> ${esc(STATUS[t.order_status] || '')}
          ${t.verified ? (t.site ? ' · Заказ подтверждён' : ' · Telegram покупателя подтверждён') : '<span class="help-error"> · Владелец заказа не подтверждён</span>'}</small>` : ''}</div>
        <button class="adm-btn adm-btn-sm" data-close-ticket>${t.closed ? 'Открыть' : 'Закрыть'}</button>`;
      chat.querySelector('.help-back').onclick = () => { supportId = 0; renderSupport(box); };
      const order = chat.querySelector('[data-order]');
      if (order) order.onclick = () => { openOrder(t.order_id); };
      const log = chat.querySelector('.help-log');
      const key = m=>[m.id,m.delivery,...(m.files || []).map(f=>f.id+':'+Number(f.available))].join('/');
      const mark = messages.map(key).join(',');
      if (log.dataset.mark !== mark) {
        const bottom = !log.dataset.mark || log.scrollHeight-log.clientHeight-log.scrollTop<50;
        log.dataset.mark=mark;
        const existing = new Map([...log.querySelectorAll('[data-mid]')].map(el=>[Number(el.dataset.mid),el]));
        const overlap = messages.some(m=>existing.has(m.id));
        if (!overlap) {
          log.innerHTML=(history.more ? '<button class="adm-btn adm-btn-sm" data-older>Загрузить ещё</button>' : '') +
            (!messages.length ? '<p class="empty">Пользователь открыл поддержку в Telegram. Сохранённых сообщений нет.</p>' : '');
          existing.clear();
        }
        // Открытые ранее страницы и уже загруженные изображения остаются на месте.
        for (const m of messages) {
          const old=existing.get(m.id);
          if (old?.dataset.key===key(m)) continue;
          if (old) old.outerHTML=messageHtml(m,t.site);
          else log.insertAdjacentHTML('beforeend',messageHtml(m,t.site));
          log.querySelector(`[data-mid="${m.id}"]`).dataset.key=key(m);
        }
        if (bottom) log.scrollTop=log.scrollHeight;
        const older=log.querySelector('[data-older]');
        if (older) older.onclick=async()=>{
          if (older.disabled) return;
          older.disabled=true;
          try {
            const before=log.querySelector('[data-mid]')?.dataset.mid;
            const h=await API.admin.supportHistory(t.id,before);
            if (!older.isConnected || !older.disabled) return;
            const height=log.scrollHeight;
            older.insertAdjacentHTML('afterend',h.messages.map(m=>messageHtml(m,t.site)).join(''));
            if (!h.more) older.remove();
            log.scrollTop+=log.scrollHeight-height;
          } catch (e) { toast(e.message); } finally { older.disabled=false; }
        };
      }
      const form = chat.querySelector('form');
      async function act(action, text) {
        if (supportBusy || !active() || Number(chat.dataset.ticket)!==t.id || supportId!==t.id) return;
        supportBusy=true; supportSeq++;
        const draft=drafts.get(t.id);
        const controls=chat.querySelectorAll('button:not(:disabled),textarea,input');
        controls.forEach(el=>el.disabled=true);
        try {
          const body = {action,text,lastId,closed:!!t.closed};
          if (action==='reply') {
            body.uploads=await uploadDraft(t.id,form,draft);
            body.asFiles=draft.asFiles;
          }
          await API.admin.supportAction(t.id,body);
          if (action==='reply') {
            clearDraft(t.id);
            form.reset();
            bindComposer(chat,t.id);
            log.scrollTop=log.scrollHeight;
            toast(t.site?'Ответ доставлен на сайт':'Ответ добавлен в очередь Telegram');
          }
        } catch (e) {
          if (draft && e.code!=='SUPPORT_CHANGED') for (const x of draft.files) delete x.token;
          toast(e.message);
        } finally {
          supportBusy=false;
          controls.forEach(el=>el.disabled=false);
          if (form) { form.querySelector('.help-upload').hidden=true; form.sync(); }
          if (active()) renderSupport(box);
        }
      }
      chat.querySelector('[data-close-ticket]').onclick=()=>act(t.closed?'open':'close');
      if (form) form.onsubmit=e=>{
        e.preventDefault();
        const text=form.querySelector('textarea').value.trim();
        if (text || drafts.get(t.id)?.files.length) act('reply',text);
      };
    } catch (e) {
      if (!current()) return;
      if (box.querySelector('.help-layout')) toast(e.message);
      else box.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
    }
  }

  return {resetSupport, renderSupport};
};
