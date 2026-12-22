// Числа, деньги и время словами — для подсказок, случаев и задач CRM.
export const num = n => Math.round(n).toLocaleString('ru-RU');
export const pct = (a, b) => b ? (Math.round(a / b * 1000) / 10).toLocaleString('ru-RU') + '%' : '—';
export const rub = n => (Math.round(n) < 0 ? '−' : '') + num(Math.abs(n)) + ' ₽';
export const kop = n => rub(n / 100); // сумма в копейках, показ в рублях
export const form = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };
export const ru = (n, one, few, many) => `${num(n)} ${form(n, one, few, many)}`;
export const persons = n => ru(n, 'человек', 'человека', 'человек');
export function lasted(ms) {
  const m = Math.max(1, Math.round(ms / 60e3));
  return m < 60 ? ru(m, 'минуту', 'минуты', 'минут') : m < 48 * 60 ? ru(Math.round(m / 60), 'час', 'часа', 'часов') : ru(Math.floor(m / 1440), 'день', 'дня', 'дней');
}
export const some = (list, n = 3) => list.slice(0, n).join(', ') + (list.length > n ? ` и ещё ${list.length - n}` : '');
export const ms = s => s ? Date.parse(String(s).replace(' ', 'T') + 'Z') : 0;
export const iso = t => t ? new Date(t).toISOString() : null;
export const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
// Дата и время по Москве: все отчёты CRM — в одном поясе, чей бы ни был браузер.
const MSK = 3 * 3600e3;
export const mskDay = t => new Date(t + MSK).toISOString().slice(0, 10);
export const mskTime = t => { const s = new Date(t + MSK).toISOString(); return `${s.slice(8, 10)}.${s.slice(5, 7)} в ${s.slice(11, 16)}`; };
export function median(list) {
  if (!list.length) return null;
  const a = [...list].sort((x, y) => x - y), k = a.length >> 1;
  return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
}
