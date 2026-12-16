'use strict';
// Executes actual ETS host, store and SSE parser. Only OS Asset, ArkWeb and the
// HTTP adapter are replaced. Requests use a real loopback TLS server with its
// own ephemeral certificate; no vendor URL, production key or phone is used.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const https=require('node:https'),{execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const ts=require('typescript');
const ROOT=path.resolve(__dirname,'../..'),A='usr_aaaaaaaa-1111-4111-8111-111111111111',B='usr_bbbbbbbb-2222-4222-8222-222222222222';
async function assistantRuntime({capabilitiesSource,initialAssets=[]}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lantern-assistant-tls-'));
 const openssl=process.env.TEST_OPENSSL||(process.platform==='win32'?'C:/Program Files/Git/usr/bin/openssl.exe':'openssl');
 execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 const ca=fs.readFileSync(path.join(dir,'cert.pem')),requests=[],partials=[],replies=[],assets=new Map(initialAssets),optionsSeen=[],decoderCalls=[];
 const metrics={httpCreates:0,assetAdd:0,assetUpdate:0,assetQuery:0,assetRemove:0},registrations=[];
 let output=()=>{};
 let mode='ok',frame='https://lantern.local/',active=true,assetFailure=false,headersStatusEarly=true,holdResolve;
 const sockets=new Set();
 const server=https.createServer({key:fs.readFileSync(path.join(dir,'key.pem')),cert:ca},(req,res)=>{
  let raw='';req.on('data',c=>raw+=c);req.on('end',async()=>{
   const body=JSON.parse(raw);requests.push({url:req.url,authorization:req.headers.authorization,cookie:req.headers.cookie,body});
   const selected=mode;
   if(['401','402','429','500'].includes(selected)){res.writeHead(+selected,{'content-type':'application/json'});return res.end(JSON.stringify({error:{message:'never echo provider secret'}}));}
   if(selected==='redirect'){res.writeHead(302,{location:'https://127.0.0.1:'+server.address().port+'/redirect-target'});return res.end();}
   if(selected==='hold')await new Promise(resolve=>holdResolve=resolve);
   if(!body.stream){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({choices:[{message:{content:'OK'},finish_reason:'stop'}]}));}
   res.writeHead(200,{'content-type':'text/event-stream'});
   if(selected==='malformed'){res.end('data: {bad}\n\ndata: [DONE]\n\n');return;}
   const events=[{choices:[{delta:{role:'assistant',reasoning_content:'do not display reasoning'},finish_reason:null}]},{choices:[{delta:{content:'你好，'},finish_reason:null}]},{choices:[{delta:{content:'这是合成回答。'},finish_reason:null}]},{choices:[{delta:{},finish_reason:'stop'}]}];
   let bytes=Buffer.from(events.map(v=>'data: '+JSON.stringify(v)+'\r\n\r\n').join('')+(selected==='truncated'?'':'data: [DONE]\r\n\r\n'));
   if(selected==='incomplete-utf8')bytes=Buffer.concat([bytes,Buffer.from([0xe4,0xbd])]);
   if(selected==='invalid-utf8')bytes=Buffer.concat([Buffer.from([0xff]),bytes]);
   if(selected==='oversized'){res.end(Buffer.alloc(262145,32));return;}
   // Split UTF-8 sequences and CRLF event delimiters across arbitrary chunks.
   for(let i=0;i<bytes.length;i+=7){if(res.destroyed)break;res.write(bytes.subarray(i,i+7));await new Promise(r=>setImmediate(r));}res.end();
  });
 });
 server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const baseUrl='https://127.0.0.1:'+server.address().port;
 const http={RequestMethod:{POST:'POST'},HttpDataType:{STRING:'string'},createHttp(){
  metrics.httpCreates++;
  let req;const listeners=new Map();
  function go(url,opts,stream){optionsSeen.push(opts);if(new URL(url).origin!==baseUrl)throw Error('External request prohibited');
   return new Promise((resolve,reject)=>{req=https.request(url,{method:opts.method,headers:opts.header,ca},res=>{
    if(stream&&headersStatusEarly)resolve(res.statusCode);
    let value='';res.on('data',chunk=>{value+=chunk;if(stream)listeners.get('dataReceive')?.(Uint8Array.from(chunk).buffer);});
    res.on('end',()=>{if(stream){listeners.get('dataEnd')?.();if(!headersStatusEarly)resolve(res.statusCode);}else resolve({responseCode:res.statusCode,result:value});});
   });req.on('error',reject);req.end(opts.extraData);});
  }
  return {request:(u,o)=>go(u,o,false),requestInStream:(u,o)=>go(u,o,true),on:(event,fn)=>listeners.set(event,fn),destroy(){req?.destroy();}};
 }};
 const tag={ALIAS:1,SECRET:2,RETURN_TYPE:3,ACCESSIBILITY:4,SYNC_TYPE:5};
 const alias=q=>Buffer.from(q.get(tag.ALIAS)).toString('utf8');
 const asset={Tag:tag,ReturnType:{ALL:1},Accessibility:{DEVICE_UNLOCKED:3},SyncType:{NEVER:0},
  async add(q){metrics.assetAdd++;if(assetFailure)throw {code:999};const k=alias(q);if(assets.has(k))throw {code:24000003};assets.set(k,new Map(q));},
  async update(q,v){metrics.assetUpdate++;if(assetFailure)throw {code:999};const item=assets.get(alias(q));if(!item)throw {code:24000002};for(const [k,value]of v)item.set(k,value);},
  async query(q){metrics.assetQuery++;if(assetFailure)throw {code:999};const item=assets.get(alias(q));if(!item)throw {code:24000002};return [new Map(item)];},
  async remove(q){metrics.assetRemove++;if(assetFailure)throw {code:999};if(!assets.delete(alias(q)))throw {code:24000002};}};
 const util={TextEncoder:class{encodeInto(v){return new TextEncoder().encode(v);}},TextDecoder:class{constructor(label,opts){this.decoder=new TextDecoder(label,opts);}decodeWithStream(v,opts){decoderCalls.push({method:'decodeWithStream',bytes:v.byteLength,stream:opts?.stream===true});if(!v.byteLength)return undefined;return this.decoder.decode(v,opts);}decodeToString(v,opts){decoderCalls.push({method:'decodeToString',bytes:v.byteLength,stream:opts?.stream===true});return this.decoder.decode(v,opts);}}};
 const sdk={'@kit.ArkWeb':{},'@kit.ArkTS':{util},'@kit.BasicServicesKit':{systemDateTime:{TimeType:{STARTUP:1},getUptime:()=>1}},'@ohos.deviceInfo':{__esModule:true,default:{sdkApiVersion:26}},'@ohos.net.http':{__esModule:true,default:http},'@ohos.security.asset':{__esModule:true,default:asset}};
 const modules=new Map();let next=0;const timers=new Map(),waiting=new Map();
 function load(file){file=path.resolve(ROOT,file);if(modules.has(file))return modules.get(file);const out={};modules.set(file,out);
  const source=capabilitiesSource!==undefined&&file.endsWith(path.join('build','BuildCapabilities.ets'))?capabilitiesSource:fs.readFileSync(file,'utf8');
  const text=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  vm.runInNewContext(text,{exports:out,require:id=>sdk[id]||(id.endsWith('/AuthConfiguration')?{AUTH_API_ORIGIN:'https://auth.synthetic.test',AUTH_SESSION_ALIAS:'synthetic-app-alias'}:load(path.resolve(path.dirname(file),id+'.ets'))),Map,Set,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,Date,Error,JSON,Promise,Object,Array,Number,String,Math,setTimeout:(fn,ms)=>{const id=++next;const t=setTimeout(fn,ms);t.unref();timers.set(id,{t,fn,ms});return id;},clearTimeout:id=>{clearTimeout(timers.get(id)?.t);timers.delete(id);}},{filename:file});return out;
 }
 const {VerifiedOwnerLease}=load('harmony/entry/src/main/ets/media/VerifiedOwnerLease.ets');const lease=new VerifiedOwnerLease(()=>1);lease.publishVerifiedV2(A,1,3600000,0);
 const controller={registerJavaScriptProxy(_host,name){registrations.push(name);},deleteJavaScriptRegister(){},getUrl:()=>frame,getLastJavascriptProxyCallingFrameUrl:()=>frame,async runJavaScript(script){vm.runInNewContext(script,{window:{__LANTERN_ASSISTANT_REPLY__(v){output(v);if(v.partial){partials.push(v);return;}replies.push(v);waiting.get(v.id)?.(v);waiting.delete(v.id);}}});}};
 const {NativeAssistantHost}=load('harmony/entry/src/main/ets/assistant/NativeAssistantHost.ets');const host=new NativeAssistantHost(controller,()=>active,lease);const attached=host.attach();
 const send=(action,payload={},owner=A)=>{const data={version:1,id:'assistant-'+randomUUID(),owner,action,...payload};host.request(JSON.stringify(data));return data.id;};
 const invoke=(action,payload={},owner=A)=>new Promise(resolve=>{const data={version:1,id:'assistant-'+randomUUID(),owner,action,...payload};waiting.set(data.id,resolve);host.request(JSON.stringify(data));});
 return {host,lease,A,B,dir,baseUrl,assets,asset,requests,partials,replies,optionsSeen,decoderCalls,metrics,registrations,attached,send,invoke,load,
  onOutput:fn=>output=fn,sendRaw:raw=>host.request(raw),
  mode:value=>mode=value,lateStatus:()=>headersStatusEarly=false,frame:value=>frame=value,failAsset:value=>assetFailure=value,
  background(){active=false;host.invalidate();},foreground(){active=true;},
  switchOwner(owner){lease.revoke();lease.publishVerifiedV2(owner,1,3600000,lease.version());},release:()=>holdResolve?.(),
  timeout(){for(const item of timers.values())if(item.ms===60000)item.fn();},
  async close(){host.dispose();lease.revoke();for(const item of timers.values())clearTimeout(item.t);holdResolve?.();for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve));}
 };
}
module.exports={assistantRuntime,A,B};
