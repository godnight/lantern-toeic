import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

export const CANDIDATE_SCOPE='/offline-candidate/';
const hash=b=>createHash('sha256').update(b).digest('hex');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.mp3':'audio/mpeg','.wav':'audio/wav','.woff2':'font/woff2'};
function relative(value){
 if(typeof value!=='string'||value.length>240||!/^[-A-Za-z0-9_./]+$/.test(value)||value.startsWith('/')||value.split('/').some(s=>!s||s==='.'||s==='..'||s.startsWith('.')||/^(api|auth|session|private|_next|server)$/i.test(s)))throw Error('unsafe static path');
 return value;
}
async function plainFile(root,name){
 const parts=name.split('/');let p=root;
 for(const segment of parts){p=path.join(p,segment);const stat=await fs.lstat(p);if(stat.isSymbolicLink()||p!==path.join(root,name)&&!stat.isDirectory())throw Error('static symlink or non-directory');}
 const stat=await fs.lstat(p);if(!stat.isFile())throw Error('static regular file required');return p;
}
async function closedReferences(contents){
 const html=contents.get('index.html').toString('utf8'),virtual=new Map(contents);
 if(/<base\b|\bsrcset\s*=/i.test(html))throw Error('unsupported static resource reference');
 function resolve(spec,importer){
  if(spec.startsWith('data:'))return {path:spec,external:true};
  if(/[?#%\\]/.test(spec)||/^[a-z]+:/i.test(spec)||spec.startsWith('//'))throw Error('unsupported static dependency');
  const name=spec.startsWith(CANDIDATE_SCOPE)?spec.slice(CANDIDATE_SCOPE.length):spec.startsWith('/')?null:path.posix.normalize(path.posix.join(path.posix.dirname(importer),spec));
  if(!name||!virtual.has(name))throw Error('static dependency missing: '+spec);
  return {path:name,namespace:'fixed-static'};
 }
 for(const tag of html.matchAll(/<(script|link|img|audio|video|source)\b[^>]*>/gi)){
  const attr=/\b(?:src|href)\s*=\s*["']([^"']+)["']/i.exec(tag[0]);if(attr)resolve(attr[1],'index.html');
 }
 let count=0;for(const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){
  if(!/\bsrc\s*=/.test(script[1])&&script[2].trim()){
   if(/\btype\s*=/.test(script[1])&&!/\btype\s*=\s*["'](?:module|text\/javascript)["']/i.test(script[1]))throw Error('unsupported inline static script');
   virtual.set('__inline_'+count+++'.js',Buffer.from(script[2]));
  }
 }
 const entries=[...virtual.keys()].filter(n=>/\.(?:js|css)$/.test(n));if(!entries.length)return;
 // Parse the already compiled module graph without publishing or replacing
 // its bytes. An omitted imported chunk cannot produce a ready manifest.
 const result=await build({entryPoints:entries.map(n=>'entry:'+n),bundle:true,write:false,outdir:'unused',format:'esm',platform:'browser',logLevel:'silent',
  plugins:[{name:'fixed-static-closure',setup(b){
   b.onResolve({filter:/.*/},args=>args.kind==='entry-point'?{path:args.path.slice(6),namespace:'fixed-static'}:resolve(args.path,args.importer));
   b.onLoad({filter:/.*/,namespace:'fixed-static'},args=>({contents:virtual.get(args.path),loader:args.path.endsWith('.js')?'js':args.path.endsWith('.css')?'css':'file'}));
  }}]});
 if(result.warnings.some(w=>w.id==='unsupported-dynamic-import'))throw Error('unresolved static import');
}

export function renderCandidateWorker(manifest,digest){
 return `/* Isolated static candidate. No account or API responses are cached. */
'use strict';
const M=${JSON.stringify(manifest)},DIGEST=${JSON.stringify(digest)},BASE=${JSON.stringify(CANDIDATE_SCOPE)};
const CACHE='lantern-pwa-static-v1:'+DIGEST,byPath=new Map(M.files.map(r=>[BASE+r.path,r]));
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const target=p=>new URL(BASE+p,self.location.origin).href;
const failure=()=>new Response('Offline resources are not ready.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
async function verified(response,row){
 if(!response||response.status!==200||response.type==='opaque'||response.redirected||response.headers.get('Vary')?.split(',').some(x=>/^(cookie|authorization|\\*)$/i.test(x.trim())))return false;
 if(response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!==row.contentType)return false;
 const bytes=await response.clone().arrayBuffer();return bytes.byteLength===row.bytes&&hex(await crypto.subtle.digest('SHA-256',bytes))===row.sha256;
}
async function ready(){try{
 const cache=await caches.open(CACHE),keys=await cache.keys();
 if(keys.length!==M.files.length||keys.some(k=>new URL(k.url).origin!==self.location.origin||!byPath.has(new URL(k.url).pathname)||new URL(k.url).search))return false;
 for(const row of M.files)if(!await verified(await cache.match(target(row.path)),row))return false;
 return true;
}catch{return false;}}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const responses=[];
 for(const row of M.files){const url=target(row.path),r=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error'});
  if(r.url!==url||!await verified(r,row))throw Error('static resource mismatch');responses.push([url,r]);}
 // Publish only after the complete input has been fetched and checked.
 await caches.delete(CACHE);const cache=await caches.open(CACHE);
 try{for(const [url,response] of responses)await cache.put(url,response);if(!await ready())throw Error('static cache incomplete');}
 catch(error){await caches.delete(CACHE);throw error;}
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{if(!await ready())throw Error('static cache incomplete');await self.clients.claim();})()));
self.addEventListener('message',event=>{
 if(event.data?.type!=='lantern:pwa-static-status'||!event.ports[0])return;
 const source=event.source;try{const url=new URL(source.url);if(url.origin!==self.location.origin||!url.pathname.startsWith(BASE))return;}catch{return;}
 event.waitUntil((async()=>event.ports[0].postMessage({type:'lantern:pwa-static-status',manifestDigest:DIGEST,resourcesReady:await ready()}))());
});
self.addEventListener('fetch',event=>{
 const r=event.request,url=new URL(r.url);
 if(r.method!=='GET'||url.origin!==self.location.origin||!url.pathname.startsWith(BASE)||url.search||/\\/(api|auth|session|private|_next|server)(\\/|$)/i.test(url.pathname))return;
 if(r.mode==='navigate'){event.respondWith((async()=>await ready()?(await caches.open(CACHE)).match(target(M.entryPath)):failure())());return;}
 const row=byPath.get(url.pathname);if(!row)return;
 event.respondWith((async()=>{const value=await(await caches.open(CACHE)).match(r.url);return await verified(value,row)?value:failure();})());
});
`;
}

/** An explicit precompiled, identity-free input only. No product build, material
 * approval, public SW change, registration, or deployment is performed. */
export async function buildPwaOfflineCandidate({entryDir,manifest,outDir,publication}){
 if(publication&&(!exact(publication,['channel','materialsGate','selectionSha256','approvalLedgerSha256','gradingModelSha256','catalogVersion'])||publication.channel!=='public-release'||publication.materialsGate!=='PASS'||!['selectionSha256','approvalLedgerSha256','gradingModelSha256'].every(k=>/^[a-f0-9]{64}$/.test(publication[k]))||!/^practice-v1:[a-f0-9]{64}$/.test(publication.catalogVersion)))throw Error('invalid formal PWA publication');
 if(!path.isAbsolute(entryDir)||!path.isAbsolute(outDir))throw Error('absolute directories required');
 const root=await fs.realpath(entryDir);if((await fs.lstat(entryDir)).isSymbolicLink())throw Error('entry root must not be symlink');
 if(!exact(manifest,['schemaVersion','entryPath','files'])||manifest.schemaVersion!==1||manifest.entryPath!=='index.html'||!Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>512)throw Error('invalid static manifest');
 const rows=[],contents=new Map(),names=new Set();let total=0;
 for(const item of manifest.files){
  if(!exact(item,['path','bytes','sha256','contentType']))throw Error('invalid static member');const name=relative(item.path),extension=path.posix.extname(name);
  if(!mime[extension]||item.contentType!==mime[extension]||extension==='.html'&&name!==manifest.entryPath||['sw.js','offline-manifest.json'].includes(name.toLowerCase())||names.has(name.toLowerCase())||!Number.isSafeInteger(item.bytes)||item.bytes<0||item.bytes>100*1024*1024||! /^[a-f0-9]{64}$/.test(item.sha256))throw Error('invalid static member');
  const data=await fs.readFile(await plainFile(root,name));if(data.length!==item.bytes||hash(data)!==item.sha256)throw Error('static member mismatch');
  total+=data.length;if(total>256*1024*1024)throw Error('static closure too large');names.add(name.toLowerCase());contents.set(name,data);rows.push({...item});
 }
 if(!contents.has(manifest.entryPath))throw Error('static entry absent');
 await closedReferences(contents);
 rows.sort((a,b)=>a.path.localeCompare(b.path,'en'));const fixed={schemaVersion:1,entryPath:manifest.entryPath,files:rows},manifestDigest=hash(JSON.stringify(fixed));
 const destination=path.resolve(outDir);if(destination===root||destination.startsWith(root+path.sep))throw Error('output must be separate from input');
 await fs.mkdir(destination,{recursive:false});
 for(const row of rows){const p=path.join(destination,row.path);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,contents.get(row.path),{flag:'wx'});}
 const worker=Buffer.from(renderCandidateWorker(fixed,manifestDigest));await fs.writeFile(path.join(destination,'sw.js'),worker,{flag:'wx'});
 const output={...fixed,scope:CANDIDATE_SCOPE,manifestDigest,worker:{path:'sw.js',bytes:worker.length,sha256:hash(worker)},channel:publication?'public-release':'isolated-candidate',materialsGate:publication?'PASS':'PENDING',...(publication?{publication}:{}),readyForRelease:false};
 await fs.writeFile(path.join(destination,'offline-manifest.json'),JSON.stringify(output,null,2)+'\n',{flag:'wx'});return output;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const args=process.argv.slice(2);if(args.length!==6||args[0]!=='--entry'||args[2]!=='--manifest'||args[4]!=='--out')throw Error('usage: --entry <absolute-directory> --manifest <json-file> --out <new-absolute-directory>');
 const output=await buildPwaOfflineCandidate({entryDir:args[1],manifest:JSON.parse(await fs.readFile(args[3],'utf8')),outDir:args[5]});console.log(JSON.stringify({manifestDigest:output.manifestDigest,files:output.files.length,readyForRelease:false}));
}
