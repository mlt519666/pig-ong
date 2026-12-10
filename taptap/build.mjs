import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=new URL('../',import.meta.url),out=new URL('../.ong-data/taptap-build/game/',import.meta.url);
const assets=['index.html','guide.html','style.css','engine.js','view.js','arena3d.js','audio.js','game.js','online.js','tutorial.js','vendor/three.module.min.js','sounds/fight.mp3','sounds/victory.mp3'];
for(const name of assets){
 let data=await readFile(new URL('dist/'+name,root));
 if(name==='online.js'){
  let s=data.toString('utf8');
  const replace=(before,after)=>{if(!s.includes(before))throw Error('Build anchor missing: '+before);s=s.replace(before,after)};
  replace('  const $ = id => document.getElementById(id);','  let h5SessionToken = "";\n  const $ = id => document.getElementById(id);');
  replace('  async function request(path, body) {','  async function request(path, body) {\n    if(body && /^(?:auth\\/)?(?:login|register)$/.test(path)) body={...body,client:"h5"};');
  replace("if (location.protocol === 'file:')", 'if (false /* TapTap uses the explicit HTTPS API endpoint. */)');
  replace("fetch('/api/' + path", "fetch('https://8.134.14.88:8082/taptap-api/' + path");
  replace("credentials: 'same-origin',", "headers: { ...(body === undefined ? {} : {'Content-Type':'application/json'}), ...(h5SessionToken ? {Authorization:'Bearer '+h5SessionToken} : {}) }, credentials: 'omit',");
  replace('        const data = await res.json();','        const data = await res.json();\n        if(res.ok && data.token)h5SessionToken=data.token;\n        if(res.ok && path==="logout")h5SessionToken="";');
  replace("new URL('/api/rooms/' + active.id + '/stream', location.href)", "new URL('https://8.134.14.88:8082/taptap-api/rooms/' + active.id + '/stream')");
  replace("url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';", "url.protocol = 'wss:';");
  replace("if (data.ticket) active.ticket = data.ticket;", "if (data.ticket) active.ticket = data.ticket;\n    if(data.streamGrant)active.streamGrant=data.streamGrant;");
  replace("url.searchParams.set('ticket', active.ticket);", "url.searchParams.set('ticket', active.ticket);\n    if(active.streamGrant)url.searchParams.set('grant',active.streamGrant);");
  data=Buffer.from(s);
 }
 if(name==='index.html'){
  let s=data.toString('utf8');
  s=s.replace('<form id="auth-form" hidden>','<form id="auth-form" hidden><label style="display:flex;gap:8px;align-items:center;font-size:12px"><input type="checkbox" required name="privacy-consent" style="width:auto">我已阅读并同意<a href="privacy.html" target="_blank" rel="noopener">隐私政策</a>；未满14周岁须经监护人同意</label>');
  data=Buffer.from(s);
 }
 await mkdir(new URL('.',new URL(name,out)),{recursive:true});await writeFile(new URL(name,out),data);
}
await writeFile(new URL('privacy.html',out),await readFile(new URL('privacy.html',import.meta.url)));
console.log('Built isolated TapTap H5 assets at',fileURLToPath(out));
