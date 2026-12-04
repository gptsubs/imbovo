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
})();
