const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {createSourceLoader} = require('./helpers/actual-source-loader.cjs');
const {routeWebPracticeAccount} = createSourceLoader({
  root: path.resolve(__dirname, '..'), globals: {Request, Response, URL},
}).load('lib/web-practice-site.ts');
const origin = 'https://web-practice.synthetic.invalid';
const config = service => ({LANTERN_WEB_PRACTICE_ORIGIN:origin, LANTERN_WEB_PRACTICE_ACCOUNT:service});
const url = '/api/study?sync=native-practice-v2';

test('group continuation requires both opt-ins and same-origin writes',async()=>{
 const groupPath='/api/study?sync=practice-group-v1';
 const service={fetch:()=>new Response(null,{status:204})};
 const full={...config(service),LANTERN_WEB_PRACTICE_GROUPS_ENABLED:'true',LANTERN_WEB_PRACTICE_UPLOAD_ENABLED:'true'};
 const read=path=>new Request(origin+path);
 const post=peer=>new Request(origin+groupPath,{method:'POST',headers:{origin:peer}});
 for(const name of ['LANTERN_WEB_PRACTICE_GROUPS_ENABLED','LANTERN_WEB_PRACTICE_UPLOAD_ENABLED']){
  for(const r of [read(groupPath),post(origin)])assert.equal((await routeWebPracticeAccount(r,{...full,[name]:'false'})).status,404);
 }
 assert.equal((await routeWebPracticeAccount(read(groupPath+'&after=practice%3A123'),full)).status,204);
 assert.equal((await routeWebPracticeAccount(read(groupPath+'&unexpected=1'),full)).status,404);
 assert.equal((await routeWebPracticeAccount(read(groupPath+'&sync=practice-group-v1'),full)).status,404);
 assert.equal((await routeWebPracticeAccount(post('https://other.synthetic.invalid'),full)).status,403);
 assert.equal((await routeWebPracticeAccount(post(origin),full)).status,204);
});

test('ordinary site is unchanged; a partial private binding or incorrect origin stays closed', async () => {
  const calls = [], service = {fetch(req) { calls.push(req); return Response.json({ok:true}); }};
  const req = new Request(origin + url);
  assert.equal(await routeWebPracticeAccount(req, {}), null);
  for (const broken of [{LANTERN_WEB_PRACTICE_ORIGIN:origin}, {LANTERN_WEB_PRACTICE_ACCOUNT:service}, {LANTERN_WEB_PRACTICE_UPLOAD_ENABLED:'true'},
    {...config(service), LANTERN_WEB_PRACTICE_ORIGIN:origin + '/'}]) {
    assert.equal((await routeWebPracticeAccount(req, broken)).status, 503);
  }
  assert.equal((await routeWebPracticeAccount(new Request('https://another.synthetic.invalid' + url), config(service))).status,503);
  assert.equal((await routeWebPracticeAccount(new Request(origin.replace('https:', 'http:') + url), config(service))).status,503);
  assert.equal(calls.length,0);
});

test('private uploads require explicit enablement, an exact practice URL and the bound origin', async () => {
  const forwarded = [], service = {fetch(request) { forwarded.push(request); return Response.json({ok:true}); }};
  const env = {...config(service), LANTERN_WEB_PRACTICE_UPLOAD_ENABLED:'true'};
  const request = (endpoint = url, peer = origin) => new Request(origin + endpoint, {
    method:'POST', headers:{Origin:peer, 'Content-Type':'application/json'}, body:'{}',
  });
  const accepted = request();
  assert.equal((await routeWebPracticeAccount(accepted,env)).status,200);
  assert.equal(forwarded[0],accepted);
  for (const peer of ['null','', 'https://another.synthetic.invalid']) {
    assert.equal((await routeWebPracticeAccount(request(url,peer),env)).status,403);
  }
  for (const endpoint of [url+'&checkpoint=x',url+'&sync=native-practice-v2','/api/study','/api/recordings','/api/vocabulary']) {
    assert.equal((await routeWebPracticeAccount(request(endpoint),env)).status,404);
  }
  assert.equal((await routeWebPracticeAccount(request(),{...env,LANTERN_WEB_PRACTICE_UPLOAD_ENABLED:'false'})).status,404);
  assert.equal(forwarded.length,1);
});

test('only account forms, v2 proof and practice reads reach the same account authority', async () => {
  const calls = [], service = {fetch(req) { calls.push(req); return new Response(null,{status:204}); }};
  for (const [endpoint, method] of [['/api/auth/session','GET'], ['/api/auth/login','POST'],
    ['/api/auth/register','POST'], ['/api/auth/logout','POST'], [url,'GET'], [url+'&cursor=a','GET'], [url+'&checkpoint=b','GET']]) {
    const req = new Request(origin + endpoint,{method});
    assert.equal((await routeWebPracticeAccount(req,config(service))).status,204);
    assert.equal(calls.at(-1),req);
  }
  for (const [endpoint, method] of [[url,'POST'],[url+'&other=x','GET'],[url+'&cursor=a&checkpoint=b','GET'],
    [url+'&sync=pages-v1','GET'],['/api/study?sync=pages-v1','GET'],['/api/vocabulary','GET'],
    ['/api/auth/register','GET'],['/api/legacy/study','GET'],['/legacy','GET']]) {
    assert.equal((await routeWebPracticeAccount(new Request(origin+endpoint,{method}),config(service))).status,404);
  }
  assert.equal(calls.length,7);
  assert.equal(await routeWebPracticeAccount(new Request(origin+'/account'),config(service)),null);
  const offline = {fetch(){throw Error('unavailable');}};
  const failed = await routeWebPracticeAccount(new Request(origin+url),config(offline));
  assert.equal(failed.status,503);
  assert.match(failed.headers.get('cache-control'),/no-store/);
});

test('word-card sync has its own same-origin switch and cannot forward the general vocabulary API',async()=>{
  const calls=[],service={fetch(req){calls.push(req);return Response.json({ok:true});}};
  const url=origin+'/api/vocabulary?sync=word-card-v1',enabled={...config(service),LANTERN_WEB_WORD_RATINGS_ENABLED:'true'};
  const send=(href,method,peer=origin)=>routeWebPracticeAccount(new Request(href,{method,headers:{Origin:peer}}),enabled);
  assert.equal((await routeWebPracticeAccount(new Request(url),config(service))).status,404);
  assert.equal((await send(url,'POST','https://another.synthetic.invalid')).status,403);
  for(const href of [origin+'/api/vocabulary',url+'&sync=word-card-v1',url+'&other=x']){
    assert.equal((await send(href,'GET')).status,404);
  }
  assert.equal((await send(url+'&cursor=x','POST')).status,404);
  assert.equal((await send(url,'GET')).status,200);
  assert.equal((await send(url+'&cursor=x','GET')).status,200);
  assert.equal((await send(url,'POST')).status,200);
  assert.equal(calls.length,3);
});

test('the private home and account pages derive no partition from the Sites database', async () => {
  const el = (type,props) => ({type,props});
  const unused = () => { throw Error('Unexpected Sites identity lookup'); };
  const pages = createSourceLoader({root:path.resolve(__dirname,'..'), imports:{
    'cloudflare:workers':{env:config({fetch:unused})},
    '@/lib/server-auth':{userId:unused}, '@/lib/auth-service':{authConfiguration:unused},
    '@/lib/sites-legacy-identity':{sitesLegacyOrigin:unused},
    'react/jsx-runtime':{jsx:el,jsxs:el},
    './study-app':{__esModule:true,default:'StudyApp'},
    '../study-app':{__esModule:true,default:'StudyApp'},
    './account-form':{__esModule:true,default:'AccountForm'},
  }});
  const home = await pages.load('app/page.tsx').default();
  assert.equal(home.type,'StudyApp');
  assert.equal(home.props.owner,null);
  assert.equal(home.props.webPracticeReadEnabled,true);
  assert.equal(home.props.webPracticeUploadEnabled,false);
  const account = await pages.load('app/account/page.tsx').default({searchParams:Promise.resolve({from:'workspace'})});
  const form = account.props.children.props.children[0];
  assert.equal(form.type,'AccountForm');
  assert.equal(form.props.returnOwner,null);
  assert.equal(form.props.initialMode,'login');
});

test('offline grant forwarding is explicit, exact-origin, exact-path and preserves request',async()=>{
 const {publicKey}=require('node:crypto').generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const {kty,crv,x,y}=publicKey.export({format:'jwk'});const build={enabled:true,origin,algorithm:'ECDSA-P256-SHA256',keyId:'synthetic',publicKey:{kty,crv,x,y}};
 let calls=0,received;const service={fetch:async request=>{calls++;received=request;return Response.json({ok:true});}};const env={...config(service),LANTERN_WEB_OFFLINE_BUILD:JSON.stringify(build)};
 const req=(route='/api/offline-study-grant/v1',peer=origin)=>new Request(origin+route,{method:'POST',headers:{origin:peer,'content-type':'application/json'},body:JSON.stringify({version:1})});
 assert.equal((await routeWebPracticeAccount(req(),config(service))).status,404);
 assert.equal((await routeWebPracticeAccount(req('/api/offline-study-grant/v1?x=1'),env)).status,404);
 assert.equal((await routeWebPracticeAccount(req(undefined,'https://other.invalid'),env)).status,403);
 assert.equal((await routeWebPracticeAccount(req(),{...env,LANTERN_WEB_OFFLINE_BUILD:JSON.stringify({...build,enabled:false})})).status,404);assert.equal(calls,0);
 const original=req();assert.equal((await routeWebPracticeAccount(original,env)).status,200);assert.equal(received,original);assert.equal(calls,1);
});
