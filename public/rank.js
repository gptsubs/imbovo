/* Популярность игр и товаров — один порядок для витрины (po.js) и админки (admin.js).
   Своих счётчиков продаж здесь нет: рейтинг собран по витринам конкурентов (ниже). */
(function () {
  /* Порядок игр — от самых покупаемых. Сводный рейтинг (Борда) по витринам конкурентов, декабрь 2026:
     Plati.market — счётчик «Продано» (вес ×2) и раздел «Популярные»; Kupikod — «Хиты» и список игровой валюты;
     Playerok — ряд популярных игр; RuStore Киоск — «Популярно», «Рекомендуем», «Игровая валюта»;
     LootBar — «Популярные игры с пополнением»; DTF Маркет — витрина. Учитывались только игры, которые есть у нас.
     Игр, которых нет на этих витринах, — в порядке нашего каталога, после остальных. */
  const GAME_ORDER = ['steam', 'playstation', 'app-store', 'roblox', 'pubg', 'xbox-game-pass', 'genshin', 'free-fire', 'mlbb',
    'xbox', 'battle-net', 'delta-force', 'telegram-premium', 'nintendo', 'hsr', 'zzz', 'arena-breakout', 'fortnite', 'blood-strike',
    'valorant', 'minecraft', 'wuthering-waves', 'arena-breakout-infinite', 'apex-legends', 'discord-nitro', 'arknights-endfield',
    'league-of-legends', 'marvel-rivals', 'ea-fc', 'super-sus', 'where-winds-meet', 'pubg-new-state', 'state-of-survival',
    'honor-of-kings', 'google-play'];

  /* Порядок товаров внутри игры: метки «Популярный»/«Best seller» у Midasbuy и Codashop, товар по умолчанию у Kupikod,
     первые позиции у LootBar и Playerok. Пропуски и подписки обычно продаются чаще всего. Остальные — после, как в каталоге. */
  const PKG_ORDER = {
    roblox: ['r500', 'r1000', 'r800', 'gc10_us', 'r2000', 'r300', 'r4500', 'r10000', 'plus1m'],
    pubg: ['u325', 'u60', 'u660', 'ep50', 'u1800', 'prime1', 'u3850', 'u8100'],
    genshin: ['welkin', 'c60', 'c330', 'c1090', 'c2240', 'c3880', 'c8080'],
    hsr: ['pass', 'o60', 'o330', 'o1090', 'o2240', 'o3880'],
    mlbb: ['wpass_ru', 'd275_ru', 'd165_ru', 'd565_ru', 'wpass_gl', 'd86_gl', 'd257_gl', 'd1155_ru', 'd55_ru', 'twilight_gl'],
    'free-fire': ['d110_cis', 'd341_cis', 'week_cis', 'd572_cis', 'month_cis', 'd1166_cis', 'd520_gl'],
    valorant: ['vp475_ru', 'vp1000_ru', 'vp1000_eu', 'vp2050_ru', 'vp240_ru', 'vp10_us', 'vp500_tr', 'vp3650_ru'],
    minecraft: ['java_pc', 'm1720', 'm330', 'm3500'],
    'telegram-premium': ['m3', 'm6', 'm12'],
    'arknights-endfield': ['o6', 'mpass', 'o26', 'proto', 'o40', 'weekly', 'o68', 'monthly', 'o112', 'tickets', 'flow', 'allround', 'hr', 'vision', 'o242', 'o400'],
    'delta-force': ['c320', 'c60', 'c460', 'c750', 'c1480'],
    zzz: ['interknot', 'm60', 'm330', 'm1090', 'm2240', 'm3880'],
    'wuthering-waves': ['sub', 'l60', 'l330', 'l1090', 'l2240'],
    'where-winds-meet': ['mpass', 'n60', 'n180', 'n300', 'n600', 'n900'],
    'blood-strike': ['g105', 'g320', 'pass_elite', 'g540', 'g1100', 'g2260'],
    'honor-of-kings': ['weekly', 't80', 't240', 't400', 't560', 't830', 't1245', 't2508'],
    'arena-breakout': ['b66', 'b335', 'b675', 'b1690', 'b3400', 'b6820'],
    'arena-breakout-infinite': ['b100', 'b500', 'bp_adv', 'b1000', 'b2500', 'b5000'],
    'marvel-rivals': ['l500', 'l100', 'l1000', 'l2180', 'l5680', 'l11680'],
    'whiteout-survival': ['fs99', 'fs299', 'fs499', 'fs999', 'fs1999', 'fs4999'],
    'stumble-guys': ['g800', 'g250', 'g1600', 'g5000'],
    playstation: ['tr250', 'tr500', 'tr1000', 'us10', 'tr750', 'tr1500', 'us25', 'tr2000', 'us5', 'us50', 'tr3000', 'us100', 'pl100', 'us75'],
    'xbox-game-pass': ['prem1', 'ult3', 'ess1', 'prem3', 'ess3', 'ess6', 'ess12'],
    'app-store': ['tr100', 'tr200', 'tr250', 'tr400', 'tr50', 'tr500', 'tr750', 'tr1000', 'tr1500', 'tr2000'],
    'google-play': ['us10', 'us5', 'tr100', 'us15', 'tr250', 'us25', 'tr500', 'us50', 'tr1000', 'us100'],
    'discord-nitro': ['nitro1', 'basic1'],
    fortnite: ['vb800', 'vb2400', 'crew1m', 'vb4500', 'vb12500', 'starter', 'eu10', 'eu25', 'eu50'],
    'battle-net': ['us20', 'eu20', 'us10', 'wow60_eu', 'us50', 'eu50', 'us5', 'eu100'],
    nintendo: ['us10', 'us20', 'eu15', 'us5', 'eu25', 'us35', 'us50', 'eu50'],
    xbox: ['us10', 'us20', 'us25', 'eu10', 'us15', 'eu25', 'us50', 'us5'],
  };

  // Место игры в рейтинге; игры не из рейтинга — после, в порядке каталога (i — место в каталоге).
  const gameRank = (id, i) => (GAME_ORDER.includes(id) ? GAME_ORDER.indexOf(id) : 100 + i);
  // Игры по популярности — новый массив.
  const sortGames = games => games.map((g, i) => ({ g, r: gameRank(g.id, i) })).sort((a, b) => a.r - b.r).map(x => x.g);
  // Товары игры по популярности — на месте, как Array.sort: самый покупаемый первым, остальные — после, в порядке каталога.
  // Пополнение через вход в аккаунт (act: 'login') — добавка к обычному: всегда после товаров, которым пароль не нужен.
  const sortPackages = (gameId, pkgs) => {
    const ord = PKG_ORDER[gameId] || [];
    const pos = new Map(pkgs.map((p, i) => [p, (ord.includes(p.id) ? ord.indexOf(p.id) : 50 + i) + (p.act === 'login' ? 1000 : 0)]));
    return pkgs.sort((a, b) => pos.get(a) - pos.get(b));
  };
  // Вес товара — только для порядка, нигде не показывается: игра — по месту среди игр на витрине (rank),
  // товар — по месту в игре (закон Ципфа). По нему же собрано «Популярное» на главной.
  const gameMonth = rank => Math.round((4800 * Math.pow(0.85, rank) + 40) * 4.3);
  const lotWeights = (month, n) => {
    const w = Array.from({ length: n }, (_, i) => 1 / Math.pow(i + 1, 0.95)), sw = w.reduce((a, b) => a + b, 0) || 1;
    return w.map(x => Math.max(7, Math.round(month * x / sw)));
  };
  // Веса товаров игры в порядке sortPackages. Товары через вход в аккаунт не отбирают вес у обычных.
  const pkgWeights = (month, pkgs) => {
    const w = lotWeights(month, pkgs.filter(p => p.act !== 'login').length || pkgs.length);
    return pkgs.map((p, i) => w[i] || 7);
  };
  // Steam продаётся на любую сумму, на витрине — быстрые суммы регионов. Место суммы среди них: доля региона × место суммы в регионе.
  const STEAM_REGION = { RUB: 1, KZT: 0.36, USD: 0.26, UAH: 0.2 }, STEAM_AMOUNT = [0.78, 1, 0.56, 0.36, 0.16];
  const steamScore = (cur, i) => (STEAM_REGION[cur] || 0.15) * (STEAM_AMOUNT[i] == null ? 0.1 : STEAM_AMOUNT[i]);

  window.VGRank = { GAME_ORDER, PKG_ORDER, gameRank, sortGames, sortPackages, gameMonth, lotWeights, pkgWeights, steamScore };
})();
