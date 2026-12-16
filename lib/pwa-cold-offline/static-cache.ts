export type StaticCacheStatus={manifestDigest:string|null;resourcesReady:boolean};
const SCOPE='/offline-candidate/';
const unavailable=():StaticCacheStatus=>({manifestDigest:null,resourcesReady:false});

/** Resource availability is not account authorization. The trusted caller must
 * separately bind the expected digest and validate its personal-profile grant. */
export async function queryStaticCacheStatus():Promise<StaticCacheStatus>{
 try{
  if(!('serviceWorker' in navigator))return unavailable();
  const registration=await navigator.serviceWorker.getRegistration(new URL(SCOPE,location.origin).href);
  const worker=registration?.active;
  if(registration?.scope!==new URL(SCOPE,location.origin).href||!worker||worker.scriptURL!==new URL(SCOPE+'sw.js',location.origin).href)return unavailable();
  return await new Promise(resolve=>{
   const channel=new MessageChannel();let settled=false;
   const finish=(value:StaticCacheStatus)=>{if(settled)return;settled=true;clearTimeout(timeout);channel.port1.close();channel.port2.close();resolve(value);};
   const timeout=setTimeout(()=>finish(unavailable()),3000);
   channel.port1.onmessage=event=>{const data:unknown=event.data;
    if(!data||typeof data!=='object'||Object.keys(data).sort().join(',')!=='manifestDigest,resourcesReady,type')return finish(unavailable());
    const value=data as Record<string,unknown>;
    if(value.type!=='lantern:pwa-static-status'||typeof value.manifestDigest!=='string'||!/^[a-f0-9]{64}$/.test(value.manifestDigest)||typeof value.resourcesReady!=='boolean')return finish(unavailable());
    finish({manifestDigest:value.manifestDigest,resourcesReady:value.resourcesReady});
   };
   channel.port1.onmessageerror=()=>finish(unavailable());
   try{worker.postMessage({type:'lantern:pwa-static-status'},[channel.port2]);}catch{finish(unavailable());}
  });
 }catch{return unavailable();}
}
export async function checkStaticCache(expectedManifestDigest:string):Promise<boolean>{
 if(!/^[a-f0-9]{64}$/.test(expectedManifestDigest))return false;
 const status=await queryStaticCacheStatus();return status.resourcesReady&&status.manifestDigest===expectedManifestDigest;
}
