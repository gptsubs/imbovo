(() => {
  'use strict';
  const scope=document.querySelector('meta[name="lab-scope"]').content;
  for (const key of ['localStorage','sessionStorage']) {
    try {
      const storage=window[key];
      if (storage.getItem('lab-scope')!==scope) {
        storage.clear();
        storage.setItem('lab-scope',scope);
      }
    } catch {}
  }
  const host=document.createElement('div');
  host.id='buyer-lab';
  document.body.prepend(host);
  const root=host.attachShadow({mode:'open'});
  const icon=d=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  const flask=icon('M8 3h8M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M8 14h8');
  const cross=icon('M6 6l12 12M18 6L6 18');
  const tune=icon('M3 6h5m5 0h8M3 18h10m5 0h3M8 4h5v4H8zM13 16h5v4h-5z');
  const escape=s=>String(s??'').replace(/[<>"'&]/g,c=>'&#'+c.charCodeAt(0)+';');
  const money=n=>Number(n).toLocaleString('ru-RU')+' ₽';
  const $=s=>root.querySelector(s);
  root.innerHTML=`<link rel="stylesheet" href="/lab.css">
  <div class="bar" hidden>
    <button class="flag" data-go="shop" title="Настройки тестового магазина">${flask} Тест<span>овый режим</span></button>
    <button class="profile" data-go="shop"></button>
    <span class="budget"></span><span class="mode"></span>
    <button class="settings" data-go="shop">${tune}<span>Настройки</span></button>
    <button class="fold" data-go="fold" title="Свернуть панель" aria-label="Свернуть панель">${icon('M5 12h14')}</button>
    <button class="exit" data-go="exit" title="Выйти из тестового магазина" aria-label="Выйти из тестового магазина">${cross}</button>
  </div>
  <button class="mini" aria-label="Развернуть панель тестирования" data-go="unfold" hidden>${flask} Тест</button>
  <dialog aria-labelledby="lab-heading">
    <header><span>${flask}</span><div><h2 id="lab-heading">Режим покупателя</h2><p>Платежи, выдача и сообщения тестовые</p></div><button data-go="close" aria-label="Закрыть панель">${cross}</button></header>
    <nav></nav><div class="content"></div><div class="err" role="alert" hidden></div>
    <footer><button data-go="reset" class="danger">Полный сброс</button><button data-go="exit">Выйти из теста ↗</button></footer>
  </dialog><div class="message" role="status" hidden></div>`;
  const dialog=$('dialog');
  let s,tab='shop',pending=false,sequence=0,timeout;
  const store=(k,v)=>{ try { if (v===undefined) return sessionStorage.getItem('lab-'+k); sessionStorage.setItem('lab-'+k,v); } catch {} };
  const msg=text=>{
    const el=dialog.open?$('.err'):$('.message');
    el.textContent=text;el.hidden=false;clearTimeout(timeout);timeout=setTimeout(()=>el.hidden=true,5500);
  };
  function fold(on) {
    $('.bar').hidden=on;$('.mini').hidden=!on;store('fold',on?'1':'0');
    document.documentElement.style.setProperty('--lab-height',on?'0px':'46px');
  }
  fold(store('fold')==='1');
  async function send(body,path='/api/lab',headers={}) {
    const r=await fetch(path,{method:body?'POST':'GET',headers:{'X-Vaigame':'1','Content-Type':'application/json',...headers},body:body?JSON.stringify(body):undefined,cache:'no-store'});
    if (r.status===401 || r.redirected) throw Error('Закончился доступ. Снова откройте тест из админки.');
    const data=r.status===204?{}:await r.json();
    if (!r.ok) throw Error(data.error||'Не удалось выполнить действие.');
    return data;
  }
  const tabs={shop:'Покупатель',order:'Заказы',event:'Ивент',help:'Поддержка'};
  function toolbar() {
    $('.profile').textContent=s.name;
    $('.budget').textContent=s.profile==='guest'?'':money(s.balance);
    $('.mode').textContent=s.decline?'Отказ в оплате':s.delivery==='manual'?'Ручная выдача':s.delivery==='error'?'Ошибка поставщика':'Выдача за '+s.delay+' с';
  }
  async function load(render=false){
    const id=++sequence;
    try {
      const data=await send();
      if(id!==sequence)return;
      s=data;toolbar();if(render && dialog.open) draw();
    } catch(e){msg(e.message);}
  }
  const button=(act,text,kind='')=>`<button data-go="${act}" class="${kind}">${text}</button>`;
  const field=(id,label,value,max=1000000,min=0)=>`<label>${label}<input type="number" inputmode="numeric" id="${id}" min="${min}" max="${max}" step="1" value="${value}" required></label>`;
  const opt=(key,label,current)=>`<option value="${escape(key)}" ${key===current?'selected':''}>${escape(label)}</option>`;
  const card=(title,body)=>`<section><h3>${title}</h3>${body}</section>`;
  function shop(){
    const choices=[['guest','Гость'],...Object.entries(s.profiles)];
    return card('Профиль',`<div class="list">${choices.map(([k,label])=>`<button class="preset" aria-pressed="${s.profile===k}" data-profile="${k}"><i></i>${escape(label)}</button>`).join('')}</div>
      <p>У каждого профиля своя история. Переключение её сохранит.</p>`)
    +(s.profile==='guest' ? '<p>Зайдите через кнопку входа в магазине или выберите профиль. Используйте только вымышленные данные.</p>' :
      card(escape(s.name),`<div class="row">${field('balance','Баланс, ₽',s.balance)}${button('balance','Сохранить','primary')}</div>
      <div class="line"><b>Telegram</b>${button('telegram',s.linked?'Отвязать':'Привязать')}</div>
      <p>${s.joined?'Чтобы снять привязку, сначала сбросьте прогресс ивента.':'Для входа и привязки используется тестовый Telegram.'}</p>`)
      +card('Покупка и приглашения',`${field('sample','Стоимость без комиссии, ₽',500,100000,1)}
        <div class="row">${button('sample','Добавить покупку')}${button('friend','Покупка друга')}</div>
        <p>Создайте выполненный заказ себе или приглашённому игроку. Для проверки оплаты оформите заказ через каталог.</p>
        <a href="/#/invite">Реферальный кабинет ↗</a>`))
      +`<p>Каталог обновлён ${new Date(s.snapshot).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК. Деньги и товары существуют только в этой копии.</p>`;
  }
  function orders(){
    const labels={done:'Выполнен',paid:'Оплачен',pending:'Ожидает оплаты',processing:'Выдаётся',canceled:'Отменён',refunded:'Возврат'};
    const rows=s.orders.map(o=>{
      const live=['processing','paid'].includes(o.status);
      const action=(id,label)=>`<button data-step="${id}" data-order="${escape(o.id)}">${label}</button>`;
      return `<article><p>${escape(o.id)} · ${money(o.amount)}</p><b>${escape(o.title)}</b>
        <div class="status">${o.state==='error'?'Ошибка поставщика':o.state==='manual'?'Ожидает ручной выдачи':o.state==='confirm'?'Ожидает активации':labels[o.status]||'—'}</div>
        <div class="row">${live?action('done','Выдать'):o.status==='pending'?action('pay','Оплатить'):''}
        ${!o.gift && (live||o.status==='done')?action('refund','Вернуть оплату'):''}</div></article>`;
    }).join('');
    return card('Следующие заказы',`<label>Оплата<select id="bank">${opt('ok','Пройдёт',s.decline?'no':'ok')}${opt('no','Банк отклонит',s.decline?'no':'ok')}</select></label>
      <label>Выдача<select id="delivery">${[['auto','Автоматически'],['manual','Вручную из этой панели'],['error','Ошибка поставщика']].map(([k,v])=>opt(k,v,s.delivery)).join('')}</select></label>
      <div class="row">${field('delay','Задержка, сек.',s.delay,86400)}${button('settings','Применить','primary')}</div>
      <p>Уже оплаченные заказы можно завершить или вернуть ниже. Тестовые коды не активируются в играх.</p>`)
      +card('Мои покупки',`<div class="line"><a href="/#/account">Открыть профиль ↗</a>${button('refresh','Обновить')}</div>${rows||'<p>Пока нет заказов.</p>'}`);
  }
  function event(){
    return card('Дата ивента по Москве',`<div class="row"><input aria-label="Дата ивента" id="date" type="date" min="${s.from}" max="${s.to}" value="${s.date}" required>${button('date','Перейти','primary')}</div>
      <div class="line"><a href="/new-year">Открыть ивент ↗</a>${button('today','Сегодня')}</div>
      <p>Дата меняется только в ивенте. Календарь доступен со дня вступления.</p>`)
      +(s.profile==='guest'?'<p>Выберите профиль покупателя, чтобы управлять наградами.</p>':
      card('Прогресс',`<p>Учтено покупок на ${money(s.paid)}. Для обмена и открытия подарков нужно 300 ₽ в сумме.</p>
      ${s.joined?`<div class="row">${field('keys','Снежинки',Math.max(0,s.keys))}${field('points','Баллы',Math.max(0,s.points))}</div>
      <label>Следующий подарок<select id="level">${[['','Случайный уровень'],...s.tiers].map(([k,v])=>opt(k,v,s.level)).join('')}</select></label>
      <p>Выбранный уровень действует один раз. Проверка случайности к заданному вручную уровню неприменима.</p>
      <div class="row">${button('event','Сохранить','primary')}${button('forgetEvent','Сбросить ивент','danger')}</div>`:
      `<p>До вступления накоплено ${s.keys} ❄ и ${s.points} ★. Привязку и подтверждение правил можно пройти на странице акции.</p>
      ${button('join','Привязать и вступить','primary')}`}`)
      +(s.review.length?card('На проверке',s.review.map(a=>`<div class="line"><span>№${a.id} · ${escape(a.title)} · ${money(a.price)}</span><button data-approve="${a.id}">Одобрить</button></div>`).join('')):''));
  }
  function help(){
    return card('Проверка обращения',`<p>Сообщения останутся в этом тестовом профиле. Администратор и Telegram их не получат.</p>
      ${s.help.map(x=>`<article>${escape(x.msg)}</article>`).join('')}
      <label>Текст сообщения<textarea id="support" rows="3" maxlength="1000" placeholder="Например, когда будет выдан заказ?"></textarea></label>
      ${button('support','Отправить в тестовый чат','primary')}`);
  }
  function draw(){
    $('nav').innerHTML=Object.entries(tabs).map(([k,v])=>`<button data-tab="${k}" aria-pressed="${k===tab}">${v}</button>`).join('');
    $('.content').innerHTML=({shop,order:orders,event,help})[tab]();
    $('.content').scrollTop=0;
    $('.err').hidden=true;
  }
  async function open(key){
    tab=key;
    if(!dialog.open) dialog.showModal();
    await load(true);
  }
  const value=id=>$('#'+id).value;
  const number=id=>{const el=$('#'+id);if(!el.reportValidity()) throw Error('Проверьте значение.');return el.valueAsNumber;};
  async function change(body,stay=false){
    await send(body);
    if(stay){await load(true);return;}
    if(body.action==='profile') {
      sessionStorage.removeItem('vaigame-cart-v1-guest');
      localStorage.removeItem('vaigame-after-auth');
    }
    if (body.action==='approve' && location.pathname==='/new-year' && !location.hash.startsWith('#/')) {
      history.replaceState(null,'','#nyHistory');
    }
    location.reload();
  }
  function confirmReset(all) {
    $('.content').innerHTML=card(all?'Сбросить тестовый магазин?':'Начать ивент заново?',all?
      '<p>Все ваши тестовые профили, заказы, корзины, сообщения и прогресс будут удалены. Остальные администраторы и основной магазин не затронуты.</p>':
      '<p>У этого покупателя обнулятся баллы, подарки и календарь. Прошлые заказы сохранятся, но перестанут учитываться в ивенте.</p>');
    $('.content').insertAdjacentHTML('beforeend',`<div class="row">${button('refresh','Отмена')}${button(all?'erase':'eraseEvent','Подтвердить сброс','erase')}</div>`);
  }
  root.addEventListener('click',async e=>{
    if(e.target===dialog){dialog.close();return;}
    if(e.target.closest('a')){dialog.close();return;}
    const b=e.target.closest('button');
    if(!b || pending)return;
    const d=b.dataset;
    pending=true;
    try {
      if(d.profile)return await change({action:'profile',key:d.profile});
      if(d.tab)return await open(d.tab);
      if(d.order) return await change({action:'order',id:d.order,step:d.step});
      if(d.approve) return await change({action:'approve',id:Number(d.approve)});
      switch(d.go){
        case 'fold':case 'unfold':fold(d.go==='fold');break;
        case 'close':dialog.close();break;
        case 'shop':await open('shop');break;
        case 'refresh':await open(tab);break;
        case 'exit':await send({},'/__exit');location.replace('https://vaigame.com/admin.html');break;
        case 'settings':
          await change({action:'settings',delivery:value('delivery'),delay:number('delay'),decline:value('bank')==='no'},true);
          dialog.close();msg('Сценарий сохранён');break;
        case 'balance':await change({action:'balance',value:number('balance')});break;
        case 'date':case 'today':await change({action:'date',date:d.go==='date'?value('date'):''});break;
        case 'telegram':case 'join':await change({action:d.go});break;
        case 'sample':case 'friend':await change({action:d.go,amount:number('sample')});break;
        case 'event':await change({action:'event',keys:number('keys'),points:number('points'),level:value('level')});break;
        case 'support':await change({action:'help',message:value('support')},true);break;
        case 'reset':case 'forgetEvent':confirmReset(d.go==='reset');break;
        case 'eraseEvent':await change({action:'forgetEvent',confirm:true});break;
        case 'erase':
          await send({},'/api/lab/reset',{'X-Confirm-Reset':'reset-my-test-store'});
          sessionStorage.clear();localStorage.clear();location.replace('/');break;
      }
    } catch(ex){msg(ex.message);} finally{pending=false;}
  });
  document.addEventListener('click',e=>{
    const a=e.target.closest('a[href]');
    if (!a || a.origin===location.origin) return;
    e.preventDefault();e.stopImmediatePropagation();
    if (a.hostname==='t.me' && a.pathname!=='/share/url') open('help');
    else msg('Внешняя ссылка отключена в тестовом магазине');
  },true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape' && dialog.open)e.stopPropagation();},true);
  // Состояние запрашивается после создания сессии магазином.
  for(const name of ['me','register','login','logout','topup','createOrder','pay','winterAction','checkoutCart','refTransfer','setName']) {
    const original=window.API[name];
    if (original) window.API[name]=async(...args)=>{const r=await original(...args);load();return r;};
  }
  window.addEventListener('pageshow',e=>{if(e.persisted)load();});
  window.addEventListener('vaigame:signedout',()=>load());
})();
