import type {SignedGrant} from './grant';
export type IdentityPending={ticket:string;action?:string};
export type Fence={version:1;identityPending:IdentityPending|null;personalDevice?:boolean;expectedSession?:{owner:string;generation:string}|null;identityHistory?:Array<{ticket:string;action:string;reason:string}>;browserInstance:string;generation:number;nonce:string|null;grant:SignedGrant|null;lastWall:number;revoked:boolean};
/** Separate private IDB, never CacheStorage or the static shell. All writers
 * also share the Web Lock so a durable revoke precedes account dispatch. */
export class OfflineFenceStore{
 private database:Promise<IDBDatabase>|null=null;
 constructor(readonly name='lantern-pwa-offline-fence-v1',private factory:IDBFactory=indexedDB){}
 private open(){return this.database??=new Promise<IDBDatabase>((resolve,reject)=>{const r=this.factory.open(this.name,1);r.onupgradeneeded=()=>r.result.createObjectStore('fence');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
 async update<T>(change:(current:Fence)=>{state:Fence;value:T}):Promise<T>{
  const db=await this.open();return new Promise((resolve,reject)=>{const tx=db.transaction('fence','readwrite'),store=tx.objectStore('fence');let value:T,problem:unknown;
   const r=store.get('current');r.onsuccess=()=>{try{let current:Fence=r.result??{version:1,identityPending:null,personalDevice:false,browserInstance:crypto.randomUUID(),generation:0,nonce:null,grant:null,lastWall:0,revoked:true};
    // Old candidate grants predate the durable mutation marker. Never carry
    // their possibly concurrent authorization forward as a confirmed permit.
    if(!Object.hasOwn(current,'identityPending'))current={...current,identityPending:null,generation:current.generation+1,nonce:null,grant:null,revoked:true};
    const next=change(current);store.put(next.state,'current');value=next.value;}catch(e){problem=e;tx.abort();}};
   tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(problem||tx.error||Error('offline-storage-unavailable'));tx.onerror=()=>{};
  });
 }
 read(){return this.update(state=>({state,value:state}));}
 async close(){(await this.database)?.close();this.database=null;}
}
