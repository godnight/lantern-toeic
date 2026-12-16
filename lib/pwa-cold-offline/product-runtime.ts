import {PwaOfflineCandidate} from './client';
import {queryStaticCacheStatus,checkStaticCache} from './static-cache';
import {readWebOfflineBuildConfig,type WebOfflineBuildConfig} from './product-config';
/** One runtime per document; individual auth controllers own only transports. */
export async function openWebOfflineProduct(config:WebOfflineBuildConfig){
 if(!readWebOfflineBuildConfig(config)||location.origin!==config.origin)throw Error('offline-build-disabled');
 try{const registration=await navigator.serviceWorker.register('/offline-candidate/sw.js',{scope:'/offline-candidate/'});
 if(!registration.active)await new Promise<void>((resolve,reject)=>{
  const timer=setTimeout(()=>{clearInterval(poll);reject(Error('offline-resources-unavailable'));},15000);
  const poll=setInterval(()=>{if(registration.active){clearTimeout(timer);clearInterval(poll);resolve();}else if(!registration.installing&&!registration.waiting){clearTimeout(timer);clearInterval(poll);reject(Error('offline-resources-unavailable'));}},50);
 });}catch{/* Online account verification remains available; no cache means no permit. */}
 const status=await queryStaticCacheStatus();
 const digest=status.manifestDigest??'0'.repeat(64);
 return new PwaOfflineCandidate({...config,requirePersonalChoice:true,manifestSha256:digest,resourcesReady:()=>checkStaticCache(digest)});
}
