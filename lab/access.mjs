// Загружает только основной магазин. В тестовый процесс не передаются ни
// cookie основного сайта, ни данные администратора, ни доступ к его базе.
import { randomBytes, createHash } from 'node:crypto';

const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const cookie = '__Host-buyer-test';
export function createAccess({ origin, store, currentUser, valid, read, cookies, now=Date.now }) {
  const host = new URL(origin).host;
  const tickets = new Map(), sessions = new Map();
  function prune() {
    for (const map of [tickets,sessions]) {
      for (const [k,v] of map) if (v.until<=now()) map.delete(k);
    }
  }
  function finish(res, status, headers={}) {
    res.writeHead(status, headers);
    res.end();
  }
  return async function access(req,res,pathname) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','strict-origin');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    if (pathname==='/api/admin/buyer-test' && req.method==='GET' && req.headers.host===new URL(store).host) {
      const me=currentUser(req,res);
      if (!me?.isAdmin || !me.sess.adm) return finish(res,303,{Location:'/admin.html'});
      prune();
      const ticket=random(), nonce=random();
      tickets.set(digest(ticket),{ hash:me.sess.hash, until:now()+45000 });
      res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; form-action ${origin}; base-uri 'none'; frame-ancestors 'none'`);
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      res.end(`<!doctype html><meta charset="utf-8"><title>Вход в тестовый магазин</title>
        <form action="${origin}/__enter" method="post"><input type="hidden" name="ticket" value="${ticket}">
        <noscript><button>Открыть тестовый магазин</button></noscript></form>
        <script nonce="${nonce}">document.forms[0].submit()</script>`);
      return;
    }
    if (req.headers.host!==host) return finish(res,404);
    if (pathname==='/api/buyer-test/enter' && req.method==='POST') {
      if (req.headers.origin!==store) return finish(res,403);
      let key;
      try { key=digest(new URLSearchParams((await read(req,512)).toString()).get('ticket')||''); }
      catch { return finish(res,400); }
      const ticket=tickets.get(key);
      tickets.delete(key);
      if (!ticket || ticket.until<=now() || !valid(ticket.hash,req)) return finish(res,303,{Location:store+'/admin.html'});
      const token=random();
      sessions.set(digest(token),{hash:ticket.hash,until:now()+12*3600e3});
      return finish(res,303,{Location:'/', 'Set-Cookie':`${cookie}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200`});
    }
    const key=digest(cookies(req)[cookie]||'');
    if (pathname==='/api/buyer-test/exit' && req.method==='POST' && req.headers.origin===origin) {
      sessions.delete(key);
      return finish(res,204,{'Set-Cookie':`${cookie}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`});
    }
    if (pathname!=='/api/buyer-test/check') return finish(res,404);
    const session=sessions.get(key);
    const id=session && session.until>now() && valid(session.hash,req);
    if (!id) { sessions.delete(key); return finish(res,401); }
    return finish(res,204,{'X-Buyer-Owner':String(id)});
  };
}
