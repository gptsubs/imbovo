// Подключение и автоматическое отключение сезонного оформления.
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
})();
