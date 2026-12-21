// Список получаем только для текущего профиля. Одноразовые ссылки Telegram
// не пишем в историю сайта, localStorage или аналитику.
window.StockWatch = (() => {
  const bell = '<svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 6-2.5 8h17c0-2-2.5-2-2.5-8M10 20a2.4 2.4 0 0 0 4 0"/></svg>';
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  function button(host, game, pkg, user, toast, mobile) {
    const key = JSON.stringify([game, pkg, user?.id]);
    if (host.dataset.key === key) return;
    host.dataset.key = key;
    const action = make('button', 'cta stock-action');
    action.type = 'button';
    const note = make('p', 'watch-note');
    note.setAttribute('role', 'status');
    host.replaceChildren(action, note);
    const current = () => action.isConnected && host.dataset.key === key;
    let id = 0, touched = false, go = '';
    function reset() {
      action.innerHTML = bell + 'Уведомить о поступлении';
      action.classList.remove('watch-on');
      if (mobile) mobile.textContent = 'Уведомить в Telegram';
      note.textContent = 'Одно сообщение в Telegram. Без рассылок.';
    }
    function active(value) {
      id = value;
      action.classList.add('watch-on');
      if (mobile) mobile.textContent = 'Вы подписаны';
      action.textContent = 'Отписаться';
      note.textContent = 'Вы подписаны. Бот напишет, когда товар появится в продаже.';
    }
    reset();
    if (user) API.stockList().then(({ items }) => {
      const row = items.find(x => x.game === game && x.pkg === pkg);
      if (current() && !touched && row && !row.uncertain) active(row.id);
    }).catch(() => {});
    action.onclick = async () => {
      if (go) { location.assign(go); return; }
      action.disabled = touched = true;
      note.textContent = id ? 'Отменяем подписку…' : 'Проверяем наличие…';
      try {
        if (id) {
          await API.unwatchStock(id);
          if (!current()) return;
          id = 0;
          reset();
          toast('Подписка отменена');
          return;
        }
        const res = await API.watchStock(game, pkg);
        if (!current()) return;
        if (res.available) {
          go = res.path;
          action.textContent = 'Перейти к покупке';
          if (mobile) mobile.textContent = 'К покупке';
          note.textContent = 'Уже в наличии! Откройте страницу с актуальной ценой.';
        } else if (res.url) {
          note.textContent = 'В боте нажмите «Запустить». Если Telegram не открылся, нажмите кнопку ещё раз.';
          action.textContent = 'Открыть Telegram';
          if (mobile) mobile.textContent = 'Открыть Telegram';
          location.assign(res.url);
        } else {
          active(res.id);
          toast('Вы подписаны на уведомление в Telegram');
        }
      } catch (e) {
        note.textContent = e.message;
        toast(e.message);
      } finally { action.disabled = false; }
    };
  }
  async function waiting(game, user, toast) {
    const host = document.getElementById('watchGame');
    let select = document.getElementById('watchChoice');
    const pkg = new URLSearchParams(location.search).get('p');
    // Старый адрес мог вести на конкретный, затем скрытый номинал.
    // Показываем только ранее опубликованный товар, подтверждённый сервером.
    if (pkg && !Array.from(select?.options || []).some(x => x.value === pkg)) {
      const { item } = await API.stockTarget(game, pkg).catch(() => ({}));
      if (item) {
        if (!select) {
          const label = make('label', 'stock-select', 'О чём сообщить');
          select = make('select', '');
          select.id = 'watchChoice';
          select.add(new Option('Любой товар игры', ''));
          label.append(select);
          host.before(label);
        }
        select.add(new Option(item.name, pkg));
      }
    }
    const show = () => button(host, game, select?.value || '', user, toast);
    if (select) {
      select.value = pkg || '';
      if (!select.value) select.value = '';
      select.onchange = () => {
        const url = new URL(location.href);
        if (select.value) url.searchParams.set('p', select.value);
        else url.searchParams.delete('p');
        history.replaceState(null, '', url);
        show();
      };
    }
    show();
  }
  async function profile(host, toast) {
    try {
      const { linked, items } = await API.stockList();
      if (!host.isConnected) return;
      const note = make('p', 'sec-sub');
      host.replaceChildren(note);
      if (!linked) {
        note.textContent = 'Привяжите Telegram в способах входа, чтобы видеть свои подписки здесь. В боте доступна команда /subscriptions.';
        return;
      }
      const update = () => {
        note.textContent = host.querySelector('.watch-row')
          ? 'Бот сообщит о поступлении один раз. После отправки подписка исчезнет из списка.'
          : 'Пока нет подписок. На странице недоступного товара нажмите «Уведомить о поступлении».';
      };
      for (const item of items) {
        const row = make('div', 'watch-row');
        const link = make('a', '', item.name);
        link.href = item.path;
        if (item.uncertain) link.append(make('small', '', 'Telegram не подтвердил доставку. Если товара нет, можно подписаться заново.'));
        const del = make('button', 'btn-line', 'Отписаться');
        del.type = 'button';
        del.onclick = async () => {
          del.disabled = true;
          try {
            await API.unwatchStock(item.id);
            row.remove();
            update();
            toast('Подписка отменена');
          } catch (e) { toast(e.message); del.disabled = false; }
        };
        row.append(link, del);
        host.append(row);
      }
      update();
    } catch (e) { host.textContent = e.message; }
  }
  return { button, waiting, profile };
})();
