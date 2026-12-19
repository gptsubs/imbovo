import { readFileSync } from 'node:fs';
import { DAY, KEYS, MSK, REWARD_MIN, midnight } from './winter-rules.mjs';

const read = file => readFileSync(new URL(`./winter/${file}.html`, import.meta.url), 'utf8');
const symbols = read('symbols'), banner = read('banner');
const page = read('page').replace('{{rules}}', () => read('rules')).replace('{{faq}}', () => read('faq'));
const ru = options => new Intl.DateTimeFormat('ru-RU', { timeZone:'Europe/Moscow', ...options });
const day = ru({ day:'numeric', month:'long' }), date = ru({ day:'2-digit', month:'2-digit', year:'numeric' });
const time = ru({ hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' });
const short = ru({ day:'2-digit', month:'2-digit' });
const nav = `<a href="/new-year" data-nav="winter"><svg class="i"><use href="#i-flake"/></svg><span class="lbl">Новый год</span></a>`;
const counter = `<a class="ny-points ym-hide-content" id="nyPoints" href="/new-year" hidden><svg viewBox="0 0 64 64" aria-hidden="true"><use href="#ic-pt"/></svg><b></b></a>`;
const pause = 'Акция приостановлена. Новые оплаты не участвуют. Ранее открытые подарки и полученные призы сохранены.';
// Решение принимает сервер до первого кадра. При отключении браузер полностью
// исключает дополнительную таблицу стилей из каскада.
export function holidayPage(html, s) {
  if (!s.enabled) return html;
  const left = s.style==='auto' && s.festive ? s.end-s.now : 0;
  const link = `<link id="holidayStyle" rel="stylesheet" href="holiday.css?v=1" media="${s.festive?'screen':'not all'}" data-left="${left}">`;
  return html.replace('</head>', link+'\n</head>');
}
export function winterPage(html, s, direct = false) {
  if (!s.enabled) return html;
  const show = s.now >= s.start && s.now < s.end;
  if (!direct && !s.keepWallet && !s.paused && s.now >= Math.max(s.bonusEnd, s.claimEnd) + 10 * DAY) return s.festive ? holidayPage(html,s) : html;
  html = html.replace('<body>', '<body>'+symbols)
    .replace('</head>', '<link rel="stylesheet" href="winter.css?v=1">\n</head>')
    .replace('<script src="app.js', '<script src="winter.js?v=1"></script>\n<script src="app.js')
    .replace('<button class="bal" id="balBtn"', counter+'\n      <button class="bal" id="balBtn"');
  html = holidayPage(html,s);
  const menu = s.now<s.start ? nav.replace('data-nav="winter"', 'data-nav="winter" hidden') : nav;
  html = html.replace('<a href="#/" data-scroll="games">', menu+'\n    <a href="#/" data-scroll="games">');
  if (s.now<s.end) {
    // Оставляем знакомую приложению карусель в DOM для бесшовного завершения акции.
    const info = s.paused ? pause : s.remaining===0 ? 'Свободные подарки закончились. Обмен баллов закрыт. Ранее открытые подарки сохранены.' : '';
    let promo = info ? banner.replace(/(<p id="nyPitch">).*?<\/p>/, '$1'+info+'</p>') : banner;
    if (show) html = html.replace('<h1>', '<h2>').replace('</h1>', '</h2>');
    else promo = promo.replace('id="nyPromo"', 'id="nyPromo" hidden').replace('<h1>','<h2>').replace('</h1>','</h2>');
    html = html.replace('<section class="hero" id="hero"', promo+'<section class="hero" id="hero"'+(show?' hidden':''));
  }
  if (!direct) return html;
  const weeks = [];
  for (let d=midnight(s.start);d<s.end;d+=7*DAY) weeks.push(short.format(d)+'–'+short.format(Math.min(s.end-1,d+6*DAY)));
  const fields = {
    giftKeys:KEYS, rewardMin:REWARD_MIN,
    start:day.format(s.start), short:date.format(s.start),
    full:`${day.format(s.start)} ${new Date(s.start+MSK).getUTCFullYear()} года, ${time.format(s.start)}`,
    weeks:weeks.join(', '),
  };
  const content = page.replace(/\{\{(\w+)\}\}/g, (_, key) => fields[key]);
  const title = 'Новогодний ивент 2027 — Vaigame';
  const desc = 'Календарь, задания, подарки и правила новогодней акции Vaigame. Сроки и текущий призовой фонд.';
  // У ивента отдельный документ с noindex. На главную возвращаемся по её настоящему адресу.
  return html.replace(/href="#\/" data-scroll="(games|faq)"/g, 'href="/#$1" data-scroll="$1"')
    .replaceAll('href="#/"', 'href="/"')
    .replace(/<title>.*?<\/title>/, `<title>${title}</title><meta name="robots" content="noindex,follow">`)
    .replace(/(<meta property="og:title" content=")[^"]+/, '$1'+title)
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]+/, '$1'+desc)
    .replace('<h1>', '<h2>').replace('</h1>', '</h2>')
    .replace('<div id="view-home">', () => `<div class="ny-wrap ym-hide-content" id="view-winter">${content}</div>\n  <div id="view-home" hidden>`);
}
