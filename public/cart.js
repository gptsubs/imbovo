// Корзина живёт в текущей вкладке. На сервер до оформления отправляем только лоты,
// количество и способ оплаты. Данные разных покупателей не смешиваются.
window.createStoreCart = function ({ byId,gameUrl,icon,rub,esc,toast,newReqKey,getUser,login,toBank,complete }) {
  const view = document.getElementById('view-cart');
  const btn = document.getElementById('cartBtn'), badge = document.getElementById('cartCount');
  const find = s=>view.querySelector(s), limit = 10;
  const svg = name=>`<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const label = n=>n===1 ? 'товар' : n>=2 && n<=4 ? 'товара' : 'товаров';
  const empty = ()=>({ items:[], promoCode:'', useBonus:false, payMethod:'', reqKey:newReqKey() });
  const storage = id=>'vaigame-cart-v1-'+(id || 'guest');
  const forget = id=>{ try { sessionStorage.removeItem(storage(id)); } catch {} };
  const load = id=>{
    try {
      const d=JSON.parse(sessionStorage.getItem(storage(id)));
      if (Array.isArray(d?.items) && d.items.every(i=>i && typeof i.gameId==='string'
          && Number.isInteger(i.quantity) && i.quantity>0 && i.quantity<=limit && i.extra && typeof i.extra==='object')
          && d.items.reduce((s,i)=>s+i.quantity,0)<=limit) return { ...empty(), ...d };
    } catch {}
    return empty();
  };
  const gameOf = i=>Object.hasOwn(byId,i.gameId) ? byId[i.gameId] : null;
  let owner, draft=empty(), quote=null, version=0, busy=false, noticeTimer, undo=null;
  const count = ()=>draft.items.reduce((n,i)=>n+i.quantity,0);
  function save(changed=false) {
    if (changed) draft.reqKey=newReqKey();
    try {
      if (count()) sessionStorage.setItem(storage(owner),JSON.stringify(draft));
      else forget(owner);
    } catch {}
    badge.textContent=count();
    badge.hidden=!count();
    btn.setAttribute('aria-label',count() ? `Корзина, ${count()} ${label(count())}` : 'Корзина');
  }
  function syncUser() {
    const id=getUser()?.id || 0;
    if (id===owner) {
      if (!view.hidden && !busy && quote && getUser() && getUser().balance!==quote.balance) refresh();
      return;
    }
    if (owner) { forget(owner); view.replaceChildren(); }
    const guest = id ? (owner===0 ? draft : load(0)) : null;
    owner=id; draft=load(id); undo=null; quote=null; version++; busy=false;
    if (guest?.items.length) {
      // После входа в том же окне, включая возврат с сайта Telegram.
      if (!draft.items.length) draft=guest;
      else if (count()+guest.items.reduce((s,x)=>s+x.quantity,0)<=limit) draft.items.push(...guest.items);
      else { draft=guest; toast('Оставили товары, выбранные перед входом.'); }
      forget(0);
    }
    if (getUser()?.email) for (const item of draft.items) {
      const g=gameOf(item);
      if (g && isEmail(g) && !item.account) item.account=getUser().email;
    }
    btn.hidden=false; save(!!guest?.items.length);
    if (!view.hidden) render();
  }

  const notice=document.createElement('div');
  notice.className='cart-notice'; notice.hidden=true; notice.setAttribute('role','status');
  document.body.appendChild(notice);
  const closeNotice=()=>{ clearTimeout(noticeTimer); notice.hidden=true; };
  function add(item,code,method) {
    if (busy) return toast('Дождитесь завершения оформления.');
    if (count()>=limit) { toast('В корзине уже 10 товаров. Сначала оформите эту покупку.'); return; }
    const same=draft.items.find(i=>i.gameId===item.gameId && i.packageId===item.packageId &&
      i.amount===item.amount && i.region===item.region && i.account===item.account &&
      JSON.stringify(i.extra)===JSON.stringify(item.extra));
    if (same) same.quantity++;
    else draft.items.push({ ...item, quantity:1 });
    if (code && !draft.promoCode) draft.promoCode=code;
    if (method && count()===1) draft.payMethod=method;
    undo=null; save(true); closeNotice();
    notice.innerHTML=`<span>${svg('check')} В корзине · ${count()} ${label(count())}</span>
      <a href="/#/cart">Перейти ${svg('arrow')}</a><button type="button" aria-label="Закрыть">${svg('x')}</button>`;
    notice.querySelector('button').onclick=closeNotice;
    notice.hidden=false;
    noticeTimer=setTimeout(closeNotice,5200);
    // Показываем, сколько ещё нужно, даже если покупатель продолжает выбирать
    // товары. Получатель не попадает ни в запрос расчёта, ни в уведомление.
    const key=draft.reqKey;
    API.quoteCart(request(false)).then(q=>{
      if (!q.event || q.event.preview || notice.hidden || key!==draft.reqKey) return;
      const { next, unlock }=goalsFor(q);
      const note=document.createElement('small');
      note.textContent='В зачёт акции '+rub(q.eventAmount)+(unlock ? ' · '+unlock : next ? ' · до задания на '+rub(next[0])+' ещё '+rub(next[0]-q.eventAmount) : '');
      notice.appendChild(note);
    }).catch(()=>{});

  }

  const isEmail = g=>/email|почт/i.test(g.field.label);
  const packOf = (g,i)=>g?.packages.find(p=>p.id===i.packageId);
  function fields(i,index,g) {
    const prev=draft.items.findIndex((it,k)=>k<index && it.gameId===i.gameId), pack=packOf(g,i);
    const primary={ ...g.field, key:'account' };
    return `<div class="cart-fields">${[primary,...PO.extraFor(g,pack)].map(f=>{
      const val=(f===primary ? i.account : i.extra[f.key]) || '';
      const attrs=`required data-field="${esc(f.key)}" class="ym-disable-keys"`;
      return `<label class="field"><span>${esc(f.label)}</span>${f.options
        ? `<select ${attrs}><option value="">Выберите</option>${f.options.map(([k,v])=>`<option value="${esc(k)}" ${val===k?'selected':''}>${esc(v)}</option>`).join('')}</select>`
        : `<input ${attrs} type="${f===primary && isEmail(g)?'email':'text'}" maxlength="${f===primary?120:60}" ${f===primary?'minlength="2"':''}
            value="${esc(val)}" spellcheck="false" autocomplete="off" placeholder="${esc(f.placeholder||f.label)}">`}</label>`;
    }).join('')}</div>
    ${prev>=0 ? `<button type="button" class="cart-text" data-copy="${prev}">Взять данные из товара №${prev+1}</button>` : ''}
    ${pack?.act==='login' ? '<small>'+esc((pack.desc ? pack.desc+' ' : '')+PO.accNote(g,pack))+'</small>'
      : g.field.format==='steam' ? '<small>Укажите логин для входа в Steam. Пополнение кошелька не участвует в акции.</small>'
      : isEmail(g) ? '<small>Статус и инструкции появятся в «Моих покупках».</small>' : ''}
    ${g.recordWarning ? '<small>Перед открытием кода включите запись экрана.</small>' : ''}`;
  }

  function card(i,index) {
    const g=gameOf(i), pack=packOf(g,i);
    const link=g ? esc(gameUrl(g,i.packageId)) : '';
    const title=pack?.title || i.title || 'Товар';
    return `<article class="cart-card" data-line="${index}">
      <div class="cart-product">
        ${g ? `<a class="cart-image" href="${link}" tabindex="-1" aria-hidden="true"><img src="${esc(icon(g))}" width="62" height="62" alt=""></a>` : svg('bag')}
        <div class="cart-name"><small>${esc(g?.name || 'Временно недоступно')}</small>
          ${g ? `<a href="${link}">${esc(title)}</a>` : esc(title)}</div>
        <button type="button" class="cart-trash" data-action="remove" aria-label="Удалить ${esc(title)}">${svg('trash')}</button>
      </div>
      ${i.quantity>1 ? '<button type="button" class="cart-text" data-action="split">Указать разных получателей</button>' : ''}
      ${g ? fields(i,index,g) : '<p class="err">Уберите товар из корзины, чтобы продолжить.</p>'}
      <div class="cart-bottom">
        <div class="cart-stepper"><button type="button" data-action="minus" aria-label="Уменьшить количество" ${i.quantity<=1?'disabled':''}>−</button>
          <b>${i.quantity}</b><button type="button" data-action="plus" aria-label="Увеличить количество" ${count()>=limit?'disabled':''}>+</button></div>
        <div class="cart-cost"><small data-unit>${i.quantity>1?rub(i.price)+' × '+i.quantity:''}</small>
          <strong data-price>${rub(i.price*i.quantity)}</strong></div>
      </div>
    </article>`;
  }
  function goalsFor(q) {
    const goals=[[300,'first'],[500,'c500'],[2500,'c2500']];
    const missing=q.event.rewardMin-q.event.paid;
    const unlock=missing>0 && !q.event.preview ? (missing>q.eventAmount
      ? 'до доступа к наградам ещё '+rub(missing-q.eventAmount)
      : 'после выдачи суммы хватит для доступа к наградам') : '';
    return { goals, unlock, next:goals.find(([min,key])=>!q.event.levels[key] && min>q.eventAmount) };
  }
  function eventInfo(q) {
    if (!q.event) return '';
    const n=q.eventAmount, {goals,unlock,next}=goalsFor(q);
    const reached=goals.some(([min,key])=>!q.event.levels[key] && min<=n);
    const hint=next ? `Ещё <b>${rub(next[0]-n)}</b> до задания на ${rub(next[0])}`
      : reached ? 'Суммы хватает для всех трёх заданий' : 'Все три порога уже достигнуты';
    return `<section class="cart-event"><div><a href="/new-year">${q.event.preview ? 'Пример для покупателя' : 'В зачёт акции'} ${svg('arrow')}</a>
      <strong>${rub(n)}</strong></div>
      <div class="cart-goals">${goals.map(([v,key])=>`<span class="${q.event.levels[key]?'met':n>=v?'ready':''}">
        ${q.event.levels[key] || n>=v ? svg('check'):''}${rub(v)}</span>`).join('')}</div>
      ${unlock ? '<p>'+unlock[0].toUpperCase()+unlock.slice(1)+'.</p>' : ''}
      <p>${hint}${next ? " за один заказ" : ""}.</p><small>Зачтём после выдачи. Считаем сумму после скидок без бонусов, комиссии и пополнения Steam.</small>
      ${q.event.preview ? '<small>Тестовые платежи и покупки администраторов не участвуют.</small>' :
        !q.event.joined ? '<a href="/new-year">Вступить в акцию</a>' : ''}</section>`;
  }
  function methods(q) {
    const opts=q.methods.length ? q.methods : [{ method:'', label:'Онлайн', fee:0 }];
    const list=getUser() ? [...opts,{ method:'BALANCE',label:'С баланса',fee:0 }] : opts;
    return list.map(m=>`<label class="cart-method"><input type="radio" name="payMethod" value="${esc(m.method)}"
      ${(q.method||'')===m.method?'checked':''}><span>${esc(m.label)}</span><small>${m.method==='BALANCE' ? rub(q.balance)
        : m.fee ? '+'+Number(m.fee).toLocaleString('ru-RU')+'%' : 'Без комиссии'}</small></label>`).join('');
  }
  function totals(q) {
    const short = q.method==='BALANCE' && q.balance<q.total;
    const row=(name,n)=>`<div><span>${name}</span><b>${rub(n)}</b></div>`;
    return `<h2>Ваш заказ</h2>
      <div class="cart-totals">${row(count()+' '+label(count()),q.subtotal)}
        ${q.discount ? row(q.ref ? 'Скидка друга' : 'Промокод',-q.discount) : ''}
        ${q.bonus ? row('Бонусы',-q.bonus) : ''}
        ${q.fee ? row('Комиссия за оплату',q.fee) : ''}</div>
      ${promoHtml()}
      ${q.bonusAvailable ? `<label class="cart-bonus"><input type="checkbox" id="cartBonus" ${draft.useBonus?'checked':''}>
        <span>Списать бонусы · ${rub(Math.min(q.subtotal-q.discount,q.bonusAvailable))}</span></label>` : ''}
      ${eventInfo(q)}
      ${q.total>0 ? `<div class="cart-methods"><h3>Способ оплаты</h3>${methods(q)}</div>` : ''}
      <div class="cart-total"><span>К оплате</span><strong>${rub(q.total)}</strong></div>
      ${short ? `<p class="err">Не хватает ${rub(q.total-q.balance)}. Пополните баланс или выберите другой способ оплаты.</p>` : ''}
      <p class="err" id="cartErr" role="alert" hidden></p>
      <button type="button" class="cta" id="cartPay" ${short?'disabled':''}>${!getUser() ? 'Войти и оформить' :
        q.total===0 ? 'Оформить за бонусы' : q.method==='BALANCE' ? 'Оплатить с баланса' : 'Оплатить '+rub(q.total)} ${svg('arrow')}</button>
      <small>Одна оплата за все товары. Статус каждого появится в «Моих покупках».</small>`;
  }
  function promoHtml() {
    return `<div class="promo-row"><input id="cartPromo" placeholder="Промокод" aria-label="Промокод"
      value="${esc(draft.promoCode)}" maxlength="24" autocomplete="off" ${draft.promoCode?'readonly':''}>
      <button type="button" data-action="promo">${draft.promoCode ? 'Убрать' : 'Применить'}</button></div>`;
  }
  function showError(text,code) {
    const area=find('#cartErr');
    if (!area) return toast(text);
    area.hidden=false;
    area.innerHTML=esc(text)+(code==='DISCOUNT_UNAVAILABLE'
      ? '<button class="cart-text" type="button" data-action="nodiscount">Пересчитать без скидки</button>' : '');
  }

  function render() {
    const n=count();
    version++; quote=null;
    view.innerHTML=`<div class="cart-head"><h1>Корзина</h1>${n ? `<span>${n} ${label(n)}</span>` : ''}
      ${n ? '<button type="button" class="cart-text" data-action="clear">Очистить</button>' : ''}</div>
      ${undo ? '<div class="cart-undo" role="status">Товары удалены <button type="button" class="cart-text" data-action="undo">Вернуть</button></div>' : ''}
      ${n ? `<div class="cart-grid"><section class="cart-items" aria-label="Товары">${draft.items.map(card).join('')}
        ${n<limit ? `<a class="cart-more" href="#/" data-scroll="games">${svg('plus')} Добавить товары</a>` : '<small>В одной корзине можно оплатить до 10 товаров.</small>'}
        <small>Перед оплатой проверьте данные получателей.${draft.items.some(i=>packOf(gameOf(i),i)?.act==='login') ? '' : ' Мы никогда не просим пароль от аккаунта.'}</small></section>
        <aside class="cart-summary" aria-label="Оформление" aria-live="polite"><p>Считаем стоимость…</p></aside></div>`
        : `<div class="cart-empty">${svg('cart')}<h2>Корзина пока пустая</h2><p>Выберите товары в каталоге и оплатите их вместе.</p>
          <a class="cta" href="#/" data-scroll="games">В каталог ${svg('arrow')}</a></div>`}`;
    view.inert=busy;
    if (n && !busy) refresh();
  }

  // Краткий запрос без полей получателя. Медленный ответ на предыдущий
  // выбор не должен менять цену или разблокировать кнопку оплаты.
  function request(full) {
    const { promoCode,withoutDiscount=false,useBonus,payMethod,items }=draft;
    return { promoCode,withoutDiscount,useBonus,payMethod,items:items.map(i=>({
      gameId:i.gameId, packageId:i.packageId, amount:i.amount, region:i.region, quantity:i.quantity,
      ...(full ? { account:i.account.trim(),extra:i.extra } : {}),
    })) };
  }
  async function refresh(message='') {
    const token=++version, area=find('.cart-summary');
    if (!area) return;
    quote=null;
    area.setAttribute('aria-busy','true');
    const pay=find('#cartPay');
    if (pay) pay.disabled=true;
    const promo=find('#cartPromo')?.value || '';
    try {
      const q=await API.quoteCart(request(false));
      if (token!==version) return;
      quote=q;
      let changed=false;
      for (const [k,i] of draft.items.entries()) {
        const first=q.items.find(x=>x.index===k);
        changed ||= first.price!==i.price;
        i.price=first.price;
        const el=find(`[data-line="${k}"]`);
        el.querySelector('[data-price]').textContent=rub(first.price*i.quantity);
        el.querySelector('[data-unit]').textContent=i.quantity>1 ? rub(first.price)+' × '+i.quantity : '';
      }
      save();
      area.innerHTML=totals(q);
      if (!draft.promoCode && promo) find('#cartPromo').value=promo;
      if (message || changed) showError(message || 'Цена обновилась. Проверьте сумму перед оплатой.');
    } catch (e) {
      if (token!==version) return;
      if (e.code==='CART_METHOD' && draft.payMethod) {
        draft.payMethod=''; save(true);
        return refresh('Способ оплаты изменился. Проверьте сумму.');
      }
      area.innerHTML=`<h2>Ваш заказ</h2>${promoHtml()}<p class="err" role="alert">${esc(e.message)}</p>
        <button type="button" class="btn-line" data-action="retry">Проверить ещё раз</button>`;
    } finally { if (token===version) area.removeAttribute('aria-busy'); }
  }

  function change(action,index,copy) {
    if (busy) return;
    const i=draft.items[index];
    if (action==='retry') return refresh();
    if (action==='promo' || action==='nodiscount') {
      draft.promoCode=(draft.promoCode || action==='nodiscount') ? '' : find('#cartPromo').value.trim().toUpperCase();
      find('#cartPromo').value=draft.promoCode;
      draft.withoutDiscount=action==='nodiscount';
      save(true); return refresh();
    }
    if (action==='clear' || action==='remove') {
      undo=structuredClone(draft);
      if (action==='clear') draft=empty();
      else draft.items.splice(index,1);
    } else if (action==='undo' && undo) { draft=undo; undo=null; }
    else {
      undo=null;
      if (action==='plus' && count()<limit) i.quantity++;
      else if (action==='minus' && i.quantity>1) i.quantity--;
      else if (action==='split' && i.quantity>1) {
        const parts=Array.from({ length:i.quantity },(_,k)=>({
          ...i, quantity:1, account:k ? '' : i.account, extra:k ? {} : {...i.extra},
        }));
        draft.items.splice(index,1,...parts);
      } else if (copy!=null) {
        const other=draft.items[Number(copy)];
        if (other?.gameId!==i.gameId) return;
        i.account=other.account; i.extra={...i.extra,...other.extra}; // у товара через вход в аккаунт нет сервера: выбранный не стираем
      } else return;
    }
    if (!count()) draft=empty();
    save(true); render();
    if (action==='split') find(`[data-line="${index+1}"] [data-field="account"]`)?.focus();
  }
  view.addEventListener('input',e=>{
    const f=e.target.dataset.field;
    if (!f || busy) return;
    const item=draft.items[Number(e.target.closest('[data-line]').dataset.line)];
    if (f==='account') item.account=e.target.value;
    else item.extra[f]=e.target.value;
    e.target.setCustomValidity('');
    undo=null; find('.cart-undo')?.remove(); save(true);
  });
  view.addEventListener('change',e=>{
    if (busy) return;
    if (e.target.name==='payMethod') draft.payMethod=e.target.value;
    else if (e.target.id==='cartBonus') draft.useBonus=e.target.checked;
    else return;
    undo=null; find('.cart-undo')?.remove(); save(true); refresh();
  });
  view.addEventListener('keydown',e=>{
    if (e.key==='Enter' && e.target.id==='cartPromo' && !draft.promoCode) { e.preventDefault(); change('promo'); }
  });
  view.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if (!b || busy) return;
    if (b.id==='cartPay') return pay();
    change(b.dataset.action,Number(b.closest('[data-line]')?.dataset.line),b.dataset.copy);
  });

  async function pay() {
    if (!quote || busy) return;
    if (!getUser()) return login();
    if (!draft.promoCode && find('#cartPromo').value.trim()) return change('promo');
    for (const el of view.querySelectorAll('[data-field]')) {
      const row=draft.items[Number(el.closest('[data-line]').dataset.line)], g=gameOf(row);
      const f=el.dataset.field==='account' ? g.field : g.extra.find(x=>x.key===el.dataset.field);
      const v=el.value.trim();
      let error='';
      if (!v || (f===g.field && v.length<2)) error='Заполните поле «'+f.label+'».';
      else if (f.pattern && !(new RegExp(f.pattern)).test(v)) error='Проверьте поле «'+f.label+'».';
      else if (f.format==='steam' && !/^[A-Za-z0-9_]{3,64}$/.test(v)) error='Нужен логин Steam для входа.';
      else if (el.type==='email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) error='Проверьте адрес почты.';
      el.setCustomValidity(error);
      if (!el.checkValidity()) { el.scrollIntoView({block:'center'}); el.reportValidity(); return; }
    }
    const uid=owner, data={...request(true),quote:quote.quote,expectedTotal:quote.total,reqKey:draft.reqKey};
    const payBtn=find('#cartPay'), previous=payBtn.innerHTML;
    payBtn.textContent='Проверяем товары…'; payBtn.disabled=true;
    busy=true; view.inert=true;
    try {
      const r=await API.checkoutCart(data);
      if (uid!==owner) return;
      if (!r.cartId || !r.orders?.length) throw new Error('Проверьте статус в «Моих покупках».');
      if (r.status==='canceled' || r.status==='refunded') {
        save(true);
        return refresh('Счёт закрыт. Проверьте сумму перед новой покупкой.');
      }
      draft=empty(); undo=null; quote=null; save(); version++;
      complete(r);
    } catch (e) {
      if (uid!==owner) return;
      if (['PRICE_CHANGED','BONUS_CHANGED','CART_METHOD','CART_DECLINED'].includes(e.code)) {
        save(true); return refresh(e.message);
      }
      showError(e.code==='NETWORK' ? 'Связь прервалась. Проверьте «Мои покупки» или повторите оплату этой же корзины.' : e.message,e.code);
    } finally {
      if (uid===owner) {
        busy=false; view.inert=false;
        if (payBtn.isConnected && quote) { payBtn.disabled=false; payBtn.innerHTML=previous; }
        else if (!view.hidden && count() && !find('#cartPay')) render();
      }
    }
  }

  // Повторная оплата из любой позиции ведёт к тому же общему счёту.
  function resume(order,orders) {
    const modal=document.getElementById('payModal'), body=document.getElementById('payBody');
    const group=orders.filter(o=>o.cartId===order.cartId);
    if (group.length!==order.cartCount) return toast('Обновите список покупок, чтобы увидеть всю корзину перед оплатой.');
    body.innerHTML=`<button type="button" class="icon-btn x" data-close aria-label="Закрыть">${svg('x')}</button>
      <h2>Оплата корзины</h2><p class="sub-t">${esc(order.cartId)} · ${order.cartCount} ${label(order.cartCount)}</p>
      <div class="cart-totals ym-hide-content">${group.map(o=>`<div><span>${esc(o.title)}<small>${esc(o.account)}</small></span><b>${rub(o.amount)}</b></div>`).join('')}</div>
      <p class="sub-t">Один счёт на все товары корзины, включая комиссию.</p>
      <p class="err" role="alert" hidden></p>
      <button type="button" class="cta" id="payBtn">Оплатить ${rub(order.cartTotal)} ${svg('arrow')}</button>`;
    modal.hidden=false;
    const pay=body.querySelector('#payBtn'), err=body.querySelector('.err');
    pay.onclick=async()=>{
      if (pay.disabled) return;
      pay.disabled=true;
      try {
        const r=await API.pay(order.id);
        if (r.confirmationUrl) return toBank(r.confirmationUrl,order.id);
        modal.hidden=true; location.reload();
      } catch (e) { err.textContent=e.message; err.hidden=false; pay.disabled=false; }
    };
  }
  function route(name) {
    closeNotice();
    if (name==='cart') { btn.setAttribute('aria-current','page'); if (!busy) render(); }
    else { btn.removeAttribute('aria-current'); if (!busy) { version++; view.replaceChildren(); } }
  }
  window.addEventListener('pageshow',e=>{
    if (e.persisted && !view.hidden && !busy) render();
  });
  return { add,syncUser,route,resume };
};
