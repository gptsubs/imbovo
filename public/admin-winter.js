'use strict';
// Все изменения выполняются через обычную сессию админки с двухфакторной проверкой.
// Локальный черновик остатков никогда не отправляется автоматически.
window.renderWinterAdmin = async function({box,esc,rub,toast,STATUS,current,stats}) {
  const panel = document.createElement('div');
  panel.className = 'winter-admin';
  panel.innerHTML = '<p class="empty">Собираем данные об акции…</p>';
  box.replaceChildren(panel);
  const valid = () => current() && panel.isConnected;
  const $ = sel => panel.querySelector(sel);
  const sum = list => list.reduce((v,n)=>v+n,0);
  const number = n => Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
  const time = ms => new Date(ms).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const styles = { classic:'Обычное', auto:'По датам ивента', holiday:'Новогоднее' };
  const label = {allowAccount:'Разрешить участие с ручной проверкой призов',pause:'Пауза',resume:'Возобновление',fund:'Остатки',approve:'Выдача',hold:'Уточнение',return:'Повторный выбор',freeze:'Проверка участия',unfreeze:'Снятие проверки',extend:'Продление',restore:'Восстановление дня',partial:'Коррекция возврата',resolve:'Проверка пополнения завершена'};
  const stateName = {review:'На проверке',hold:'Нужны уточнения',returned:'Возвращено',issued:'Оформлено'};
  const origin = {gift:'Подарок',shop:'За баллы',super:'Календарь'};
  const btn = (act,title,id='',style='') => `<button type="button" data-ny-act="${act}" data-id="${esc(id)}" class="adm-btn adm-btn-sm ${style}">${title}</button>`;
  const metric = (title,n) => `<div><small>${title}</small><b>${n}</b></div>`;
  const table = (heads,rows) => `<div class="adm-table"><table><thead><tr>${heads.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const tr = cells => `<tr>${cells.map(c=>`<td>${c}</td>`).join('')}</tr>`;
  const person = p => `<button type="button" data-uid="${p.id}" class="user-link">${esc(p.name)} · #${p.id}</button>`;
  const flagList = p => [p.manualFreeze && 'Проверка · '+p.manualFreeze,p.debt && 'Минус после возврата',...p.flags].filter(Boolean).map(f=>`<small>${esc(f)}</small>`).join('');
  const pending = a => a.state==='review' || a.state==='hold';
  const actions = (a,id) => pending(a)
    ? btn('approve','Выдать',id,'adm-btn-accent')+btn('hold','Уточнить',id)+btn('return','Вернуть выбор',id)
    : a.state==='issued' && a.orders.length && a.orders.every(o=>['canceled','refunded'].includes(o.status))
      ? btn('return','Вернуть выбор',id) : '';
  let data, people, busy = false;
  function prizeRows(list) {
    return table(['Заявка','Участник','Приз и получатель','Статус','Действия'],list.map(a=>{
      const it = data.items[a.item], p = people.get(a.user_id);
      const orders = a.orders.map(o=>`<small><a target="_blank" rel="noopener" href="/admin.html#order=${encodeURIComponent(o.id)}">${esc(o.id)} · ${STATUS[o.status]}</a></small>`).join('');
      return tr([`№${a.id} · ${origin[a.origin]}<small>${time(a.created)} МСК</small>`,
        person(p)+flagList(p)+`${a.sameRecipient ? '<small class="wa-alert">Совпадает получатель с #'+a.sameRecipient+'</small>':''}<small>Учтено покупок на ${rub(p.paid)} · занято ${rub(p.used)} лимита</small>`,
        `<b>${it ? esc(it.t) : 'Остаток бонусами'}</b><small>${it ? esc(it.gn)+' · ' : ''}${rub(a.price)}${a.points?' · '+number(a.points)+' баллов':''}</small>${esc(a.contact||'')}${data.warnings[a.item]?'<small class="wa-alert">'+esc(data.warnings[a.item])+'</small>':''}`,
        stateName[a.state]+orders+(a.note?' <small>'+esc(a.note)+'</small>':''),
        '<div class="wa-actions">'+actions(a,a.id)+'</div>']);
    }).join(''));
  }
  function budgetCard(b) {
    const pct=b.total*100/b.limit, free=b.limit-b.total;
    const money=n=>number(n)+' ₽';
    return `<section class="wa-card" id="waBudget">
      <div class="wa-line"><h3>Бюджет наград · ${number(pct)}%</h3><b>${money(b.total)} из ${money(b.limit)}</b></div>
      <progress aria-label="Использование бюджета наград" max="${b.limit}" value="${Math.min(b.limit,b.total)}"></progress>
      <div class="wa-line"><b>${free>=0 ? 'Свободно '+money(free) : 'Превышение '+money(-free)}</b>
      <span>Потрачено ${money(b.actual)} · В резерве ${money(b.reserved)}</span></div>
      <div class="wa-metrics">${metric('Товары из подарков',money(b.by.gift))}${metric('Товары за баллы',money(b.by.shop))}
      ${b.by.super ? metric('Ранее выдано за календарь',money(b.by.super)) : ''}${metric('Бонусы всех видов',money(b.by.bonus))}${metric('Ожидают выбора',money(b.by.open))}</div>
      <p>В расходах учтены подтверждённые закупки и списанные скидки. Резерв включает заявки на проверке, ещё не использованные бонусы и товары по оценке закупки. Без котировки используем номинал. До выбора приза берём самый дорогой доступный вариант уровня.</p>
      <div class="wa-line"><b>Telegram</b>${b.alerts.map(a=>`<span>${a.percent}% · ${money(a.threshold)} · ${a.sent ? 'отправлено '+time(a.sent) : a.created ? 'в очереди' : 'ожидается'}</span>`).join('')}</div>
      <p>${!b.configured?'Получатель Telegram не настроен. ':''}Уведомления не приостанавливают выдачу. Реклама и оплаченные товары покупателей в бюджет наград не входят.</p>
    </section>`;
  }
  function draw(d) {
    if (!valid()) return;
    if (!d.enabled) { panel.innerHTML='<p class="empty">Новогодняя акция пока не подключена.</p>';return; }
    window.__setHoliday?.(d);
    const expanded = [...panel.querySelectorAll('details[open]')].map(e=>e.id);
    data=d; people=new Map(d.people.map(p=>[p.id,p]));
    const users = d.people, pool = d.pool, queue=d.prizes.filter(pending), issued=d.prizes.filter(a=>a.state==='issued');
    const before = d.now<d.start, ended=d.now>=d.end;
    const state = d.paused ? 'На паузе' : before ? 'До старта' : ended ? 'Приём оплат завершён' : 'Акция идёт';
    const log = d.history.map(h=>{
      const x=h.details;
      if (h.action==='style') return tr([time(h.at),'#'+h.admin_id,'Оформление сайта',styles[x.before]+' → '+styles[x.mode]]);
      const item = h.action==='fund' ? x.before.join(' / ')+' → '+x.left.join(' / ')
        : h.action==='partial' ? x.order+' · '+rub(x.was)+' → '+rub(x.value)
        : [x.uid && 'Участник #'+x.uid,x.id && 'Заявка №'+x.id,x.day && 'День '+x.day,x.ref,x.reason||x.note].filter(Boolean).join(' · ');
      return tr([time(h.at),'#'+h.admin_id,esc(label[h.action]||h.action),esc(item)]);
    }).join('');
    const inc = d.incidents.map(i=>`<div class="wa-line"><span>${esc(i.ref)} · участник #${i.user_id} · ${esc(i.reason)}</span>${btn('resolve','Завершить проверку',i.ref)}</div>`).join('');
    const totals = pool.total.map((v,i)=>v-pool.left[i]);
    panel.innerHTML = `<section class="wa-card">
      <div class="wa-line"><h2>Новый год · ${state}</h2><div class="wa-actions"><a class="adm-btn" href="/new-year" target="_blank" rel="noopener">Страница акции ↗</a>
      ${btn('reload','Обновить')}${d.paused ? btn('resume','Возобновить','','adm-btn-accent') : d.now<d.claimEnd ? btn('pause','Приостановить','','adm-btn-danger'):''}</div></div>
      <p>Период с ${time(d.start)} по ${time(d.end-1)} МСК · обновлено ${time(d.now)} МСК</p>
      ${d.paused ? `<p><b>${esc(d.pauseReason)}</b> Новые оплаты не учитываются. Доступны ранее открытые подарки и бонусы.</p>` : ''}
      ${Object.keys(d.warnings).length ? `<div class="wa-supply"><b>Проверить до выдачи</b>${Object.entries(d.warnings).map(([id,msg])=>`<p>${esc(d.items[id].t)} · ${esc(msg)}</p>`).join('')}</div>` : ''}
      <div class="wa-metrics">${metric('Участники',users.length)}${metric('Из них покупатели',users.filter(p=>p.paid>0).length)}
      ${metric('Учтено покупок',rub(sum(users.map(p=>p.paid))))}${metric('Открыли подарков',d.opened)}${metric('Выбирают приз',d.waiting)}
      ${metric('Товаров за баллы',number(sum(pool.exchanged)))}${metric('Свободно призов',number(sum(pool.left))+' из '+number(sum(pool.total)))}
      ${metric('Номинал оформленных призов',rub(sum(issued.map(a=>a.price))))}${metric('Ждут проверки',rub(sum(queue.map(a=>a.price))))}
      ${metric('Закуплено призов',rub(+d.giftCost.rub.toFixed(2))+(d.giftCost.usd?' + $'+number(d.giftCost.usd):''))}
      ${metric('Потрачено бонусов',rub(d.spent))}${metric('Бонусы на счетах',rub(sum(users.map(p=>p.wallet))))}
      </div>
      <p>Номинал включает бонусы и товары по оценке из правил. Закупки показывают расходы по исполненным поставщиками призовым заказам. Потраченные бонусы уже входят в номинал.</p>
    </section>
    ${budgetCard(d.budget)}
    ${d.duplicates.length ? `<section class="wa-card"><h3>Приостановлено участие · ${d.duplicates.length}</h3>
      <p>IP и браузер совпали у разных аккаунтов. После проверки можно восстановить доступ второму аккаунту. Его призы останутся на ручной проверке.</p>
      ${d.duplicates.map(x=>`<div class="wa-line"><span>${person({id:x.user_id,name:'Аккаунт'})} · первый участник #${x.earlier}</span>
      ${btn('allowAccount','Разрешить участие',x.user_id)}</div>`).join('')}</section>` : ''}
    <section class="wa-card" id="waStyle">
      <div class="wa-line"><h3>Оформление сайта</h3>
        <div class="wa-actions" role="group" aria-label="Оформление сайта">
          ${Object.entries(styles).map(([k,name])=>`<button type="button" class="adm-btn ${d.style===k?'adm-btn-accent':''}" data-ny-act="style" data-id="${k}" aria-pressed="${d.style===k}" ${d.style===k?'disabled':''}>${name}</button>`).join('')}
        </div>
      </div>
      <p>${d.style==='auto' ? `Автоматически с ${time(d.start)} до ${time(d.end)} МСК. Сейчас оформление ${d.festive?'новогоднее':'обычное'}.` : 'Выбранный вид сохранится до ручного переключения.'} Участие в ивенте и выдача призов от оформления не зависят.</p>
    </section>
    <section class="wa-card">
      <div class="wa-line"><h3>Общий фонд подарков и наград за баллы</h3><span>Стартовый запас — ${sum(d.initial)} шт.</span></div>
      <p>Открытый подарок и товар за баллы занимают по одному месту, включая заявки на проверке. Меняйте только свободный остаток. При нуле уровень закрыт для новых открытий и обменов. Снежинки запас не расходуют.</p>
      ${table(['Уровень','Старт','В фонде','Подарки','За баллы','Свободно','Шанс сейчас','Новый остаток'], d.tiers.map((t,i)=>tr([
        esc(t.name),d.initial[i],pool.total[i],totals[i]-pool.exchanged[i],pool.exchanged[i],pool.left[i],number(pool.odds[i])+' %',
        `<input class="adm-input" data-left="${i}" aria-label="Остаток · ${esc(t.name)}" type="number" step="1" min="0" max="100000" required value="${pool.left[i]}">`])).join(''))}
      <div class="wa-line"><span id="waTotal" role="status"></span>${btn('fund','Сохранить остатки','','adm-btn-accent')}</div>
    </section>
    <section class="wa-card"><h3>Требуют проверки · ${d.reviewCount}</h3>
      ${inc}${queue.length ? prizeRows(queue) : '<p>Заявок на выдачу нет.</p>'}
      <p>При совпадении сети, браузера или получателя у разных участников сверяйте историю заказов. Одно совпадение не доказывает нарушение. Комментарий к заявке увидит покупатель.</p>
    </section>
    <details class="wa-card" id="waPrizes"><summary>Все призы · ${d.prizes.length}</summary>${prizeRows(d.prizes)}</details>
    <details class="wa-card" id="waPeople"><summary>Участники · ${users.length}</summary>
      <p>Снятие проверки, восстановление дня или продление дают на обмен минимум 72 часа с момента решения.</p>
      ${table(['Участник','Покупки','Лимит занят','Баллы / снежинки','Бонусы','Обмен по МСК','Действия'],users.map(p=>tr([
        person(p)+flagList(p),rub(p.paid),rub(p.used),number(p.pts)+' / '+number(p.keys),rub(p.wallet),time(p.until-1),
        `<div class="wa-actions">${btn(p.manualFreeze?'unfreeze':'freeze',p.manualFreeze?'Снять проверку':'На проверку',p.id)}${btn('extend','Продлить',p.id)}${btn('restore','Вернуть день',p.id)}</div>`])).join(''))}
    </details>
    <details class="wa-card" id="waPartial"><summary>Учесть подтверждённый частичный возврат</summary>
      <p>Укажите общую уже возвращённую сумму за товары по заказу без комиссии. Действие пересчитает начисления и задания. Денежный перевод не выполняется. Полные возвраты обрабатываются автоматически при смене статуса заказа.</p>
      <div class="wa-actions"><input class="adm-input" id="waOrder" placeholder="VG-…" aria-label="Номер заказа"><input type="number" min="0" step="1" required id="waBack" class="adm-input" placeholder="Всего возвращено, ₽" aria-label="Сумма возврата">
      ${btn('partial','Учесть возврат')}</div>
    </details>
    <details class="wa-card" id="waLog"><summary>Журнал действий · последние 150</summary>${table(['Время МСК','Админ','Действие','Изменения'],log)}</details>`;
    for (const id of expanded) if ($('#'+id)) $('#'+id).open = true;
    total();
  }
  function stockInputs() {return [...panel.querySelectorAll('[data-left]')];}
  function total() {
    const inputs=stockInputs(), ok=inputs.every(el=>el.validity.valid);
    const left=inputs.map(el=>el.valueAsNumber), free=sum(left);
    const max = sum(left.map((x,i)=>{
      const options = [...data.tiers[i].items,...data.shop.filter(p=>p.tier===i).map(p=>p.id)];
      return x*Math.max(...options.map(k=>data.items[k].v));
    }));
    $('#waTotal').textContent = ok
      ? `Свободно после сохранения — ${number(free)}. Максимальный номинал оставшихся призов — ${rub(max)}.`
      : 'Проверьте значения. Допускаются целые числа от 0 до 100 000.';
    $('[data-ny-act=fund]').disabled = !ok || left.every((n,i)=>n===data.pool.left[i]);
  }
  async function send(args) {
    if (busy) return;
    busy=true;
    panel.setAttribute('aria-busy','true');
    try {
      const result = args ? await API.admin.winterChange(args) : await API.admin.winter();
      if (valid()) draw(result);
      if (args) { toast('Изменения сохранены'); stats().catch(()=>{}); }
    } catch (e) {
      if (!data && valid()) panel.innerHTML=`<p class="empty">${esc(e.message)}</p>`;
      else toast(e.message);
    } finally { busy=false; panel.removeAttribute('aria-busy'); }
  }
  panel.oninput = e => { if (e.target.hasAttribute('data-left')) total(); };
  panel.onclick = e => {
    const b=e.target.closest('[data-ny-act]');
    if (!b || !data || busy) return;
    const {nyAct:action,id}=b.dataset, params={action};
    if (action==='reload') return send();
    if (action==='style') {
      if (stockInputs().some((el,i)=>el.valueAsNumber!==data.pool.left[i])) return toast('Сначала сохраните или сбросьте изменения фонда.');
      if (confirm('Применить оформление «'+styles[id]+'» для всех посетителей? Ивент продолжит работать по своему расписанию.')) {
        return send({action,mode:id,before:data.style});
      }
      return;
    }
    if (action==='pause' || action==='resume' || action==='fund') {
      params.revision=data.revision;
      if (action==='fund') {
        params.left=stockInputs().map(el=>el.valueAsNumber);
        params.before=data.pool.left;
        const delta=params.left.flatMap((n,i)=>n===params.before[i]?[]:[data.tiers[i].name+' · '+params.before[i]+' → '+n]);
        if (!delta.length || !confirm('Изменить свободный остаток? Это сразу отразится на сайте.\n\n'+delta.join('\n'))) return;
      } else if (action==='pause') {
        params.note=prompt('Приостановить акцию сейчас? Укажите публичную причину паузы. Участники сохранят открытые подарки.','Акция временно приостановлена.');
        if (params.note===null) return;
      } else if (!confirm('Возобновить акцию и открыть обмен наград? Оплаты за время паузы останутся исключены.')) return;
    } else if (['approve','hold','return'].includes(action)) {
      const a=data.prizes.find(x=>x.id===+id);
      params.id=a.id; params.updated=a.updated;
      if (action==='approve') {
        if (data.warnings[a.item] && !confirm(data.warnings[a.item]+' Вы уже проверили возможность выдачи?')) return;
        if (!confirm(`Выдать приз №${a.id} на ${rub(a.price)} участнику #${a.user_id}? ${a.contact ? 'Получатель '+a.contact+'. Возможна автоматическая закупка.' : 'Бонусы зачислятся сразу.'}`)) return;
      } else {
        params.note=prompt(action==='return' ? 'Вернуть выбор приза или баллы? Укажите причину для участника.' : 'Что нужно уточнить? Участник увидит этот комментарий.')?.trim();
        if (!params.note) return;
      }
    } else {
      if (action==='resolve') params.ref=id;
      else if (action==='partial') {
        params.order=$('#waOrder').value.trim().toUpperCase();
        params.value=$('#waBack').valueAsNumber;
        if (!params.order || !$('#waBack').validity.valid) return toast('Проверьте номер заказа и сумму.');
      } else {
        params.uid=Number(id);
        if (action==='restore') {
          const text=prompt('Какое окошко восстановить бесплатно? Введите дату по Москве в формате ДД.ММ.ГГГГ');
          if (!text) return;
          const [dd,mm,yyyy]=text.trim().split('.');
          const iso=`${yyyy}-${mm}-${dd}`;
          const utc=Date.parse(iso+'T00:00:00Z');
          if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0,10)!==iso) return toast('Проверьте дату.');
          params.day=1+Math.floor(utc/86400000)-Math.floor((data.start+10800000)/86400000);
        }
      }
      const target=params.uid?' · участник #'+params.uid:params.ref||params.order+' · '+rub(params.value);
      params.note=prompt(label[action]+' '+target+(action==='freeze'?'. Укажите причину для участника. Он увидит её на странице акции.':'. Укажите основание для журнала.'))?.trim();
      if (!params.note) return;
    }
    send(params);
  };
  return send();
};
