import {readBoundedRequestBody} from '../request-body';
import {GRANT_PATH,MAX_OFFLINE_MS,base64url,exact,hex,uuid,type Grant} from './grant';
import {parseProductIdentity,type ProductIdentity} from '../product-identity';
export type VerifiedIssuerSession={user:ProductIdentity;expiresAt:number;generation:string};
export type IssuerOptions={enabled?:boolean;origin:string;keyId:string;privateKey:CryptoKey;manifestSha256:string;resolveSession:(request:Request)=>Promise<VerifiedIssuerSession|null>;now?:()=>number;ttlMs?:number};
/** Unmounted server adapter. Production must provide its own managed signing
 * key and real session resolver; no fallback identity, test cookie or key. */
export function offlineGrantIssuer(options:IssuerOptions){return async(request:Request)=>{
 const reply=(status:number,body:unknown)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','Pragma':'no-cache'}});
 if(!options.enabled)return reply(404,{});
 const u=new URL(request.url);if(u.origin!==options.origin||u.pathname!==GRANT_PATH||u.search||request.method!=='POST'||request.headers.get('origin')!==options.origin||request.headers.get('content-type')?.split(';')[0]!=='application/json')return reply(403,{});
 let body:unknown;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRequestBody(request,2048)));}catch{return reply(400,{});}
 if(!exact(body,'browserInstance,generation,manifestSha256,nonce,version')||body.version!==1||!uuid(body.browserInstance)||!uuid(body.nonce)||!Number.isSafeInteger(body.generation)||Number(body.generation)<1||body.manifestSha256!==options.manifestSha256||!hex(body.manifestSha256))return reply(400,{});
 const session=await options.resolveSession(request),now=(options.now??Date.now)();
 if(!session||!parseProductIdentity(session.user)||!uuid(session.generation)||!Number.isSafeInteger(session.expiresAt)||session.expiresAt<=now)return reply(401,{});
 const ttl=options.ttlMs??MAX_OFFLINE_MS;if(!Number.isSafeInteger(ttl)||ttl<=0||ttl>MAX_OFFLINE_MS)return reply(503,{});
 const grant:Grant={version:1,scope:'local-study-only',actions:['attempt','checkin'],origin:options.origin,user:session.user,browserInstance:body.browserInstance,generation:Number(body.generation),nonce:body.nonce,sessionGeneration:session.generation,issuedAt:now,expiresAt:Math.min(session.expiresAt,now+ttl),manifestSha256:body.manifestSha256};
 const bytes=new TextEncoder().encode(JSON.stringify(grant));const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},options.privateKey,bytes);
 return reply(200,{version:1,keyId:options.keyId,payload:base64url(bytes),signature:base64url(new Uint8Array(signature))});
};}
