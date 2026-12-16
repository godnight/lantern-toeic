import {SessionDeadline,readSessionProof,monotonicNow,type AccountAccess} from '../session-proof';
import {createWebAuthTransport,webOfflineSessionGeneration,setAuthResultHold} from '../web-auth-transport';
import {parseProductIdentity,parseProductCapabilities} from '../product-identity';
import {validClosureConfirmation} from '../account-closure-client';
import type {NativeAuthAction,NativeAuthBody,NativeAuthReply,NativeAuthTransport} from '../native-auth-transport';
import {startWebPracticeSync} from '../cloud-sync/web-practice-sync';
import {readBoundedRequestBody} from '../request-body';
import {GRANT_PATH,verifyGrant,type Grant,type SignedGrant} from './grant';
import {OfflineFenceStore} from './store';
export type OfflineCandidateOptions={enabled?:boolean;requirePersonalChoice?:boolean;origin:string;keyId:string;publicKey:JsonWebKey;manifestSha256:string;resourcesReady:()=>Promise<boolean>;store?:OfflineFenceStore;wallNow?:()=>number};
/** The product adapter is opt-in; enabled defaults false. */
export class PwaOfflineCandidate{
 private active:{grant:Grant;deadline:SessionDeadline}|null=null;private key:Promise<CryptoKey>|null=null;private channel:BroadcastChannel|null=null;
 private remoteDeadlines=new Set<SessionDeadline>();private lastWall=0;private onlineRecovered=false;private loginRecovery:{ticket:string|null;localGeneration:number;userId:string;sessionGeneration:string;verified:boolean}|null=null;
 private readonly store:OfflineFenceStore;private readonly now:()=>number;private disposed=false;
 constructor(private options:OfflineCandidateOptions){this.store=options.store??new OfflineFenceStore();this.now=options.wallNow??Date.now;if(options.enabled){this.channel=new BroadcastChannel('lantern-pwa-offline-fence-v1');this.channel.onmessage=()=>{this.onlineRecovered=false;this.closeAccess();};}}
 private ready(){if(!this.options.enabled||this.disposed||location.origin!==this.options.origin||!navigator.locks)throw Error('offline-disabled');}
 private lock<T>(task:()=>Promise<T>){this.ready();return navigator.locks.request('lantern-pwa-offline-fence-v1',task);}
 private closeAccess(){this.active?.deadline.close();this.active=null;for(const d of this.remoteDeadlines)d.close();this.remoteDeadlines.clear();}
 private async revokeInside(){this.closeAccess();await this.store.update(s=>({state:{...s,generation:s.generation+1,nonce:null,grant:null,revoked:true},value:undefined}));this.channel?.postMessage('revoked');}
 async revoke(){return this.lock(()=>this.revokeInside());}
 async preference(){const s=await this.store.read();return {personalDevice:s.personalDevice===true,pending:s.identityPending!==null,recoverable:!!(this.loginRecovery?.verified&&this.loginRecovery.ticket===s.identityPending?.ticket),permitted:!!s.grant&&!s.revoked};}
 async choosePersonalDevice(value:boolean){return this.lock(async()=>{await this.revokeInside();await this.store.update(s=>({state:{...s,personalDevice:value},value:undefined}));});}
 /** Explicit new login may recover online use, but cannot settle the older
  * unknown operation. Exact login/v2 headers can archive it as superseded;
  * without those headers, only current-document online recovery is retained. */
 private async recoverOnlineLogin(send:()=>Promise<NativeAuthReply>){
  this.loginRecovery=null;this.onlineRecovered=false;await this.revoke();const state=await this.store.read(),pending=state.identityPending;
  const reply=await send();
  if(knownIdentitySettlement('login',reply)){
   this.onlineRecovered=true;
   const user=parseProductIdentity(reply.body.user),generation=webOfflineSessionGeneration(reply);
   if(pending&&user&&generation&&['login','register','logout','closure-confirm','session-changed'].includes(pending.action??''))this.loginRecovery={ticket:pending.ticket,localGeneration:state.generation,userId:user.id,sessionGeneration:generation,verified:false};
  }return reply;
 }
 /** The marker survives abort, transport error, 5xx and process death. A
  * fresh session alone cannot resolve an earlier unknown identity operation.
  * No public clear-pending or arbitrary retry path is exposed. */
 async beforeIdentityMutation<T>(send:()=>Promise<T>,settled:(reply:T)=>boolean=()=>false,action?:NativeAuthAction):Promise<T>{
  const ticket=await this.lock(async()=>{
   this.closeAccess();this.onlineRecovered=false;this.loginRecovery=null;const ticket=crypto.randomUUID();await this.store.update(s=>{
    if(s.identityPending!==null)throw Error('offline-identity-pending');
    return {state:{...s,generation:s.generation+1,nonce:null,grant:null,revoked:true,expectedSession:null,identityPending:{ticket,...action?{action}:{}}},value:undefined};
   });this.channel?.postMessage('revoked');return ticket;
  });
  const reply=await send();
  if(settled(reply))await this.lock(async()=>{
   this.closeAccess();await this.store.update(s=>{
    if(s.identityPending?.ticket!==ticket)throw Error('offline-identity-superseded');
    return {state:{...s,generation:s.generation+1,nonce:null,grant:null,revoked:true,identityPending:null},value:undefined};
   });this.channel?.postMessage('revoked');
  });
  return reply;
 }
 private async checked():Promise<Grant>{
  const snapshot=await this.store.read(),now=this.now();
  if(snapshot.version!==1||this.options.requirePersonalChoice&&snapshot.personalDevice!==true||snapshot.identityPending!==null||snapshot.revoked||!snapshot.grant||!Number.isSafeInteger(now)||!Number.isSafeInteger(snapshot.lastWall)||now<snapshot.lastWall||now<this.lastWall)throw Error('offline-locked');
  this.key??=crypto.subtle.importKey('jwk',this.options.publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const g=await verifyGrant(snapshot.grant,await this.key,this.options.keyId,this.options.origin,this.options.manifestSha256);
  if(this.options.requirePersonalChoice&&(!snapshot.expectedSession||snapshot.expectedSession.owner!==g.user.id||snapshot.expectedSession.generation!==g.sessionGeneration))throw Error('offline-session-changed');
  if(g.browserInstance!==snapshot.browserInstance||g.generation!==snapshot.generation||g.nonce!==snapshot.nonce||now<g.issuedAt||now>=g.expiresAt||!await this.options.resourcesReady())throw Error('offline-locked');
  await this.store.update(s=>{if(JSON.stringify(s)!==JSON.stringify(snapshot))throw Error('offline-superseded');return {state:{...s,lastWall:now},value:undefined};});this.lastWall=now;return g;
 }
 async requestPermit(){
  this.ready();const request=await this.lock(async()=>{const s=await this.store.read();if(this.options.requirePersonalChoice&&s.personalDevice!==true)throw Error('offline-personal-choice-required');if(s.identityPending!==null)throw Error('offline-identity-pending');if(this.options.requirePersonalChoice&&!s.expectedSession)throw Error('offline-fresh-login-required');await this.revokeInside();return this.store.update(s=>{const state={...s,nonce:crypto.randomUUID(),lastWall:this.now()};return {state,value:{version:1,browserInstance:state.browserInstance,generation:state.generation,nonce:state.nonce,manifestSha256:this.options.manifestSha256}};});});
  // New endpoint, not an extension of strict session-v2. No caller UID/expiry.
  const response=await fetch(GRANT_PATH,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('offline-issuance-rejected');const text=new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRequestBody(response,12000));const value:unknown=JSON.parse(text);
  this.key??=crypto.subtle.importKey('jwk',this.options.publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);const g=await verifyGrant(value,await this.key,this.options.keyId,this.options.origin,this.options.manifestSha256);
  await this.lock(async()=>{const now=this.now();if(now<g.issuedAt||now>=g.expiresAt||g.nonce!==request.nonce||g.browserInstance!==request.browserInstance||g.generation!==request.generation||!await this.options.resourcesReady())throw Error('grant-claims');await this.store.update(s=>{if(s.identityPending!==null||this.options.requirePersonalChoice&&(!s.expectedSession||s.expectedSession.owner!==g.user.id||s.expectedSession.generation!==g.sessionGeneration)||s.generation!==request.generation||s.nonce!==request.nonce||s.browserInstance!==request.browserInstance||now<s.lastWall)throw Error('offline-superseded');return {state:{...s,grant:value as SignedGrant,revoked:false,lastWall:now},value:undefined};});});
  return this.restore();
 }
 async restore():Promise<AccountAccess|null>{
  if(!this.options.enabled)return null;
  return this.lock(async()=>{this.closeAccess();if((await this.store.read()).identityPending!==null)return null;try{const grant=await this.checked(),deadline=new SessionDeadline(grant.expiresAt-this.now(),()=>this.closeAccess());this.active={grant,deadline};const canAccess=()=>this.active?.grant===grant&&deadline.canAccess()&&this.now()>=this.lastWall&&this.now()>=grant.issuedAt&&this.now()<grant.expiresAt;return {user:grant.user,owner:grant.user.id,epoch:grant.generation,scope:'local-study-only' as const,canAccess,assertAccess:()=>{const ok=canAccess();if(!ok)this.closeAccess();return ok;},sessionSignal:deadline.signal};}catch{await this.revokeInside();return null;}});
 }
 /** Hold the cross-tab lock through the existing workflow/journal callback.
  * The shell exposes no profile/recording/backup/exam writer to this access. */
 async local<T>(owner:string,kind:'attempt'|'checkin'|'read',run:()=>Promise<T>):Promise<T>{return this.lock(async()=>{try{const grant=await this.checked();if(!['attempt','checkin','read'].includes(kind)||grant.user.id!==owner||!this.active||this.active.grant.generation!==grant.generation||!this.active.deadline.canAccess())throw Error('offline-scope');return await run();}catch(error){await this.revokeInside();throw error;}});}
 /** The standalone text page also works online without an offline permit.
  * Keep a fresh remote proof and the captured UI lease current through the
  * same lock used by identity changes; local scope cannot call this path. */
 async onlineLocal<T>(access:AccountAccess,kind:'attempt'|'checkin'|'read',run:()=>Promise<T>):Promise<T>{return this.lock(async()=>{
  if(access.scope!=='remote'||!access.owner||!access.assertAccess()||!['attempt','checkin','read'].includes(kind))throw Error('online-locked');
  const before=await this.store.read();if(before.identityPending!==null&&!this.onlineRecovered||before.expectedSession&&before.expectedSession.owner!==access.owner)throw Error('online-identity-pending');
  const remote=await this.remoteAccess(access.owner,before.expectedSession?.generation);
  try{const after=await this.store.read();if(!remote?.assertAccess()||!access.assertAccess()||access.sessionSignal?.aborted||after.generation!==before.generation||(after.identityPending?.ticket??null)!==(before.identityPending?.ticket??null))throw Error('online-superseded');return await run();}
  finally{for(const d of this.remoteDeadlines)d.close();this.remoteDeadlines.clear();}
 });}
 private async remoteAccess(owner:string,expectedGeneration=this.active?.grant.sessionGeneration):Promise<AccountAccess|null>{
  this.ready();const start=monotonicNow();let response:Response;try{response=await fetch('/api/auth/session',{credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'X-Lantern-Session-Proof':'2'},signal:AbortSignal.timeout(15000)});}catch{return null;}
  let proof;try{proof=response.status===200?readSessionProof(JSON.parse(new TextDecoder().decode(await readBoundedRequestBody(response,16384))),'http',monotonicNow()-start):null;}catch{proof=null;}
  if(!proof||proof.user.id!==owner||expectedGeneration!==undefined&&response.headers.get('X-Lantern-Offline-Session-Generation')!==expectedGeneration){await this.revokeInside();setAuthResultHold(true);return null;}
  const deadline=new SessionDeadline(proof.validForMs,()=>{});this.remoteDeadlines.add(deadline);return {user:proof.user,owner,epoch:this.active?.grant.generation??0,scope:'remote',canAccess:deadline.canAccess,assertAccess:deadline.assertAccess,sessionSignal:deadline.signal};
 }
 /** Online sync also shares the persistent identity lock. It does not need
  * or create an offline grant and always obtains a new real session proof. */
 async onlineSyncOnce(owner:string,upload=true):Promise<boolean>{return this.lock(async()=>{
  const s=await this.store.read();if(s.identityPending!==null&&!this.onlineRecovered)return false;
  if(s.expectedSession&&s.expectedSession.owner!==owner)return false;
  const access=await this.remoteAccess(owner,s.expectedSession?.generation);if(!access)return false;
  return this.runSync(access,upload,s.expectedSession?.generation);
 });}
 private async runSync(access:AccountAccess,upload:boolean,expectedGeneration?:string){
  let rejected=false;
  const ok=await new Promise<boolean>(resolve=>{let stop:(()=>void)|undefined;let timer:ReturnType<typeof setTimeout>;let done=false;
   const finish=(value:boolean)=>{if(done)return;done=true;clearTimeout(timer);stop?.();resolve(value);};
   timer=setTimeout(()=>finish(false),20000);
   stop=startWebPracticeSync(access,finish,()=>{rejected=true;this.closeAccess();finish(false);},upload,expectedGeneration);
   if(!stop)finish(false);
  });
  for(const d of this.remoteDeadlines)d.close();this.remoteDeadlines.clear();
  if(rejected)await this.revokeInside();return ok;
 }
 /** A bounded pass holds the same persistent-generation lock as identity
  * mutations. Existing sync retains its own owner, raw-op and ACK barriers.
  * A concurrent logout waits for this pass, durably revokes, then dispatches. */
 async syncOnce(owner:string):Promise<boolean>{return this.lock(async()=>{
  try{const g=await this.checked();if(g.user.id!==owner)throw Error('offline-owner');}catch{await this.revokeInside();return false;}
  const access=await this.remoteAccess(owner);if(!access)return false;
  return this.runSync(access,true,this.active?.grant.sessionGeneration);
 });}
 /** NativeAccountController retains local fallback, deadline and owner barriers. */
 transport(base:NativeAuthTransport=createWebAuthTransport()):NativeAuthTransport{
  return {request:async(action,body,signal,version)=>{
   if(action==='local-session'){const access=await this.restore();return access&&this.active?{status:200,body:{user:access.user,local:{scope:'local-study-only',generation:this.active.grant.generation,validForMs:this.active.grant.expiresAt-this.now()}}}:{status:404,body:{}};}
   const pending=(await this.store.read()).identityPending!==null;
   const mutation=action!=='session'&&action!=='providers'&&action!=='phone-status';
   const reply=mutation&&pending&&action==='login'?await this.recoverOnlineLogin(()=>base.request(action,body,signal,version)):mutation?await this.beforeIdentityMutation(()=>base.request(action,body,signal,version),reply=>knownIdentitySettlement(action,reply,body),action):await base.request(action,body,signal,version);
   if((action==='login'||action==='register')&&!pending&&knownIdentitySettlement(action,reply,body)){
    const user=parseProductIdentity(reply.body.user),generation=webOfflineSessionGeneration(reply),state=await this.store.read();
    if(user&&generation)this.loginRecovery={ticket:null,localGeneration:state.generation,userId:user.id,sessionGeneration:generation,verified:false};
   }
   if(action==='session'&&this.loginRecovery){
    const recovery=this.loginRecovery,user=parseProductIdentity(reply.body.user);
    recovery.verified=reply.status===200&&reply.version===2&&user?.id===recovery.userId&&webOfflineSessionGeneration(reply)===recovery.sessionGeneration;
    if(reply.status===200&&!recovery.verified)return {status:403,body:{code:'offline-session-changed'}};
    if(recovery.verified)await this.lock(async()=>{this.closeAccess();await this.store.update(s=>{
     if(s.generation!==recovery.localGeneration||(s.identityPending?.ticket??null)!==recovery.ticket)throw Error('offline-identity-superseded');
     return {state:{...s,generation:s.generation+1,nonce:null,grant:null,revoked:true,expectedSession:{owner:recovery.userId,generation:recovery.sessionGeneration},identityPending:null,
      ...recovery.ticket?{identityHistory:[...(s.identityHistory??[]),{ticket:recovery.ticket,action:s.identityPending?.action??'unknown',reason:'superseded-by-explicit-login'}]}:{}},value:undefined};
    });this.loginRecovery=null;this.onlineRecovered=true;this.channel?.postMessage('revoked');});
   }
   if(action==='session'&&reply.status===200&&reply.version===2){
    const user=parseProductIdentity(reply.body.user),generation=webOfflineSessionGeneration(reply);
    if(user&&generation)await this.lock(()=>this.store.update(s=>({state:s.identityPending===null&&!s.expectedSession?{...s,expectedSession:{owner:user.id,generation}}:s,value:undefined})));
   }
   if(action==='session'&&reply.status===200){
    const state=await this.store.read(),user=parseProductIdentity(reply.body.user),generation=webOfflineSessionGeneration(reply);
    if(this.options.requirePersonalChoice&&state.expectedSession&&(user?.id!==state.expectedSession.owner||generation!==state.expectedSession.generation)){
     await this.lock(async()=>{await this.revokeInside();await this.store.update(s=>({state:{...s,expectedSession:null,identityPending:s.identityPending??{ticket:crypto.randomUUID(),action:'session-changed'}},value:undefined}));});this.onlineRecovered=false;return {status:401,body:{code:'unauthenticated'}};
    }
   }
   if(action==='session'&&this.active){const user=reply.body.user as {id?:string}|undefined;if(reply.status===401||reply.status===403||reply.status===200&&(user?.id!==this.active.grant.user.id||this.options.requirePersonalChoice&&webOfflineSessionGeneration(reply)!==this.active.grant.sessionGeneration))await this.revoke();}
   return reply;
  },isLocalActive:(owner,generation)=>!!this.active&&this.active.grant.user.id===owner&&this.active.grant.generation===generation&&this.active.deadline.canAccess(),cancelAll:()=>base.cancelAll(),dispose:()=>{base.dispose();}};
 }
 async dispose(){this.disposed=true;this.closeAccess();this.channel?.close();this.channel=null;await this.store.close();}
}

/** Only explicit successful replies from the existing Web identity protocol
 * settle automatically. Other outcomes stay pending until an eventual real
 * operation-reconciliation adapter is supplied; a session probe is not it. */
function knownIdentitySettlement(action:NativeAuthAction,reply:NativeAuthReply,body?:NativeAuthBody):boolean{
 if(reply.status!==200)return false;
 const keys=Object.keys(reply.body).sort().join(',');
 if(action==='logout')return keys==='ok'&&reply.body.ok===true;
 if(action==='login'||action==='register')return keys==='capabilities,user'&&!!parseProductIdentity(reply.body.user)&&!!parseProductCapabilities(reply.body.capabilities);
 if(action==='closure-confirm')return keys==='caseId,status'&&reply.body.status==='identity-confirmed'&&validClosureConfirmation(body)&&reply.body.caseId===body.caseId;
 return false;
}
