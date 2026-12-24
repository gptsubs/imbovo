// Этот сокет доступен только nginx. X-Buyer-Owner nginx перезаписывает
// результатом проверки основной админской сессии на каждом запросе.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { isLabOrigin } from './origins.mjs';

const base = path.resolve(process.env.LAB_DATA || '/var/lib/vaigame-test');
const run = path.resolve(process.env.LAB_RUN || '/run/vaigame-test');
const gateway = path.join(run,'shop.sock');
const pool = new Map(), resetting = new Set();
const home = id => path.join(base,'owner-'+id);
const socket = id => path.join(run,'private',id+'.sock');
fs.mkdirSync(path.join(run,'private'),{mode:0o700,recursive:true});
function worker(id,origin) {
  const current=pool.get(id);
  if (current) { current.seen=Date.now(); return current; }
  const dir=home(id);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const sock=socket(id);
  fs.rmSync(sock,{force:true});
  const proc=fork(new URL('../server.js',import.meta.url),[],{execArgv:['--disable-warning=ExperimentalWarning'],env:{
    BUYER_LAB_SOCKET:sock, DB_PATH:path.join(dir,'shop.db'), PUBLIC_URL:origin,
    PAYMENT_MODE:'test',FULFILLMENT_MODE:'auto_demo',NY_EVENT_START:'2026-12-17T00:00:00+03:00',
    BUYER_LAB_CATALOG:path.join(base,'storefront.json'),TZ:'Europe/Moscow'
  }});
  const item={proc,origin,seen:Date.now()};
  item.ready=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>proc.kill(),20000);
    proc.once('message',msg=>{ if (msg==='ready') { clearTimeout(timer); resolve(sock); } });
    proc.once('error',reject);
    proc.once('exit',()=>{
      clearTimeout(timer);
      if (pool.get(id)===item) pool.delete(id);
      reject(new Error('worker stopped'));
    });
  });
  pool.set(id,item);
  return item;
}
async function stop(id) {
  const entry=pool.get(id);
  if (!entry || entry.proc.exitCode!==null || entry.proc.signalCode) return;
  const closed=once(entry.proc,'exit');
  entry.proc.kill();
  await closed;
}
setInterval(()=>{
  for (const [id,w] of pool) if (Date.now()-w.seen>30*60e3) stop(id).catch(()=>{});
},60000).unref();

function fail(res,status) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify({error:'Тестовый магазин недоступен. Откройте его заново из админки.'}));
}
const server=http.createServer(async(req,res)=>{
  const id=req.headers['x-buyer-owner'];
  const origin='https://'+req.headers.host;
  if (!/^[1-9]\d{0,14}$/.test(id||'') || !isLabOrigin(origin)) return fail(res,403);
  if (resetting.has(id)) return fail(res,409);
  if (!['GET','HEAD','POST'].includes(req.method)) return fail(res,405);
  if (req.method==='POST' && (req.headers.origin!==origin || req.headers['x-vaigame']!=='1')) return fail(res,403);
  try {
    if (req.url==='/api/lab/reset' && req.method==='POST') {
      if (req.headers['x-confirm-reset']!=='reset-my-test-store') return fail(res,400);
      resetting.add(id);
      try {
        await stop(id);
        const dir=home(id);
        if (fs.existsSync(dir)) {
          const trash=path.join(base,'.reset-'+randomBytes(12).toString('hex'));
          fs.renameSync(dir,trash);
          fs.rmSync(trash,{recursive:true});
        }
      } finally { resetting.delete(id); }
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store',
        'Set-Cookie':['__Host-sid','__Host-vg-help','vg_help','vg_dev','vg_ref','vg_src','sid'].map(n=>n+'=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax')});
      return res.end('{"ok":true}');
    }
    // При переезде меняются абсолютные ссылки в витрине. База остаётся у того же владельца.
    const previous=pool.get(id);
    if (previous && previous.origin!==origin) await stop(id);
    if (resetting.has(id)) return fail(res,409);
    const socketPath=await worker(id,origin).ready;
    const headers={host:req.headers.host,'x-forwarded-for':'192.0.2.1','x-forwarded-proto':'https'};
    for (const k of ['user-agent','x-vaigame','origin','content-type','content-length','accept','referer']) if (req.headers[k]) headers[k]=req.headers[k];
    headers.cookie=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(x=>/^(?:__Host-sid|sid|__Host-vg-help|vg_help|vg_dev|vg_ref|vg_src|vg_tg)=/.test(x)).join('; ');
    // Запрос отправляем одним куском. Магазин отвечает быстро, и если слать тело по частям, соединение закрывалось раньше последней.
    const body=[];
    for await (const chunk of req) body.push(chunk);
    const up=http.request({socketPath,path:req.url,method:req.method,headers,agent:false},result=>{
      const h={...result.headers,'cache-control':'private, no-store','x-robots-tag':'noindex, nofollow, noarchive','referrer-policy':'same-origin'};
      if (h['set-cookie']) h['set-cookie']=h['set-cookie'].filter(x=>!/(?:^__Host-buyer-test=|;\s*domain=)/i.test(x));
      if (h.location && new URL(h.location,origin).origin!==origin) { result.resume(); return fail(res,403); }
      res.writeHead(result.statusCode,h);
      result.on('error',()=>res.destroy()).pipe(res);
    });
    up.on('error',()=>fail(res,502));
    res.on('close',()=>up.destroy());
    up.end(Buffer.concat(body));
  } catch { fail(res,503); }
});
fs.rmSync(gateway,{force:true});
server.listen(gateway,()=>fs.chmodSync(gateway,0o660));
