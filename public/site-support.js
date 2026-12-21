'use strict';
// Покупатель может переключаться между общей перепиской и вопросами по заказам.
// Черновики живут только в памяти текущей вкладки.
window.createSiteSupport = function({API,supportUrl}) {
  const api=API.support, doc=document;
  const esc=s=>String(s??'').replace(/[<>"'&]/g,c=>'&#'+c.charCodeAt(0)+';');
  const icon=d=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const chat=icon('M6 17 3 21v-9a9 9 0 1 1 9 9c-2.2 0-4.3-.8-6-2M8 10h8m-8 4h5');
  const close=icon('M6 6l12 12M6 18 18 6');
  const clip=icon('M21 11.5 12 20.5A6 6 0 0 1 3.5 12l9-9A4 4 0 0 1 18 8.7l-9 9a2 2 0 0 1-2.8-2.8L15 6');
  const send=icon('M12 20V4m-7 7 7-7 7 7');
  const lab=!!doc.querySelector('meta[name="lab-scope"]');
  const panel=doc.createElement('dialog');
  panel.className='web-help ym-hide-content ym-disable-keys';
  panel.setAttribute('aria-labelledby','webHelpTitle');
  panel.innerHTML=`
    <header><span class="wh-avatar">${chat}</span><div><h2 id="webHelpTitle">Поддержка</h2><small>${lab?'Тестовый чат · без отправки':'Vaigame · Чат на сайте'}</small></div>
      <button type="button" class="wh-icon wh-close" aria-label="Закрыть чат">${close}</button></header>
    <div class="wh-topic" hidden><label for="whOrder">Тема</label><select id="whOrder" aria-label="Выберите заказ"></select></div>
    <div class="wh-thread" role="log" aria-live="polite" aria-label="Сообщения"></div>
    <button class="wh-new" type="button" hidden>Новые сообщения ↓</button>
    <div class="wh-notice" hidden role="status"></div>
    <div class="wh-error" hidden role="alert"></div>
    <form>
      <div class="wh-files" hidden></div>
      <div class="wh-write">
        <input hidden type="file" multiple>
        <button type="button" class="wh-icon wh-attach" aria-label="Прикрепить файлы" title="До 10 файлов, всего 20 МБ" hidden>${clip}</button>
        <textarea class="ym-disable-keys" rows="1" maxlength="3000" aria-label="Сообщение" placeholder="Напишите сообщение…"></textarea>
        <button type="submit" class="wh-icon wh-send" disabled aria-label="Отправить сообщение">${send}</button>
      </div>
      <div class="wh-foot"><small class="wh-hint">Не отправляйте пароли и коды входа</small><a target="_blank" rel="noopener noreferrer" ${lab?'hidden':''}>Telegram ↗</a></div>
    </form>`;
  const launcher=doc.createElement('button');
  launcher.type='button';
  launcher.className='chat-launch';
  launcher.dataset.chatLink='';
  launcher.setAttribute('aria-label','Открыть поддержку');
  launcher.innerHTML=chat+'<span class="chat-count" hidden></span>';
  doc.body.append(launcher,panel);
  const el=s=>panel.querySelector(s), log=el('.wh-thread'), form=el('form'), input=el('textarea');
  const select=el('select'), pick=el('input'), fileList=el('.wh-files'), newer=el('.wh-new');
  const atBottom=()=>log.scrollHeight-log.scrollTop-log.clientHeight<45;
  let userId,scope='',order='',unreadOrder='',first=true,stamp='',tab=0,request=0,reading=false,sending=false;
  let timer,viewer,more=false,lastRead=0,hasInbox=false;
  const drafts=new Map(), messages=new Map();
  function draft() {
    if (!drafts.has(order)) drafts.set(order,{text:'',files:[],nonce:''});
    return drafts.get(order);
  }
  function counts(data) {
    unreadOrder=data.firstUnread||'';
    for (const badge of doc.querySelectorAll('.chat-count')) {
      badge.hidden=!data.unread;
      badge.textContent=data.unread>99?'99+':String(data.unread||'');
    }
    launcher.classList.toggle('has-reply',!!data.unread);
    launcher.setAttribute('aria-label',data.unread?'Ответ поддержки, непрочитанных сообщений — '+data.unread:'Открыть поддержку');
  }
  function report(message='') {
    el('.wh-error').hidden=!message;
    el('.wh-error').textContent=message;
  }
  function hint(message='') {
    el('.wh-notice').hidden=!message;
    el('.wh-notice').textContent=message;
  }
  function refreshComposer() {
    input.disabled=select.disabled=sending;
    input.style.height='auto';
    input.style.height=Math.min(118,input.scrollHeight)+'px';
    el('.wh-attach').hidden=!userId;
    el('.wh-attach').disabled=sending||!scope;
    const d=draft();
    el('.wh-send').disabled=!scope||sending||(!input.value.trim()&&!d.files.length);
    fileList.hidden=!d.files.length;
    fileList.innerHTML=d.files.map(({file},i)=>`<button type="button" data-remove="${i}" ${sending?'disabled':''} title="Убрать файл"><span>${esc(file.name)}</span>${close}</button>`).join('');
  }
  function chooseTopic(data) {
    el('.wh-topic').hidden=!userId;
    if (!userId) return;
    const topics=new Map([['','Общий вопрос']]);
    for (const t of data.threads) if(t.orderId) topics.set(t.orderId,t.orderId);
    for (const o of data.orders) topics.set(o.id,o.id+' · '+o.title);
    if (!topics.has(order)) topics.set(order,order);
    const badges=new Map(data.threads.map(t=>[t.orderId,t.unread]));
    const options=[...topics].map(([key,title])=>`<option value="${esc(key)}">${badges.get(key)?'● '+badges.get(key)+' · ':''}${esc(title)}</option>`).join('');
    if (select.dataset.options!==options) {
      select.innerHTML=options;select.dataset.options=options;
    }
    select.value=order;
    select.title=topics.get(order);
  }
  const time=raw=>new Date(raw.replace(' ','T')+'Z').toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  function linkText(s) {
    return s.split(/(https?:\/\/[^\s<>"'()]+)/gi).map((part,i)=>i%2?
      `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>`:esc(part)).join('');
  }
  function message(m) {
    const files=m.files.map(f=>{
      const name=esc(f.name||'Вложение'),href='/api/support/files/'+m.id+'?part='+f.id;
      if (!f.available) return `<small>${name} · недоступно</small>`;
      return `<a class="wh-file" href="${href}" ${f.preview?'data-photo="'+href+'" target="_blank" rel="noopener"':'download'}>
        ${f.preview?`<img alt="${name}" loading="lazy" src="${href}&amp;mode=thumb">`:clip}<span>${name}</span></a>`;
    }).join('');
    return `<article class="${m.mine?'wh-mine':'wh-reply'}" data-mid="${m.id}">
      ${m.mine?'':'<b>Поддержка Vaigame</b>'}
      ${m.text?'<p>'+linkText(m.text)+'</p>':''}${files?'<div class="wh-media">'+files+'</div>':''}
      <time>${time(m.created)}</time></article>`;
  }
  function draw(older=false,force=false) {
    const rows=[...messages.values()].sort((a,b)=>a.id-b.id);
    const key=JSON.stringify(rows);
    if (!force && stamp===key) return;
    const bottom=atBottom(), height=log.scrollHeight, top=log.scrollTop;
    stamp=key;
    log.innerHTML=rows.length ? (more?'<button type="button" class="wh-older">Предыдущие сообщения</button>':'')+rows.map(message).join('')
      :`<div class="wh-empty"><b>${order?'Вопрос по заказу':'Чем помочь?'}</b>
          <p>${order?'Номер заказа '+esc(order)+' уже прикреплён. Опишите, что произошло.':userId?'Напишите нам здесь. Если вопрос о покупке, выберите заказ выше.':'Задайте вопрос без регистрации. Для отправки файлов и вопросов по заказу войдите в аккаунт.'}</p>
          <small>${userId?'Ответ появится в этом чате.':'Ответ появится здесь. Гостевой чат доступен в этом браузере без входа в аккаунт.'}</small></div>`;
    if (older) log.scrollTop=log.scrollHeight-height+top;
    else if (bottom||first||force) log.scrollTop=log.scrollHeight;
    else { log.scrollTop=top; newer.hidden=false; }
  }
  function schedule(delay=panel.open?4000:25000) {
    clearTimeout(timer);
    if (!doc.hidden && (panel.open || hasInbox)) timer=setTimeout(()=>poll(),delay);
  }
  function seen() {
    if (!panel.open||doc.hidden||!scope||!atBottom()||!messages.size) return;
    newer.hidden=true;
    const lastId=Math.max(...messages.keys());
    if (lastRead>=lastId) return;
    lastRead=lastId;
    const key=tab;
    api.seen({orderId:order,scope,lastId}).then(()=>{if(key===tab)schedule(400);}).catch(()=>{if(key===tab)lastRead=0;});
  }
  async function poll({older=false,force=false}={}) {
    clearTimeout(timer);
    if (doc.hidden) return;
    if (reading && !force) {schedule();return;}
    const current=++request, show=panel.open;
    reading=true;
    try {
      const before=older&&messages.size?Math.min(...messages.keys()):null;
      const data=await (show ? api.read(order,before) : api.inbox());
      if (current!==request||panel.open!==show) return;
      if (data.userId!==userId || (scope && data.scope!==scope)) {
        user(data.userId,true);
        return;
      }
      hasInbox=!!data.scope;
      counts(data);
      if (!show) return;
      scope=data.scope;
      chooseTopic(data);
      if (older||first) more=data.more;
      for(const row of data.messages) messages.set(row.id,row);
      draw(older,force);
      if (!sending) hint(data.closed?'Обращение закрыто. Новое сообщение откроет его снова.':'');
      if (first) refreshComposer();
      first=false;
      seen();
    } catch (e) {
      if (current===request && panel.open) {
        if (first) log.textContent='Не удалось открыть переписку.';
        hint(e.message+' Повторяем подключение…');
      }
    } finally { if (current===request) {reading=false;schedule();} }
  }
  function open(id='') {
    if (sending && panel.open) return;
    if (sending) {panel.showModal();return;}
    order=id; scope=''; stamp=''; first=true; more=false; lastRead=0; tab++;
    messages.clear(); report(); hint(); newer.hidden=true;
    input.value=draft().text;
    el('.wh-topic').hidden=true;
    el('.wh-foot a').href=supportUrl(order?'order_'+order:'support');
    log.textContent='Загружаем переписку…';
    if (!panel.open) panel.showModal();
    refreshComposer();
    if (matchMedia('(pointer:fine)').matches) input.focus({preventScroll:true});
    poll({force:true});
  }
  function user(id,reset=false) {
    if (!reset && userId===id) return;
    userId=id;tab++;scope='';order='';sending=false;hasInbox=!!id;drafts.clear();messages.clear();counts({});
    viewer?.close();panel.close();log.replaceChildren();input.value='';fileList.replaceChildren();
    select.replaceChildren();delete select.dataset.options;
    poll({force:true});
    if (location.hash==='#support'&&!reset) {
      history.replaceState(null,'',location.pathname+location.search);
      open();
    }
  }
  function add(files) {
    if (!userId||sending) return;
    const d=draft();
    const next=[...d.files,...Array.from(files,file=>({file}))];
    if(next.length>10||next.some(x=>!x.file.size)||next.reduce((n,x)=>n+x.file.size,0)>20*1024*1024) return report('Выберите до 10 непустых файлов общим объёмом до 20 МБ.');
    d.files=next;d.nonce='';report();refreshComposer();
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    if(el('.wh-send').disabled) return;
    const d=draft(), key=tab, orderId=order;
    d.nonce ||= crypto.randomUUID();
    sending=true;report();refreshComposer();
    try {
      for (const [i,x] of d.files.entries()) {
        const f=x.file;
        if(!x.upload) x.upload=await api.upload({orderId,scope,name:f.name,size:f.size});
        if(key!==tab) return;
        const {token,chunk}=x.upload;
        for(let offset=x.received||0;offset<f.size;) {
          hint(`Файл ${i+1} из ${d.files.length} · ${Math.floor(offset*100/f.size)}%`);
          const r=await api.chunk(orderId,token,offset,f.slice(offset,offset+chunk));
          if(key!==tab)return;
          x.received=offset=r.received;
        }
      }
      await api.send({orderId,scope,request:d.nonce,text:d.text.trim(),uploads:d.files.map(x=>x.upload.token)});
      if(key!==tab)return;
      drafts.delete(orderId);input.value='';hint();
      await poll({force:true});
    } catch(e) {
      if(key!==tab)return;
      if(e.status===409) for (const f of d.files) {delete f.upload;delete f.received;}
      hint();report(e.message);
    } finally {
      if(key===tab){sending=false;refreshComposer();if(panel.open && matchMedia('(pointer:fine)').matches)input.focus({preventScroll:true});}
    }
  };
  input.oninput=()=>{draft().text=input.value;draft().nonce='';refreshComposer();};
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing && matchMedia('(pointer:fine)').matches){
      e.preventDefault();form.requestSubmit();
    }
  };
  input.onpaste=e=>{if(e.clipboardData?.files.length){e.preventDefault();add(e.clipboardData.files);}};
  pick.onchange=()=>{add(pick.files);pick.value='';};
  el('.wh-attach').onclick=()=>pick.click();
  fileList.onclick=e=>{
    const b=e.target.closest('[data-remove]');if(!b||sending)return;
    draft().files.splice(Number(b.dataset.remove),1);draft().nonce='';refreshComposer();
  };
  select.onchange=()=>open(select.value);
  newer.onclick=()=>{log.scrollTop=log.scrollHeight;seen();};
  log.onscroll=seen;
  log.addEventListener('error',e=>{
    const tile=e.target.closest?.('[data-photo]');
    if (!tile) return;
    if(e.target.src.endsWith('mode=thumb')) {e.target.src=tile.dataset.photo+'&mode=preview';return;}
    e.target.remove();
    delete tile.dataset.photo;
    tile.download='';
  },true);
  log.onclick=e=>{
    if (e.target.closest('.wh-older')) return poll({older:true});
    const a=e.target.closest('[data-photo]'); if(!a)return;
    e.preventDefault();
    viewer=doc.createElement('dialog');viewer.className='wh-viewer ym-hide-content';
    viewer.innerHTML=`<img alt="Вложение" src="${a.dataset.photo}&amp;mode=preview"><div><a href="${a.dataset.photo}" download>Скачать</a><button type="button">Закрыть</button></div>`;
    viewer.onclick=e=>{if(e.target===viewer||e.target.closest('button')) viewer.close();};
    viewer.onclose=()=>viewer.remove();
    doc.body.append(viewer);viewer.showModal();
  };
  panel.addEventListener('keydown',e=>e.stopPropagation());
  panel.onclick=e=>{if(e.target===panel||e.target.closest('.wh-close'))panel.close();};
  panel.onclose=()=>{ if(!panel.open){request++;reading=false;schedule(700);} };
  doc.addEventListener('click',e=>{
    const a=e.target.closest('[data-chat-link]');
    if(!a||e.defaultPrevented)return;
    e.preventDefault();doc.body.classList.remove('menu-open');
    open(a.dataset.chatOrder||unreadOrder||'');
  });
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)clearTimeout(timer);else poll({force:true});});
  window.addEventListener('pageshow',e=>{if(e.persisted)poll({force:true});});
  return {user,open};
};
