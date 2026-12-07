/* Список 10 вариантов каталога со ссылками. */
(function () {
  const V = window.VG, i = V.i, esc = V.esc;

  function hub(g) {
    const sample = g || V.byId.pubg || V.games[0];
    return `<section class="hub">
      <div class="hub-h">
        <h1 class="h1">10 вариантов каталога</h1>
        <p class="lead">Каждый вариант — как раскладывает товары один конкурент, но в оформлении Vaigame. Товары и цены живые, с сайта; кнопка «Купить» ведёт на настоящую страницу игры. Откройте, сравните и выберите.</p>
        <div class="hub-rules">
          <span>${i('trend')}Порядок — по покупкам у конкурентов</span>
          <span>${i('search')}На экране только топ, остальное — поиск</span>
          <span>${i('layers')}Без бесконечной прокрутки</span>
          <span>${i('tag')}Цены и товары — как на сайте</span>
        </div>
      </div>
      ${g ? `<p class="hub-sel"><img src="${V.icon(g)}" alt="">Ссылки ниже откроют «${esc(g.name)}» в каждом варианте — удобно сравнивать одну и ту же игру. <a class="lnk" href="#/">Сбросить</a></p>` : ''}
      <div class="hub-grid">${V.VARIANTS.map(v => `<div class="hub-c">
          <div class="hub-n"><b>${v.n}</b><span>как у ${esc(v.comp)}</span></div>
          <h3>${esc(v.name)}</h3>
          <p>${esc(v.desc)}</p>
          <div class="hub-l">
            <a href="${v.n}.html">Каталог</a>
            <a href="${v.n}.html#/g/${sample.id}">${esc(sample.name)}</a>
            ${sample.id !== 'steam' ? `<a href="${v.n}.html#/g/steam">Steam</a>` : ''}
          </div>
        </div>`).join('')}</div>
      <p class="hub-src"><b>Откуда порядок.</b> Игры отсортированы по сводному рейтингу витрин конкурентов (декабрь 2026): счётчики «Продано» и сортировка «Популярные» на Plati.market, «Хиты» и список игровой валюты на Kupikod, популярные игры Playerok, «Популярно» в RuStore Киоске, LootBar и DTF Маркет. Игры, которых нет на этих витринах, стоят в конце — в порядке нашего каталога. Номиналы внутри игры — по меткам «Популярный» / «Хит» у Midasbuy, Codashop, Kupikod и LootBar. Числа «купили» на страницах условные, только для макета: на боевом сайте их можно брать из наших заказов.
      <br><b>Как смотреть.</b> Варианты переключаются в левой панели или стрелками ← → на клавиатуре, поиск — клавишей /.</p>
    </section>`;
  }

  V.mount({ home: () => hub(null), game: g => hub(g) });
})();
