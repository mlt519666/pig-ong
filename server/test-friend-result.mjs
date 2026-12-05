import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {LiveRoom,ecsLiveSignature} from './api.mjs';
import '../dist/engine.js';
const E=OngEngine;
const key=randomBytes(32).toString('hex'),token=randomBytes(32).toString('hex');
const id='ec5b1204'+randomBytes(8).toString('hex');
const account='a'.repeat(24),peer='b'.repeat(24);
const profiles=[account,peer].map((id,i)=>({id,name:'Player'+i,profile:{name:'Player'+i,shape:{...E.DEFAULT_SHAPE,color:i?'#58aacc':'#d95c8d',length:1.22},stamina:1,mass:1,balance:100}}));
for(const mode of ['2v2','4v4','2v2v2','3v3v3']){
 const g=E.createMatch(profiles,mode,E.nextArena(),()=>.4,true);g.matchKind='friends';g.self=account;
 const before=JSON.stringify(g.fighters.map(p=>p.shape));
 const self=g.fighters.find(p=>p.id===account);const ally=g.fighters.find(p=>p.id!==account&&p.team===self.team);
 assert.ok(E.teamLabel(g,ally).includes('队友'));assert.equal(E.teamLabel(g,self),'你');const teammates=g.fighters.filter(p=>p.team===self.team&&p.id!==self.id);assert.equal(new Set(teammates.map(p=>E.teamLabel(g,p))).size,teammates.length);assert.ok(teammates.every((p,i)=>E.teamLabel(g,p).startsWith(['①','②','③'][i])));
 assert.ok(g.fighters.filter(p=>p.team!==self.team).every(p=>E.teamLabel(g,p)===''));
 assert.equal(JSON.stringify(g.fighters.map(p=>p.shape)),before);g.matchKind='cup';assert.equal(E.teamLabel(g,ally),'');
}
console.log('PASS all team modes label teammates distinctly without changing shape or coat');
const g=E.createMatch(profiles,'2v2',E.nextArena(),()=>.4,true);g.result={team:0,winner:'player',reason:'ring'};
const state={game:g,clock:Date.now(),started:Date.now(),acc:0,inputs:{},rewards:{}};
const fixture={id,kind:'friends',createdAt:Date.now(),done:false,state,accountId:account,expiresAt:Date.now()+60000};
let settlements=0;
const control=createServer(async(req,res)=>{if(req.url.endsWith('/settle')){settlements++;await sleep(2200);fixture.done=true;state.rewards={[account]:2};res.setHeader('Content-Type','application/json');res.end(JSON.stringify({rewards:state.rewards}));}else{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(fixture));}});
control.listen(0,'127.0.0.1');await once(control,'listening');
const dir=await mkdtemp(resolve('.ong-data/friend-fast-'));
const child=spawn(process.execPath,['server/ecs-live.mjs'],{env:{...process.env,ONG_ECS_LIVE_KEY:key,ONG_LIVE_ORIGIN:'http://127.0.0.1:8848',ONG_LIVE_CONTROL:'http://127.0.0.1:'+control.address().port,ONG_LIVE_DB:resolve(dir,'live.sqlite'),ONG_LIVE_PORT:'8848'},stdio:'inherit'});
let ws;
try{
 for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:8848/health')).ok)break}catch{}await sleep(100)}
 const at=String(Date.now()),data=JSON.stringify(fixture),proof=await ecsLiveSignature(key,'launch',id,at,token,data);
 const began=performance.now();const r=await fetch('http://127.0.0.1:8848/api/rooms/'+id+'/input',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({asyncResult:true,launch:{at,data,proof}})});
 assert.equal(r.status,200);const first=await r.json();assert.ok(first.game.result);assert.equal(first.settlementPending,true);assert.ok(performance.now()-began<600);
 const legacy=await(await fetch('http://127.0.0.1:8848/api/rooms/'+id+'/input',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}'})).json();assert.equal(legacy.game.result,null);assert.equal(legacy.settlementPending,undefined);
 const own=first.game.fighters.find(p=>p.id===account);assert.deepEqual(own.shape,profiles[0].profile.shape);assert.equal(own.coat,own.shape.color);
 ws=new WebSocket('ws://127.0.0.1:8848/api/rooms/'+id+'/stream?format=motion&result=async&ticket='+first.ticket,{headers:{Authorization:'Bearer '+token,Origin:'http://127.0.0.1:8848'}});
 let final,pendingFrames=0;ws.addEventListener('message',e=>{const frame=JSON.parse(e.data);if(frame.settlementPending)pendingFrames++;else final=frame});await once(ws,'open');
 for(let i=0;i<100&&!final;i++)await sleep(50);
 assert.ok(final?.game.result);assert.equal(final.reward,2);assert.ok(pendingFrames>10);assert.equal(settlements,1);
 const cup={...fixture,kind:'cup',done:false};const live=new LiveRoom({storage:{}},{});assert.equal(live.snapshot(cup,account,false).game.result,null);
 console.log('PASS friend result arrives before 2.2s persistence delay, continuous pending frames, single final acknowledgement and reward; cup still waits for saved score');
}finally{ws?.close();child.kill();control.closeAllConnections();control.close()}
