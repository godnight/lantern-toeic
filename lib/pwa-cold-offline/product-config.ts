/** Public build configuration only. Never carry a private key or cookie. */
export type WebOfflineBuildConfig={enabled:true;origin:string;algorithm:'ECDSA-P256-SHA256';keyId:string;publicKey:JsonWebKey};
export function readWebOfflineBuildConfig(value:unknown):WebOfflineBuildConfig|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const c=value as Record<string,unknown>,k=c.publicKey as Record<string,unknown>|undefined;
 if(Object.keys(c).sort().join(',')!=='algorithm,enabled,keyId,origin,publicKey'||c.enabled!==true||c.algorithm!=='ECDSA-P256-SHA256'||typeof c.keyId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(c.keyId)||typeof c.origin!=='string')return null;
 try{if(new URL(c.origin).origin!==c.origin||new URL(c.origin).protocol!=='https:')return null;}catch{return null;}
 if(!k||Object.keys(k).sort().join(',')!=='crv,kty,x,y'||k.kty!=='EC'||k.crv!=='P-256'||typeof k.x!=='string'||typeof k.y!=='string'||!/^[-\w]{43}$/.test(k.x)||!/^[-\w]{43}$/.test(k.y))return null;
 return value as WebOfflineBuildConfig;
}
export function webOfflineBuildConfig(env:{LANTERN_WEB_OFFLINE_BUILD?:string}){
 try{return readWebOfflineBuildConfig(JSON.parse(env.LANTERN_WEB_OFFLINE_BUILD??'null'));}catch{return null;}
}
