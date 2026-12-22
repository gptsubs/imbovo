#!/usr/bin/env node
// Расход на рекламу по дням для CRM. Скрипт только читает отчёт Яндекс Директа и складывает числа в файл,
// сайт берёт их оттуда: ключ рекламного кабинета сайту не нужен.
// Запускает таймер vaigame-ads (scripts/systemd). Ключ — LoadCredential, вручную — через stdin:
//   sudo cat <файл с ключом> | ADS_CONFIG=… ADS_OUT=… node scripts/ads-spend.mjs
// Настройки, /etc/vaigame-ads/config.json: { "login": "логин кабинета", "campaigns": [номера кампаний магазина] }
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const API = 'https://api.direct.yandex.com/json/v5/';
const DAYS = 92;               // Директ уточняет расход задним числом, поэтому каждый раз берём весь отрезок заново
const PATIENCE = 10 * 60e3;    // столько ждём отчёт, который Директ готовит в очереди
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Первая строка отчёта — названия столбцов, дальше по строке на день и кампанию.
export function parseReport(tsv) {
  const [head, ...rows] = String(tsv).trim().split('\n').map(l => l.split('\t'));
  const at = name => { const i = head.indexOf(name); if (i < 0) throw new Error(`в отчёте нет столбца ${name}`); return i; };
  const [date, shows, clicks, cost] = ['Date', 'Impressions', 'Clicks', 'Cost'].map(at), days = {};
  for (const r of rows) {
    if (!/^\d{4}-\d\d-\d\d$/.test(r[date])) throw new Error('в отчёте строка без даты');
    const n = i => { const v = Number(r[i] === '--' ? 0 : r[i]); if (!Number.isFinite(v)) throw new Error('в отчёте не число'); return v; };
    const d = days[r[date]] ||= { cost: 0, clicks: 0, shows: 0 };
    d.cost = Math.round((d.cost + n(cost)) * 100) / 100; d.clicks += n(clicks); d.shows += n(shows);
  }
  return days;
}

export async function fetchSpend({ token, login, campaigns, from, to, get = fetch, wait = sleep, now = Date.now }) {
  const ask = (path, body, headers = {}) => get(API + path, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(120e3),
    headers: { Authorization: 'Bearer ' + token, 'Accept-Language': 'ru', 'Content-Type': 'application/json; charset=utf-8', ...headers } });
  // На сервере есть ключ и от другого кабинета: чужой расход в магазин попасть не должен.
  const who = await (await ask('clients', { method: 'get', params: { FieldNames: ['Login'] } })).json();
  const got = who.result?.Clients?.map(c => c.Login) || [];
  if (got.length !== 1 || got[0] !== login) throw new Error(who.error ? `Директ не принял ключ: ${who.error.error_string}` : 'ключ от другого кабинета');
  const params = { SelectionCriteria: { DateFrom: from, DateTo: to, Filter: [{ Field: 'CampaignId', Operator: 'IN', Values: campaigns.map(String) }] },
    FieldNames: ['Date', 'Impressions', 'Clicks', 'Cost'], ReportName: 'crm_' + now(), ReportType: 'CAMPAIGN_PERFORMANCE_REPORT',
    DateRangeType: 'CUSTOM_DATE', Format: 'TSV', IncludeVAT: 'YES', IncludeDiscount: 'NO' };
  for (const till = now() + PATIENCE; now() < till;) {
    const r = await ask('reports', { params }, { processingMode: 'auto', returnMoneyInMicros: 'false', skipReportHeader: 'true', skipReportSummary: 'true' });
    if (r.status === 200) return parseReport(await r.text());
    if (r.status !== 201 && r.status !== 202) throw new Error(`Директ ответил ${r.status}: ${(await r.text()).slice(0, 200)}`);
    await wait(Math.min(60, Math.max(1, Number(r.headers.get('retryIn')) || 5)) * 1000);
  }
  throw new Error('Директ не подготовил отчёт за 10 минут');
}

async function main() {
  const dir = process.env.CREDENTIALS_DIRECTORY, out = process.env.ADS_OUT || '/var/lib/vaigame-ads/spend.json';
  const token = fs.readFileSync(dir ? path.join(dir, 'direct-token') : 0, 'utf8').trim();
  const { login, campaigns } = JSON.parse(fs.readFileSync(process.env.ADS_CONFIG || '/etc/vaigame-ads/config.json', 'utf8'));
  if (!token || !login || !campaigns?.length) throw new Error('нет ключа, логина или номеров кампаний');
  const day = n => new Date(Date.now() + 3 * 3600e3 - n * 864e5).toISOString().slice(0, 10), from = day(DAYS);
  const days = await fetchSpend({ token, login, campaigns, from, to: day(0) });
  // Дни старше отрезка уже не меняются: оставляем, что сохранили раньше.
  let old = {};
  try { old = JSON.parse(fs.readFileSync(out, 'utf8')).days || {}; } catch {}
  for (const d of Object.keys(old)) if (d < from) days[d] = old[d];
  fs.writeFileSync(out + '.new', JSON.stringify({ at: new Date().toISOString(), days }), { mode: 0o644 });
  fs.chmodSync(out + '.new', 0o644); // маска прав процесса могла закрыть файл от сайта
  fs.renameSync(out + '.new', out);
  console.log(`Расход на рекламу: дней ${Object.keys(days).length}, всего ${Object.values(days).reduce((n, d) => n + d.cost, 0).toFixed(2)} ₽`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href)
  main().catch(e => { console.error('Расход на рекламу не обновлён:', e.message); process.exitCode = 1; });
