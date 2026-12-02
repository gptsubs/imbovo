// Ставит тему до отрисовки, чтобы не было вспышки светлой темы.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('gemgrad-theme'); } catch (e) {}
  var mq = window.matchMedia('(prefers-color-scheme: dark)');
  function apply() {
    var t = saved || (mq.matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', t);
  }
  apply();
  mq.addEventListener && mq.addEventListener('change', function () { if (!saved) apply(); });
  window.__setTheme = function (t) {
    saved = t;
    try { localStorage.setItem('gemgrad-theme', t); } catch (e) {}
    apply();
  };
})();
