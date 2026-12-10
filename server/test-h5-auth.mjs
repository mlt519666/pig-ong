import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
const dir=await mkdtemp(resolve('.ong-data/h5-auth-')),origin='https://h5-fixture.invalid';
const env={...process.env,ONG_ECS_LIVE_KEY:randomBytes(32).toString('hex')};
const children=[spawn(process.execPath,['server/local.mjs'],{env:{...env,ONG_PORT:'8851',ONG_DB:resolve(dir,'accounts.sqlite'),ONG_PUBLIC_ORIGIN:origin,ONG_PASSWORD_PEPPER:randomBytes(32).toString('hex')},stdio:'inherit'}),spawn(process.execPath,['server/ecs-live.mjs'],{env:{...env,ONG_LIVE_PORT:'8852',ONG_LIVE_ORIGIN:origin,ONG_LIVE_CONTROL:'http://127.0.0.1:8851',ONG_LIVE_DB:resolve(dir,'live.sqlite')},stdio:'inherit'})];
let ws;
try{
 for(const port of [8851,8852])for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:'+port+(port===8852?'/health':'/'))).ok)break}catch{}if(i===59)throw Error('server startup');await sleep(100);}
 const api=async(path,body,token,port=8851,status=200)=>{const r=await fetch('http://127.0.0.1:'+port+'/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body&&JSON.stringify(body)});const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return {data,cookie:r.headers.get('set-cookie')};};
 const users=[];for(let i=0;i<2;i++){const result=await api('register',{username:'H5Player'+i,password:'Fixture-password',acceptUnbound:true,client:'h5'},null,8851,201);assert.equal(result.cookie,null);assert.match(result.data.token,/^[a-f0-9]{64}$/);users.push(result.data);}
 const me=await api('me',null,users[0].token);assert.equal(me.data.me.id,users[0].me.id);
 const id=(await api('rooms',{mode:'duel'},users[0].token,8851,201)).data.id;await api('rooms/'+id+'/join',{},users[1].token);const start=(await api('rooms/'+id+'/start',{},users[0].token)).data;
 const first=(await api('rooms/'+id+'/input',{launch:start.launch,asyncResult:true},users[0].token,8852)).data;
 assert.match(first.streamGrant,/^[a-f0-9]{64}$/);
 const stream='ws://127.0.0.1:8852/api/rooms/'+id+'/stream?format=motion&ticket='+first.ticket;
 const bad=new WebSocket(stream+'&grant='+'0'.repeat(64));await once(bad,'error');bad.close();
 ws=new WebSocket(stream+'&grant='+first.streamGrant);await once(ws,'open');const [message]=await once(ws,'message');assert.ok(JSON.parse(message.data).game.fighters.some(p=>p.id===users[0].me.id));ws.close();
 await api('logout',{},users[0].token);assert.equal((await api('me',null,users[0].token)).data.me,null);
 const logged=(await api('login',{username:'H5Player0',password:'Fixture-password',client:'h5'})).data;assert.match(logged.token,/^[a-f0-9]{64}$/);assert.equal(logged.me.id,users[0].me.id);
 console.log('PASS H5 bearer registration/login/me/logout, no cookies, authenticated room input, cookie-free signed stream, forged grant rejected');
}finally{ws?.close();children.forEach(p=>p.kill());}
