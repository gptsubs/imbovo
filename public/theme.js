// Ставит тему до отрисовки, чтобы не было вспышки светлой темы.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('vaigame-theme'); } catch (e) {}
  var mq = window.matchMedia('(prefers-color-scheme: dark)');
  var root = document.documentElement;
  var raf1 = 0, raf2 = 0;

  function apply(instant) {
    var t = saved || (mq.matches ? 'dark' : 'light');
    if (instant) {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      root.classList.add('theme-switching');
      root.setAttribute('data-theme', t);
      void root.offsetHeight;
      raf1 = requestAnimationFrame(function () {
        raf1 = 0;
        raf2 = requestAnimationFrame(function () {
          raf2 = 0;
          root.classList.remove('theme-switching');
        });
      });
    } else {
      root.setAttribute('data-theme', t);
    }
  }

  apply(false);
  mq.addEventListener && mq.addEventListener('change', function () { if (!saved) apply(true); });
  window.addEventListener('storage', function (e) {
    if (e.key === 'vaigame-theme') {
      saved = e.newValue;
      apply(true);
    }
  });
  window.__setTheme = function (t) {
    saved = t;
    try { localStorage.setItem('vaigame-theme', t); } catch (e) {}
    apply(true);
  };

  // Оформление магазина независимо от выбранной пользователем темы.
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
