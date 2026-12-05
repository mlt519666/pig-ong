import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import '../dist/engine.js';
const E=OngEngine,base='http://127.0.0.1:8849',live='http://127.0.0.1:8850';
const dir=await mkdtemp(resolve('.ong-data/friend-modes-')),file=resolve(dir,'accounts.sqlite');
const shared={...process.env,ONG_ECS_LIVE_KEY:randomBytes(32).toString('hex')};
const children=[spawn(process.execPath,['server/local.mjs'],{env:{...shared,ONG_PORT:'8849',ONG_DB:file},stdio:'inherit'}),spawn(process.execPath,['server/ecs-live.mjs'],{env:{...shared,ONG_LIVE_PORT:'8850',ONG_LIVE_ORIGIN:base,ONG_LIVE_CONTROL:base,ONG_LIVE_DB:resolve(dir,'live.sqlite')},stdio:'inherit'})];
let db;
async function api(path,body,cookie,status=200,origin=base){const r=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Cookie:cookie||''},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(5000)});const data=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(data));return{data,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
async function score(mode,cookie){return (await api('leaderboard?mode='+mode,null,cookie)).data.players.find(p=>p.self)?.rings||0;}
try{
 for(const origin of [base,live])for(let i=0;i<60;i++){try{if((await fetch(origin===base?base:live+'/health')).ok)break}catch{}if(i===59)throw Error('Server did not start');await sleep(100);}
 const users=[];for(let i=0;i<2;i++)users.push(await api('register',{username:'ModePlayer'+i,password:'Fixture-password-2026',acceptUnbound:true},'',201));
 db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
 const shapes=users.map((_,i)=>({...E.DEFAULT_SHAPE,length:1.23,width:1.12,curl:1.7,color:i?'#55aacc':'#df7799',outfit:'star',crown:'crystal'}));
 for(let i=0;i<2;i++)await api('shape',{shape:shapes[i]},users[i].cookie);
 let total=0,lastRoom;
 for(const mode of Object.keys(E.MODES)){
  const id=(await api('rooms',{mode},users[0].cookie,201)).data.id;lastRoom=id;
  await api('rooms/'+id+'/join',{},users[1].cookie);
  for(let round=0;round<2;round++){
   await api('rooms/'+id+'/start',{},users[0].cookie);
   const row=db.prepare('SELECT state FROM rooms WHERE id=?').get(id),state=JSON.parse(row.state),g=state.game;
   g.matchKind='friends';g.self=users[0].data.me.id;
   const own=g.fighters.find(p=>p.id===g.self),allies=g.fighters.filter(p=>p.team===own.team&&p.id!==own.id);
   const labels=allies.map(p=>E.teamLabel(g,p));
   if(E.MODES[mode].teams&&mode!=='duel'){
    assert.equal(E.teamLabel(g,own),'你');assert.ok(labels.every((label,i)=>label===['①','②','③'][i]+' 队友'));
    assert.ok(g.fighters.filter(p=>p.team!==own.team).every(p=>E.teamLabel(g,p)===''));
    if(allies.length){allies[0].out=true;assert.deepEqual(allies.map(p=>E.teamLabel(g,p)),labels);allies[0].out=false;}
   }else assert.equal(E.teamLabel(g,own),'');
   // Seed a terminal authoritative fixture to isolate settlement and rematch
   // from random bot play; no test fixtures are written to production.
   own.ko=round+2;for(const p of g.fighters)if(p.team!==own.team)p.out=true;
   E.updateMatch(g,{},E.STEP);assert.ok(g.result);delete g.matchKind;delete g.self;
   db.prepare('UPDATE rooms SET state=? WHERE id=?').run(JSON.stringify(state),id);
   const launch=(await api('rooms/'+id,null,users[0].cookie)).data.launch;
   let packet=(await api('rooms/'+id+'/input',{launch,asyncResult:true},users[0].cookie,200,live)).data;
   assert.ok(packet.game.result);
   for(let i=0;i<2;i++){const pig=packet.game.fighters.find(p=>p.id===users[i].data.me.id);assert.deepEqual(pig.shape,shapes[i]);assert.equal(pig.coat,shapes[i].color);}
   for(let i=0;packet.settlementPending&&i<80;i++){await sleep(25);packet=(await api('rooms/'+id+'/input',{asyncResult:true},users[0].cookie,200,live)).data;}
   assert.equal(packet.settlementPending,false);assert.equal(db.prepare('SELECT status FROM rooms WHERE id=?').get(id).status,'done');
   const saved=db.prepare('SELECT rings FROM payouts WHERE room_id=? AND account_id=?').get(id,own.id);assert.equal(saved.rings,round+2);
   await api('rooms/'+id+'/input',{asyncResult:true},users[0].cookie,200,live);
   assert.equal(db.prepare('SELECT count(*) AS n FROM payouts WHERE room_id=? AND account_id=?').get(id,own.id).n,1);
   total+=round+2;assert.equal(await score(mode,users[0].cookie),round?5:2);assert.equal(await score('all',users[0].cookie),total);
   if(!round){assert.equal((await api('rooms/'+id+'/rematch',{},users[0].cookie)).data.id,id);assert.equal((await api('rooms/'+id+'/rematch',{},users[0].cookie)).data.id,id);assert.equal(await score(mode,users[0].cookie),2);}
  }
  await api('logout',{},users[0].cookie);users[0].cookie=(await api('login',{username:'ModePlayer0',password:'Fixture-password-2026'})).cookie;
  assert.equal(await score(mode,users[0].cookie),5);assert.equal(await score('all',users[0].cookie),total);
  console.log('PASS',mode,': stable labels after KO, saved appearance, two settled rounds, same-ID rematch, no duplicate score, total/mode scores retained after login');
 }
 // Confirm cup remains included and practice remains excluded by the same query.
 const insert=(id,kind,rings)=>{db.prepare("INSERT INTO rooms(id,host,mode,status,created_at,state,kind) SELECT ?,host,'duel','done',created_at,state,? FROM rooms WHERE id=?").run(id,kind,lastRoom);db.prepare('INSERT INTO payouts(room_id,account_id,feed,rings) VALUES (?,?,0,?)').run(id,users[0].data.me.id,rings);};
 insert('c'.repeat(24),'cup',7);insert('d'.repeat(24),'practice',99);
 assert.equal(await score('duel',users[0].cookie),12);assert.equal(await score('all',users[0].cookie),37);
 console.log('PASS cup + friends aggregation, historical/rematch archival scores preserved, practice excluded');
}finally{db?.close();children.forEach(child=>child.kill());}
