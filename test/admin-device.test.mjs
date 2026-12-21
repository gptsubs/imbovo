import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { adminDevices } from '../admin-device.mjs';

const day=86400000;
function setup(t,days=40) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let now=Date.now();
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,is_admin INTEGER,is_banned INTEGER,totp_on_at TEXT);
    INSERT INTO users VALUES (1,1,0,'today');
    CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,expires_at INTEGER,user_id INTEGER);
    INSERT INTO sessions VALUES('test',${now+days*day},1);`);
  const cookies={};
  const devices=adminDevices({db,secure:true,now:()=>now,setCookie:(_,name,value,age,path,mode)=>{
    assert.equal(name,'__Host-vg-admin-device');
    if(age) {
      assert.equal(path,'/');assert.equal(mode,'Strict');
      assert.ok(age<=30*86400);cookies[name]=value;
    } else delete cookies[name];
  }});
  const ip='192.0.2.1',ua='Browser 1';
  const s={token_hash:'test',adm_net:ip,adm_ua:createHash('sha256').update(ua).digest('hex'),is_admin:1,totp_on_at:'today'};
  const check=(addr=ip,browser=ua,proof=cookies)=>devices.check(s,proof,addr,browser);
  return {devices,db,s,cookies,check,advance:n=>now+=n*day};
}

test('Восстановление требует отдельную cookie, точный IP, тот же браузер, сеанс и 2FA',t=>{
  const {devices,db,s,cookies,check,advance}=setup(t);
  const never={allowed:false,remembered:false};
  assert.deepEqual(check(),{allowed:true,remembered:false});
  assert.deepEqual(check('192.0.2.2'),never);
  devices.remember('test',{},true);
  assert.deepEqual(check(),{allowed:true,remembered:true});
  assert.notEqual(db.prepare('SELECT proof_hash FROM admin_devices').get().proof_hash,cookies['__Host-vg-admin-device']);
  assert.deepEqual(check('192.0.2.2'),never);
  assert.deepEqual(check(undefined,'Browser 2'),never);
  assert.deepEqual(check(undefined,undefined,{}),never);
  assert.deepEqual(check(undefined,undefined,{'__Host-vg-admin-device':'wrong'}),never);
  s.is_admin=0;assert.deepEqual(check(),never);s.is_admin=1;
  s.totp_on_at=null;assert.deepEqual(check(),never);s.totp_on_at='today';
  advance(29);assert.equal(check().remembered,true);
  advance(1);assert.deepEqual(check(),never);
});

test('Всегда учитывается срок сеанса. Отмена, смена выбора и удаление сеанса отзывают доверие',t=>{
  const {devices,db,check,cookies,advance}=setup(t,5);
  devices.remember('test',{},true);
  const first={...cookies};
  devices.remember('test',{},true);
  assert.equal(check(undefined,undefined,first).remembered,false);
  devices.forget('test',{});
  assert.deepEqual(cookies,{});
  assert.equal(check(undefined,undefined,first).remembered,false);
  devices.remember('test',{},true);devices.remember('test',{},false);
  assert.equal(check().remembered,false);
  devices.remember('test',{},true);advance(5);
  assert.equal(check().remembered,false);
  db.exec('DELETE FROM sessions');
  assert.equal(db.prepare('SELECT count(*) n FROM admin_devices').get().n,0);
});
