import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { IT, TIERS, RULES, END, DAY, MSK } from '../winter-rules.mjs';

const start = Date.parse('2026-12-17T00:00:00+03:00');
const dayOf = ms => new Date(ms+MSK).toISOString().slice(0,10);
const stamp = () => randomBytes(4).toString('hex').toUpperCase();
const profiles = { fresh:'Новый покупатель', history:'С покупками', telegram:'С Telegram', member:'Участник акции' };
const assets = new Map(['js','css'].map(ext=>['/lab.'+ext,readFileSync(new URL('./panel.'+ext,import.meta.url))]));

export function createShop({db,inTx,httpError,snapshot,publicUser,onOrderPaid,createSession,setCookie,SID,moveStatus,changeOrderStatus,balanceMove,refTouch,publicOrder,actKindOf,loginFailed}) {
  if (!process.send || !process.env.BUYER_LAB_SOCKET) throw Error('Только для изолированного магазина');
  db.exec(`CREATE TABLE IF NOT EXISTS lab_settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS lab_people(profile TEXT PRIMARY KEY, uid INTEGER UNIQUE REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS lab_jobs(id TEXT PRIMARY KEY, due INTEGER, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS lab_rewards(uid INTEGER PRIMARY KEY, points INTEGER NOT NULL, keys INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lab_help(id INTEGER PRIMARY KEY, uid INTEGER NOT NULL, msg TEXT NOT NULL);
  `);
  const get=(k,d='')=>db.prepare('SELECT v FROM lab_settings WHERE k=?').get(k)?.v ?? d;
  const set=(k,v)=>db.prepare('INSERT OR REPLACE INTO lab_settings VALUES(?,?)').run(k,String(v));
  if (!get('scope')) set('scope',randomUUID());
  function catalogSync(applied) {
    const file=process.env.BUYER_LAB_CATALOG;
    applied(snapshot);
    let mtime=statSync(file).mtimeMs;
    setInterval(()=>{
      try {
        const time=statSync(file).mtimeMs;
        if (time===mtime) return;
        const next=JSON.parse(readFileSync(file,'utf8'));
        if (!next.catalog?.games?.length || !Array.isArray(next.fees)) return;
        const catalog=Object.assign(snapshot.catalog,next.catalog);
        Object.assign(snapshot,next,{catalog});
        applied(snapshot);
        mtime=time;
      } catch { console.warn('Не удалось обновить тестовый каталог'); }
    },60000).unref();
  }
  const fail=msg=>{throw httpError(400,msg);};
  const integer=(n,max=1000000)=>{
    if (!Number.isSafeInteger(n) || n<0 || n>max) fail('Проверьте число. Допустимо от 0 до '+max+'.');
    return n;
  };
  const clock=()=>{
    const date=get('date');
    if (date) return Date.parse(date+'T12:00:00+03:00');
    return Date.now()>=start && Date.now()<END ? Date.now() : start+12*3600e3;
  };
  const adjustment=uid=>db.prepare('SELECT points,keys FROM lab_rewards WHERE uid=?').get(uid) || {points:0,keys:0};
  // После сброса акции старые заказы остаются в профиле. Номер их приза
  // нельзя повторно выдать новой заявке, даже если таблица наград опустела.
  const nextAwardId=()=>db.prepare(`SELECT max(
    coalesce((SELECT max(id) FROM ny_awards),0),
    coalesce((SELECT max(ny_award) FROM orders WHERE ny_award IS NOT NULL),0)
  )+1 AS id`).get().id;
  const testRoll=(ranges,uid)=>{
    const level=get('level-'+uid);
    if (!level) return;
    const hit=ranges.find(r=>TIERS[r.tier]?.id===level && r.to>=r.from);
    if (!hit) fail('Этот уровень закончился. Смените его в панели тестирования.');
    set('level-'+uid,'');
    return hit.from;
  };
  let winter,tick,login;
  const getOrder=id=>db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  const plan=()=>({decline:get('decline')==='1',delivery:get('delivery','auto'),delay:Number(get('delay','4'))});
  // Учебный бот. Переписка живёт в памяти и видна во вкладке «Бот», в настоящий Telegram ничего не уходит.
  let chat={tg:'',log:[]},messages=0;
  const telegrams=()=>db.prepare(`SELECT i.subject AS id,u.name FROM identities i JOIN users u ON u.id=i.user_id
    WHERE i.provider='telegram' ORDER BY i.rowid DESC LIMIT 10`).all();
  async function botSends(method,p) {
    const m={id:p.message_id || ++messages,text:p.text,mark:p.entities?.[0],rows:p.reply_markup?.inline_keyboard || []};
    if (method==='editMessageText') chat.log=chat.log.map(x=>x.id===m.id ? m : x);
    if (method==='sendMessage') chat.log.push(m);
  }
  async function talk(b) {
    const start=typeof b.start==='string';
    if (start) {
      if (!/^in_[\w-]{24}$/.test(b.start) || (b.as && !telegrams().some(x=>x.id===b.as))) fail('Откройте бота с сайта.');
      chat={tg:b.as || 'sim-new-'+randomUUID(),log:[]};
      set('tg',chat.tg);
    } else if (!chat.log.find(m=>m.id===b.id)?.rows?.flat().some(x=>x.callback_data===b.press)) fail('Этой кнопки в чате уже нет.');
    const from={id:chat.tg,first_name:'Покупатель из Telegram',username:'test_buyer'},place={id:chat.tg,type:'private'};
    if (start) {
      const id=++messages;
      chat.log.push({id,me:true,text:'/start'});
      await login.handle({message:{message_id:id,from,chat:place,text:'/start '+b.start}});
    } else {
      await login.handle({callback_query:{id:'lab',from,data:b.press,message:{message_id:b.id,chat:place}}});
      // «Это был не я» завершает все сеансы. Стенд не должен тут же открыть этот профиль снова.
      if (!db.prepare('SELECT 1 FROM sessions WHERE user_id=?').get(Number(get('last','0')))) set('last',0);
    }
    return {ok:true};
  }
  const telegram=(uid,link)=>{
    if (link) {
      db.prepare(`INSERT OR IGNORE INTO identities(provider,subject,user_id) SELECT 'telegram',?,?
        WHERE NOT EXISTS (SELECT 1 FROM identities WHERE provider='telegram' AND user_id=?)`).run('sim-tg-'+uid,uid,uid);
    }
    else {
      if (winter.locked(uid)) fail('Сначала сбросьте участие этого покупателя в акции.');
      db.prepare("DELETE FROM identities WHERE provider='telegram' AND user_id=?").run(uid);
    }
  };
  function sample(uid,amount,ref=null) {
    const id='VG-'+stamp(), game=snapshot.catalog.games.find(g=>g.id==='pubg') || snapshot.catalog.games.find(g=>g.id!=='steam' && g.packages.length);
    const item=game.packages.find(p=>!p.soldOut) || game.packages[0];
    db.prepare(`INSERT INTO orders(id,user_id,game_id,package_id,title,account,amount,status,payment_id,pay_method,ny_paid_at,ref_user)
      VALUES(?,?,?,?,?,?,?,'done',?,'SBP',?,?)`).run(id,uid,game.id,item?.id||null,game.name+': Тестовая покупка','Lab-'+uid,amount,'sim-'+id,clock(),ref);
    if (ref) refTouch(id);
    return id;
  }
  function newPerson(name) {
    return Number(db.prepare("INSERT INTO users(name,email,consent_at,email_verified) VALUES(?,?,datetime('now'),1)").run(name,'buyer-'+stamp().toLowerCase()+'@test.invalid').lastInsertRowid);
  }
  function join(uid) {
    telegram(uid,true);
    if (!winter.state({id:uid}).tg) winter.perform({id:uid},{action:'join',accept:RULES,token:randomUUID()});
  }
  function profile(key) {
    if (!Object.hasOwn(profiles,key)) fail('Выберите тестового покупателя.');
    const saved=db.prepare('SELECT uid FROM lab_people WHERE profile=?').get(key);
    if (saved) return saved.uid;
    const uid=inTx(()=>{
      const id=newPerson(profiles[key]);
      db.prepare('INSERT INTO lab_people VALUES(?,?)').run(key,id);
      balanceMove(id,10000,'topup','LAB-'+stamp());
      if (key==='telegram' || key==='member') telegram(id,true);
      if (key==='history' || key==='member') {
        sample(id,129);
        const oid=sample(id,587);
        db.prepare("INSERT INTO reviews(user_id,order_id,game_id,rating,text) SELECT user_id,id,game_id,5,'Покупка прошла успешно' FROM orders WHERE id=?").run(oid);
      }
      return id;
    });
    if (key==='member') join(uid);
    return uid;
  }
  function select(req,res,key) {
    if (key==='guest') {
      setCookie(res,SID,'',0);
      set('last',0);
      return;
    }
    const uid=profile(key);
    for (const {provider} of db.prepare('SELECT provider FROM identities WHERE user_id=?').all(uid)) set('login-'+provider,uid);
    createSession(req,res,uid,'test');
    set('last',uid);
  }
  const job=id=>db.prepare('SELECT * FROM lab_jobs WHERE id=?').get(id);
  function finish(id) {
    const o=getOrder(id);
    if (!o || !['processing','paid'].includes(o.status)) return;
    const game=snapshot.catalog.games.find(g=>g.id===o.game_id);
    // Предупреждение о записи экрана может быть выключено и у ключа Minecraft.
    const giveCode = game?.recordWarning || (o.ny_award && JSON.parse(o.account_data || '{}')?.delivery==='code');
    if (giveCode && !actKindOf(o.game_id,o.package_id)) {
      db.prepare("UPDATE orders SET code=?,code_set_at=datetime('now') WHERE id=? AND code IS NULL").run('TEST-'+stamp()+'-'+stamp(),id);
    }
    moveStatus(id,['paid','processing'],'done');
    db.prepare('DELETE FROM lab_jobs WHERE id=?').run(id);
  }
  function dispatch(id) {
    const o=getOrder(id);
    if (!o || !['processing','paid'].includes(o.status)) return;
    const {delivery,delay}=plan();
    moveStatus(id,['paid'],'processing');
    const kind=actKindOf(o.game_id,o.package_id), needsLogin=!!kind;
    db.prepare('INSERT OR REPLACE INTO lab_jobs VALUES(?,?,?)').run(id,delivery==='auto' && !needsLogin ? Date.now()+delay*1000 : null,
      delivery==='error' && kind!=='login' ? 'error' : needsLogin ? 'confirm' : delivery);
    if (delivery==='auto' && !delay && !needsLogin) finish(id);
  }
  function activation(o,kind) {
    const state=job(o.id)?.state;
    const game=kind==='login' && snapshot.catalog.games.find(g=>g.id===o.game_id);
    if (kind==='login') return {kind,service:game?.login,warn:'Это тест: настоящие почту и пароль не вводите.',tip:game?.loginTip,
      state:o.status==='done' ? 'done' : ['confirm','error'].includes(state) ? 'wait' : 'queued',error:state==='error' ? loginFailed : undefined,tries:0,maxTries:5};
    return {kind,state:o.status==='done' ? 'done' : state==='error' ? 'failed' : state==='confirm' ? 'confirm' : 'prep',
      account:{name:'Vaigame_Test',displayName:'Тестовый игрок'},epicName:'Vaigame_Test',busy:false};
  }
  function clearEvent(uid) {
    inTx(()=>{
      db.prepare('DELETE FROM ny_matches WHERE user_id=? OR earlier=?').run(uid,uid);
      db.prepare('DELETE FROM lab_jobs WHERE id IN (SELECT id FROM orders WHERE user_id=? AND ny_award IS NOT NULL)').run(uid);
      db.prepare('DELETE FROM ny_recipients WHERE award_id IN (SELECT id FROM ny_awards WHERE user_id=?)').run(uid);
      db.prepare('DELETE FROM ny_uses WHERE credit_id IN (SELECT id FROM ny_credits WHERE user_id=?)').run(uid);
      db.prepare('DELETE FROM ny_dispatch WHERE order_id IN (SELECT id FROM orders WHERE user_id=? AND ny_award IS NOT NULL)').run(uid);
      db.prepare("UPDATE orders SET status='canceled' WHERE user_id=? AND ny_award IS NOT NULL AND status IN ('paid','processing')").run(uid);
      for (const table of ['ny_awards','ny_gifts','ny_pairs','ny_days','ny_tasks','ny_actions','ny_visits','ny_credits','ny_incidents','ny_members'])
        db.prepare('DELETE FROM '+table+' WHERE user_id=?').run(uid);
      db.prepare('UPDATE orders SET ny_paid_at=NULL WHERE user_id=?').run(uid);
      db.prepare('DELETE FROM lab_rewards WHERE uid=?').run(uid);
      set('level-'+uid,'');
    });
  }
  function status(user) {
    const uid=user?.id;
    const state=winter.state(user);
    return {
      profiles,profile:uid ? db.prepare('SELECT profile FROM lab_people WHERE uid=?').get(uid)?.profile || 'custom' : 'guest',
      name:user?.name || 'Гость',balance:user?.balance || 0,linked:state.linked,joined:state.tg,active:state.active,
      paid:state.paid || 0,keys:state.keys ?? state.preview?.keys ?? 0,points:state.pts ?? state.preview?.points ?? 0,
      date:dayOf(clock()),dateFixed:!!get('date'),from:dayOf(start),to:dayOf(END-DAY),tiers:TIERS.map(t=>[t.id,t.name]),level:get('level-'+uid),
      ...plan(),snapshot:snapshot.at,bot:{people:telegrams(),last:get('tg'),log:chat.log},
      orders:uid ? db.prepare(`SELECT o.id,o.title,o.amount,o.status,j.state,o.ny_award as gift FROM orders o
        LEFT JOIN lab_jobs j ON j.id=o.id WHERE user_id=? ORDER BY o.rowid DESC LIMIT 25`).all(uid) : [],
      review:uid ? db.prepare("SELECT id,item,price,updated FROM ny_awards WHERE user_id=? AND state IN ('review','hold')").all(uid)
        .map(a=>({...a,title:IT[a.item]?.t || 'Бонусы'})) : [],
      help:db.prepare('SELECT msg FROM lab_help WHERE uid=? ORDER BY id DESC LIMIT 15').all(uid||0).reverse()
    };
  }
  function command({req,res,user,body:b}) {
    const uid=user?.id;
    if (b.action==='profile') select(req,res,b.key);
    else if (b.action==='bot') return talk(b);
    else if (b.action==='settings') {
      if (!['auto','manual','error'].includes(b.delivery) || typeof b.decline!=='boolean') fail('Проверьте настройки.');
      integer(b.delay,86400);
      set('decline',+b.decline);set('delay',b.delay);set('delivery',b.delivery);
    } else if (b.action==='date') {
      if (b.date!=='' && (!/^\d{4}-\d\d-\d\d$/.test(b.date) || b.date<dayOf(start) || b.date>dayOf(END-DAY) || dayOf(Date.parse(b.date+'T12:00:00+03:00'))!==b.date)) fail('Дата вне календаря.');
      set('date',b.date);
    } else if (b.action==='help' && typeof b.message==='string' && b.message.trim()) {
      db.prepare('INSERT INTO lab_help(uid,msg) VALUES(?,?)').run(uid||0,b.message.trim().slice(0,1000));
    } else if (!uid) fail('Сначала выберите покупателя.');
    else if (b.action==='balance') {
      const diff=integer(b.value)-user.balance;
      if (diff) inTx(()=>balanceMove(uid,diff,diff>0?'topup':'order','LAB-'+stamp(),'Тестовый баланс'));
    } else if (b.action==='telegram' || b.action==='join') {
      if (b.action==='join') join(uid);
      else telegram(uid,!winter.state(user).linked);
    } else if (b.action==='event') {
      const st=winter.state(user);
      if (!st.tg) fail('Сначала вступите в акцию.');
      if (b.level!=='' && !TIERS.some(t=>t.id===b.level)) fail('Выберите уровень подарка.');
      const d=adjustment(uid);
      db.prepare('INSERT OR REPLACE INTO lab_rewards VALUES(?,?,?)').run(uid,integer(b.points)-st.pts+d.points,integer(b.keys)-st.keys+d.keys);
      set('level-'+uid,b.level);
    } else if (b.action==='forgetEvent' && b.confirm===true) clearEvent(uid);
    else if (b.action==='approve') {
      const award=db.prepare("SELECT * FROM ny_awards WHERE id=? AND user_id=? AND state IN ('review','hold')").get(integer(b.id),uid);
      if (!award) fail('Заявка не найдена.');
      // Нулевой ID обозначает виртуального проверяющего, учётная запись не создаётся.
      winter.manage({id:0,isAdmin:true},{action:'approve',id:award.id,updated:award.updated,note:'Тестовая выдача'});
      tick();
    } else if (b.action==='sample' || b.action==='friend') {
      if (integer(b.amount,100000)<1) fail('Укажите сумму покупки.');
      if (b.action==='sample') sample(uid,b.amount);
      else {
        const friend=newPerson('Приглашённый игрок');
        db.prepare("UPDATE users SET ref_by=?, ref_at=datetime('now'),ref_via='link',created_at=? WHERE id=?").run(uid,new Date(clock()).toISOString().slice(0,19).replace('T',' '),friend);
        join(friend); sample(friend,b.amount,uid);
      }
    } else if (b.action==='order') {
      const o=getOrder(String(b.id));
      if (!o || o.user_id!==uid) fail('Заказ не найден.');
      if (b.step==='done' && ['processing','paid'].includes(o.status)) finish(o.id);
      else if (b.step==='refund' && ['paid','processing','done'].includes(o.status) && !o.ny_award) {
        changeOrderStatus(o,'refunded',true);
        db.prepare('DELETE FROM lab_jobs WHERE id=?').run(o.id);
      } else if (b.step==='pay' && o.status==='pending' && !o.cart_id && o.pay_method!=='BALANCE') {
        if (plan().decline) fail('Тестовый платёж отклонён. Измените сценарий оплаты.');
        onOrderPaid(o.id,'test-'+o.id);
      } else fail('Действие недоступно для этого заказа.');
    } else fail('Неизвестное тестовое действие.');
    return {ok:true};
  }
  function install(routes,engine,runWinter,tgLogin) {
    winter=engine; tick=runWinter; login=tgLogin;
    const wrapper=(key,fn)=>{const original=routes[key]; if (!original) throw Error(key); routes[key]=ctx=>fn(ctx,original);};
    routes['GET /api/lab']=({user})=>status(user);
    routes['POST /api/lab']=command;
    // Только тестовые способы входа. Привязка не создаёт ещё одного покупателя.
    routes['GET /api/auth/providers']=()=>({telegram:true,google:true,discord:true,steam:true});
    routes['GET /api/auth/:provider/start']=({req,res,user,params,url})=>{
      const provider=params.provider;
      if (!['google','discord','steam'].includes(provider)) fail('Провайдер недоступен.');
      const linking=url.searchParams.get('link')==='1';
      if (linking && !user) fail('Войдите в тестовый аккаунт.');
      const saved=db.prepare('SELECT user_id FROM identities WHERE provider=? AND user_id=?').get(provider,Number(get('login-'+provider)));
      const uid=linking ? user.id : saved?.user_id || profile('fresh');
      db.prepare('INSERT OR IGNORE INTO identities(provider,subject,user_id) VALUES(?,?,?)').run(provider,'sim-'+provider+'-'+uid,uid);
      set('login-'+provider,uid);
      if (!linking) {
        createSession(req,res,uid,provider);set('last',uid);
      }
      return {redirect:'/\x23/auth-ok'};
    };
    wrapper('GET /api/me',async(ctx,original)=>{
      if (!ctx.user) {
        const last=get('last','initial');
        const uid=last==='initial' ? profile('fresh') : Number(last);
        if (uid && db.prepare('SELECT 1 FROM users WHERE id=? AND is_admin=0').get(uid)) {
          createSession(ctx.req,ctx.res,uid,'test');
          set('last',uid);
          return {user:publicUser(db.prepare('SELECT id,name,email,balance,avatar FROM users WHERE id=?').get(uid))};
        }
      }
      return original(ctx);
    });
    for (const key of ['POST /api/auth/enter','POST /api/auth/login','POST /api/auth/register','POST /api/auth/logout']) wrapper(key,async(ctx,original)=>{
      const result=await original(ctx);set('last',result.user?.id||0);return result;
    });
    wrapper('POST /api/auth/telegram/bot/check',async(ctx,original)=>{
      const result=await original(ctx);if (result.user) set('last',result.user.id);return result;
    });
    for (const key of ['POST /api/cart/checkout','POST /api/orders/:id/pay','POST /api/balance/topup','POST /api/orders']) wrapper(key,async(ctx,original)=>{
      if (plan().decline && (key!=='POST /api/orders' || ctx.body.payMethod==='BALANCE')) fail('Тестовый банк отклонил оплату. Списание не выполнено.');
      return original(ctx);
    });
    function activate({user,params,body},submit) {
      const o=getOrder(params.id);
      if (!user || !o || o.user_id!==user.id || !actKindOf(o.game_id,o.package_id)) fail('Заказ не найден.');
      if (submit && actKindOf(o.game_id,o.package_id)==='login') {
        if (body.action!=='start' || !['confirm','error'].includes(job(o.id)?.state)) fail('Данные уже получили.');
        // Введённое не читаем и не храним: дальше заказ выдаётся по сценарию стенда.
        const {delivery,delay}=plan();
        db.prepare('INSERT OR REPLACE INTO lab_jobs VALUES(?,?,?)').run(o.id,delivery==='auto' ? Date.now()+delay*1000 : null,delivery);
      } else if (submit) {
        if (body.action!=='confirm' || job(o.id)?.state!=='confirm') fail('В тестовом режиме подтвердите учебный аккаунт без входа во внешнюю службу.');
        finish(o.id);
      }
      return {order:publicOrder(getOrder(o.id))};
    }
    routes['GET /api/orders/:id/act']=ctx=>activate(ctx,false);
    routes['POST /api/orders/:id/act']=ctx=>activate(ctx,true);
    // Восстановление отложенной выдачи при повторном входе или перезапуске.
    for(const row of db.prepare("SELECT id FROM orders WHERE status='paid' AND cart_id IS NULL AND id NOT IN (SELECT id FROM lab_jobs)").all()) dispatch(row.id);
    const deliver=()=>{ for(const {id} of db.prepare('SELECT id FROM lab_jobs WHERE due<=?').all(Date.now())) finish(id); };
    deliver();tick();
    setInterval(deliver,500).unref();
    setInterval(tick,60000).unref();
  }
  function html(source) {
    if (!source.includes('src="app.js')) return source;
    return source.replace('<title>','<title>Тест · ')
      .replace('</head>',`<meta name="robots" content="noindex,nofollow"><meta name="lab-scope" content="${get('scope')}">
        <style>body{padding-top:var(--lab-height,46px)}.side,.top,#tgModal{top:var(--lab-height,46px)}.toast{top:calc(var(--lab-height,46px) + 12px)}#tgModal .dialog{max-height:calc(100dvh - var(--lab-height,46px) - 32px)}
        #tgQr{position:relative}#tgQr svg{opacity:.12}#tgQr::after{content:"В тесте код не работает. Нажмите «Открыть бота»";position:absolute;inset:0;display:grid;place-items:center;padding:10px;text-align:center;color:#111;font-size:13px;font-weight:600;line-height:1.35}</style></head>`)
      .replace('<script src="app.js','<script src="/lab.js"></script><script src="app.js');
  }
  function intercept(req,res,url,realPath) {
    if (Object.hasOwn(snapshot.icons,realPath)) {
      const type=realPath.endsWith('.jpg')?'jpeg':realPath.split('.').pop();
      res.writeHead(200,{'Content-Type':'image/'+type});
      res.end(Buffer.from(snapshot.icons[realPath],'base64'));return true;
    }
    if (assets.has(realPath)) {
      res.writeHead(200,{'Content-Type':realPath.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8'});
      res.end(assets.get(realPath));return true;
    }
    if (/^\/(?:admin|api\/(?:admin|payments|telegram|buyer-test)|robots\.txt|sitemap\.xml)/i.test(realPath)) {
      if (realPath==='/robots.txt') res.end('User-agent: *\nDisallow: /\n');
      else {res.writeHead(404);res.end();}
      return true;
    }
    return false;
  }
  return {clock,adjustment,testRoll,nextAwardId,install,activation,dispatch,intercept,html,catalogSync,telegram:botSends};
}
