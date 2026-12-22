// Кривой запрос получает отказ, а сайт продолжает работать. Настоящий сервер на пустой временной базе.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT=path.join(import.meta.dirname,'..');
const probe=net.createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const port=probe.address().port;
await new Promise(done=>probe.close(done));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vaigame-bad-'));
const server=spawn(process.execPath,['--disable-warning=ExperimentalWarning','server.js'],{cwd:ROOT,stdio:'ignore',env:{
  PATH:process.env.PATH,HOME:dir,HOST:'127.0.0.1',PORT:String(port),DB_PATH:path.join(dir,'shop.db'),PAYMENT_MODE:'test',INDEXNOW:'off'}});
const alive=()=>fetch(`http://127.0.0.1:${port}/api/health`).then(r=>r.ok,()=>false);
for (let i=0;;i++) {
  if (await alive()) break;
  assert.ok(i<100 && server.exitCode===null,'сервер не запустился');
  await new Promise(done=>setTimeout(done,100));
}
test.after(async()=>{ if (server.exitCode===null) { server.kill();await once(server,'exit'); } fs.rmSync(dir,{recursive:true,force:true}); });

// fetch сам исправляет адрес, поэтому пишем в сокет.
const raw=line=>new Promise((done,fail)=>{
  const s=net.connect(port,'127.0.0.1',()=>s.write(`${line} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
  let out='';
  s.setEncoding('utf8').on('data',d=>{ out+=d; }).on('error',fail).on('close',()=>done(Number(out.split(' ')[1]) || 0));
});

test('Кривой адрес — отказ, а не остановка сайта',async()=>{
  for (const [line,status] of [['GET //',400],['GET //[',400],['GET //?a=1',400],['HEAD //:99999/',400],['GET /%',400],['GET /%E0%A4%A',400],
    ['GET /api/orders/%E0%A4%A',404],['GET /..%2f..%2fserver.js',403],['GET /assets',404],['PUT /',405]]) {
    assert.equal(await raw(line),status,line);
    assert.equal(server.exitCode,null,line);
    assert.ok(await alive(),line);
  }
});
