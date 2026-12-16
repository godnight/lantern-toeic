import {parseProductIdentity,type ProductIdentity} from '../product-identity';
export const MAX_OFFLINE_MS=12*60*60*1000;
export const GRANT_PATH='/api/offline-study-grant/v1';
export type Grant={version:1;scope:'local-study-only';actions:['attempt','checkin'];origin:string;user:ProductIdentity;browserInstance:string;generation:number;nonce:string;sessionGeneration:string;issuedAt:number;expiresAt:number;manifestSha256:string};
export type SignedGrant={version:1;keyId:string;payload:string;signature:string};
export const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
export const exact=(x:unknown,keys:string):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
export const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function base64url(bytes:Uint8Array){return btoa(Array.from(bytes,x=>String.fromCharCode(x)).join('')).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');}
export function unbase64url(s:string){if(!/^[A-Za-z0-9_-]+$/.test(s)||s.length>8192)throw Error('grant-invalid');const bytes=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));if(base64url(bytes)!==s)throw Error('grant-invalid');return bytes;}
export async function verifyGrant(value:unknown,key:CryptoKey,keyId:string,origin:string,manifest:string):Promise<Grant>{
 if(!exact(value,'keyId,payload,signature,version')||value.version!==1||value.keyId!==keyId||typeof value.payload!=='string'||typeof value.signature!=='string')throw Error('grant-invalid');
 const bytes=unbase64url(value.payload),signature=unbase64url(value.signature);
 if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,signature,bytes))throw Error('grant-signature');
 const g:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 if(!exact(g,'actions,browserInstance,expiresAt,generation,issuedAt,manifestSha256,nonce,origin,scope,sessionGeneration,user,version')||g.version!==1||g.scope!=='local-study-only'||JSON.stringify(g.actions)!=='["attempt","checkin"]'||g.origin!==origin||g.manifestSha256!==manifest||!parseProductIdentity(g.user)||!uuid(g.browserInstance)||!uuid(g.nonce)||!uuid(g.sessionGeneration)||!Number.isSafeInteger(g.generation)||Number(g.generation)<1||!Number.isSafeInteger(g.issuedAt)||!Number.isSafeInteger(g.expiresAt)||Number(g.issuedAt)<=0||Number(g.expiresAt)<=Number(g.issuedAt)||Number(g.expiresAt)-Number(g.issuedAt)>MAX_OFFLINE_MS)throw Error('grant-claims');
 return g as Grant;
}
