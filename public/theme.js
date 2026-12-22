// Подключение и автоматическое отключение сезонного оформления. Ранние нажатия на странице игры.
(function () {
  // Считаем оставшееся время от ответа сервера, даже если на устройстве сбиты часы.
  var holidayTimer;
  function holiday(on, remaining) {
    var sheet = document.getElementById('holidayStyle');
    if (!sheet) return;
    clearTimeout(holidayTimer);
    var media = on ? 'screen' : 'not all';
    if (sheet.media !== media) sheet.media = media;
    if (!on || !remaining) return;
    var until = Date.now() + remaining;
    function finish() {
      var left = until - Date.now();
      if (left <= 0) sheet.media = 'not all';
      else holidayTimer = setTimeout(finish, Math.min(left, 86400000));
    }
    finish();
  }
  document.addEventListener('DOMContentLoaded', function () {
    var sheet = document.getElementById('holidayStyle');
    if (sheet) holiday(sheet.media === 'screen', Number(sheet.dataset.left));
  });
  window.__setHoliday = function (s) {
    holiday(s.festive, s.style === 'auto' ? s.end - s.now : 0);
  };
  // Страница игры видна раньше, чем загрузятся скрипты: нажатия запоминаем по порядку, app.js повторит их, когда будет готов.
  // «Перейти к оплате» повторяем только гостю и только если это последнее нажатие: оно лишь откроет окно входа.
  // Вошедший нажмёт ещё раз сам, когда увидит сумму: с баланса заказ оплачивается сразу.
  var early = [];
  function remember(e) {
    var b = e.target.closest && e.target.closest('#view-game button');
    var a = b && ['id', 'data-id', 'data-cur', 'data-po-tab', 'data-po-more'].filter(function (k) { return b.hasAttribute(k); })[0];
    if (a) early.push('#view-game button[' + a + '="' + CSS.escape(b.getAttribute(a)) + '"]');
  }
  document.addEventListener('click', remember, true);
  window.VGEarlyTap = function (guest) {
    window.VGEarlyTap = null;
    document.removeEventListener('click', remember, true);
    early.forEach(function (s, i) {
      var b = document.querySelector(s);
      if (b && s !== early[i - 1] && (b.id !== 'gBuy' || (guest && i === early.length - 1))) b.click();
    });
  };
})();
