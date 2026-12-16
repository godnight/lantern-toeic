/** Cooperative update protocol only. This module does not register a worker,
 * check a release channel, cache personal data, or enable public publication.
 * Every activity/write must acquire its lease BEFORE beginning. A legacy page
 * without this contract cannot participate and must block activation. */
export const WEB_UPDATE_PROTOCOL = 'lantern-update-v2';
export type UpdateBlocker = 'unknown'|'practice'|'exam'|'recording'|'draft'|'saving';
export type UpdateScope = {owner: string; epoch: string};
export type UpdateClient = {id: string; version: string; protocol: string};
type Lease = UpdateClient & {scope: UpdateScope; blockers: UpdateBlocker[]};
export type UpdateCandidate = {version: string; digest: string};
export type UpdateTicket = {id: string; candidate: UpdateCandidate; participants: Lease[];
  phase:'requested'|'committed'; reloadCancelled:string[];
  /** Real controller observations, including pages that declined reload. */
  consumed: string[]};
export type UpdateLedger = {schema: 2; leases: Lease[]; ticket: UpdateTicket|null};
export type UpdateStore = {transact<T>(change: (ledger: UpdateLedger) => T): Promise<T>; close(): void};
export type UpdateBridge = {
  /** Must verify the exact complete immutable bundle, public admission and
   * identity. No network result alone is treated as proof of 'latest'. */
  verifyCandidate(candidate: UpdateCandidate): Promise<boolean>;
  /** Authoritative app-window census, INCLUDING uncontrolled/legacy clients.
   * Unknown clients have no protocol and therefore fail closed. */
  clients(): Promise<UpdateClient[]>;
  /** Waiting worker must call authorizeWebUpdate on the SAME durable ledger
   * immediately before skipWaiting. A message receipt is not an activation ACK. */
  activate(ticket: UpdateTicket): Promise<void>;
};
const allowedBlockers: UpdateBlocker[] = ['unknown','practice','exam','recording','draft','saving'];
const identifier = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._:-]{1,160}$/.test(v);
const scopeEqual = (a: UpdateScope,b: UpdateScope) => a.owner === b.owner && a.epoch === b.epoch;
function requireSafe(ok: unknown, reason: string): asserts ok {if(!ok)throw Error(reason);}
function validScope(scope: UpdateScope) {return scope && identifier(scope.owner) && identifier(scope.epoch);}
function validCandidate(c: UpdateCandidate) {return c && identifier(c.version) && /^[a-f0-9]{64}$/.test(c.digest);}
function validateLedger(value: UpdateLedger) {
  requireSafe(value?.schema === 2 && Array.isArray(value.leases), 'update-ledger-invalid');
  const ids = new Set<string>();
  const validLease = (l: Lease) => l && identifier(l.id) && identifier(l.version) && l.protocol === WEB_UPDATE_PROTOCOL &&
    validScope(l.scope) && Array.isArray(l.blockers) && l.blockers.every(b => allowedBlockers.includes(b)) && new Set(l.blockers).size === l.blockers.length;
  for(const l of value.leases){requireSafe(validLease(l)&&!ids.has(l.id),'update-lease-invalid');ids.add(l.id);}
  if(value.ticket !== null){const t=value.ticket;
    requireSafe(t && identifier(t.id) && validCandidate(t.candidate) && Array.isArray(t.participants) && t.participants.length>0 &&
      t.participants.every(l=>validLease(l)&&l.blockers.length===0) && new Set(t.participants.map(l=>l.id)).size===t.participants.length &&
      ['requested','committed'].includes(t.phase) &&
      [t.consumed,t.reloadCancelled].every(list=>Array.isArray(list)&&new Set(list).size===list.length&&list.every(id=>t.participants.some(l=>l.id===id))) &&
      (t.phase==='committed'||(t.consumed.length===0&&t.reloadCancelled.length===0)), 'update-ticket-invalid');
  }
}
function matchingLease(ledger: UpdateLedger, client: UpdateClient, scope: UpdateScope) {
  const lease=ledger.leases.find(l=>l.id===client.id);
  requireSafe(lease && lease.version===client.version && scopeEqual(lease.scope,scope),'update-scope-stale');return lease;
}
function validateCensus(ledger: UpdateLedger, clients: UpdateClient[]) {
  requireSafe(Array.isArray(clients)&&clients.length>0&&new Set(clients.map(c=>c.id)).size===clients.length,'update-census-invalid');
  for(const c of clients){const l=ledger.leases.find(l=>l.id===c.id);
    requireSafe(c.protocol===WEB_UPDATE_PROTOCOL && l && l.version===c.version, 'update-client-unmanaged');
  }
  // Never expire an unconfirmed write or draft just because its tab disappeared.
  requireSafe(ledger.leases.every(l=>l.blockers.length===0),'update-activity-pending');
  // A completed controller observation does not prove its page reloaded. Only
  // a later complete census may retire an absent, explicitly idle lease.
  if(ledger.ticket===null)ledger.leases=ledger.leases.filter(l=>clients.some(c=>c.id===l.id));
}

/** No TTL, wall-clock expiry, or 'tab is gone => save succeeded' inference.
 * Only this separate protocol DB is touched; learning/auth stores are not opened. */
export async function openWebUpdateStore(factory: IDBFactory, name='lantern-web-update-v2'): Promise<UpdateStore> {
  requireSafe(name.startsWith('lantern-web-update-')&&/^[A-Za-z0-9-]{1,100}$/.test(name),'update-database-invalid');
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    let settled=false;
    const req=factory.open(name,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('coordination');
    req.onerror=()=>{settled=true;reject(req.error??Error('update-database-unavailable'));};
    req.onblocked=()=>{settled=true;reject(Error('update-database-blocked'));};
    req.onsuccess=()=>{if(settled){req.result.close();return;}settled=true;resolve(req.result);};
  });
  db.onversionchange=()=>db.close();
  return {
    transact<T>(change: (ledger: UpdateLedger)=>T): Promise<T>{return new Promise((resolve,reject)=>{
      let result:T, failure:unknown;
      const tx=db.transaction('coordination','readwrite'),store=tx.objectStore('coordination'),read=store.get('state');
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(failure??tx.error??Error('update-transaction-aborted'));
      tx.onerror=()=>{ /* onabort supplies the final transaction outcome */ };
      read.onsuccess=()=>{try{
        const ledger=(read.result??{schema:2,leases:[],ticket:null}) as UpdateLedger;validateLedger(ledger);
        result=change(ledger);
        requireSafe(!result||typeof (result as {then?:unknown}).then!=='function','update-transaction-must-be-synchronous');
        validateLedger(ledger);store.put(ledger,'state');
      }catch(error){failure=error;tx.abort();}};
    });},
    close(){db.close();}
  };
}

/** Called by the waiting worker, after verifying its own bundle and obtaining
 * a fresh client census. Authorization is durably committed before returning.
 * It is not atomic with skipWaiting: a lost reply leaves the fence in place.
 * Only real controller observations (or a separately verified recovery path)
 * can release a committed fence; cancelling reload is no longer cancellation
 * of activation. Old v1 participants are deliberately not compatible. */
export async function authorizeWebUpdate(store: UpdateStore, ticket: UpdateTicket, clients: UpdateClient[]) {
  return store.transact(ledger=>{
    requireSafe(ledger.ticket?.phase==='requested' && ledger.ticket.id===ticket.id && JSON.stringify(ledger.ticket)===JSON.stringify(ticket),'update-ticket-stale');
    validateCensus(ledger,clients);
    requireSafe(clients.length===ticket.participants.length && clients.every(c=>ticket.participants.some(l=>l.id===c.id&&l.version===c.version)), 'update-census-changed');
    for(const participant of ticket.participants)matchingLease(ledger,participant,participant.scope);
    ledger.ticket.phase='committed';
    return true;
  });
}

export function createWebUpdateCoordinator({enabled=false,store,client,scope,bridge,reload}: {
  enabled?:boolean;store:UpdateStore;client:UpdateClient;scope:UpdateScope;bridge:UpdateBridge;reload:()=>void;
}) {
  requireSafe(identifier(client.id)&&identifier(client.version)&&client.protocol===WEB_UPDATE_PROTOCOL&&validScope(scope),'update-client-invalid');
  client=Object.freeze({...client});scope=Object.freeze({...scope});
  let current={...scope},generation=0,disposed=false,reloaded=false,finishingReloads=0;
  let scopeTail:Promise<void>=Promise.resolve(),scopePending=0;
  let state:'disabled'|'idle'|'checking'|'ready'|'deferred'|'activating'|'awaiting-controller'|'failed'=enabled?'idle':'disabled';
  const live=()=>requireSafe(enabled&&!disposed&&!reloaded,'update-disabled');
  const activityAllowed=()=>{live();requireSafe(finishingReloads===0,'update-controller-finishing');requireSafe(scopePending===0,'update-scope-pending');};
  const cancelTicket=(ledger:UpdateLedger)=>{
    const t=ledger.ticket;if(!t?.participants.some(p=>p.id===client.id))return false;
    if(t.phase==='requested'){ledger.ticket=null;return false;}
    if(!t.reloadCancelled.includes(client.id))t.reloadCancelled.push(client.id);
    return true;
  };
  return {
    get state(){return state;},
    async join(){live();const before=generation,at={...current};await store.transact(ledger=>{
      requireSafe(before===generation&&!disposed,'update-scope-stale');
      requireSafe(ledger.ticket===null,'update-activation-pending');
      requireSafe(!ledger.leases.some(l=>l.id===client.id),'update-client-already-joined');
      ledger.leases.push({...client,scope:at,blockers:['unknown']});
    });},
    /** The original scope is the default token, so a late callback from the
     * previous owner cannot clear a new owner's unknown/pending state. */
    async setBlockers(blockers: UpdateBlocker[],expectedScope:UpdateScope=scope){activityAllowed();
      requireSafe(Array.isArray(blockers)&&blockers.every(b=>allowedBlockers.includes(b)),'update-blocker-invalid');
      requireSafe(validScope(expectedScope)&&scopeEqual(expectedScope,current),'update-scope-stale');
      const at={...expectedScope},before=generation;
      await store.transact(ledger=>{activityAllowed();requireSafe(before===generation,'update-scope-stale');
        requireSafe(ledger.ticket===null,'update-activation-pending');
        matchingLease(ledger,client,at).blockers=[...new Set(blockers)];
      });
      activityAllowed();requireSafe(before===generation,'update-scope-stale');
      if(before===generation&&!disposed&&state==='awaiting-controller')state='idle';
    },
    async changeScope(next:UpdateScope){live();requireSafe(validScope(next),'update-scope-invalid');
      const requested={...next};generation++;scopePending++;
      // Cancel old reload intent immediately, but only a completed durable
      // transaction changes the confirmed scope. Later scope requests start
      // from that result, including when this transaction's completion is late.
      const changing=scopeTail.then(async()=>{
        live();const old={...current};
        const committed=await store.transact(ledger=>{live();
          const pending=cancelTicket(ledger);const l=matchingLease(ledger,client,old);
          // Owner changes cannot silently erase an old owner's unfinished save.
          requireSafe(l.blockers.length===0,'update-activity-pending');l.scope={...requested};l.blockers=['unknown'];return pending;
        });
        current={...requested};
        if(!disposed&&!reloaded)state=committed?'awaiting-controller':'idle';
      }).finally(()=>{scopePending--;});
      scopeTail=changing.then(()=>{},()=>{});
      await changing;
    },
    /** Called only by an explicit user action; accepting a candidate never
     * means the channel was checked for the latest version. */
    async requestUpdate(candidate:UpdateCandidate){activityAllowed();requireSafe(validCandidate(candidate)&&candidate.version!==client.version,'update-candidate-invalid');
      candidate=Object.freeze({...candidate});
      const before=generation,at={...current};state='checking';
      try{
        requireSafe(await bridge.verifyCandidate(candidate),'update-candidate-unverified');
        const clients=await bridge.clients();
        requireSafe(before===generation&&!disposed,'update-scope-stale');
        const ticket=await store.transact(ledger=>{
          activityAllowed();requireSafe(before===generation,'update-scope-stale');matchingLease(ledger,client,at);
          requireSafe(ledger.ticket===null,'update-activation-pending');validateCensus(ledger,clients);
          requireSafe(clients.some(c=>c.id===client.id),'update-client-unmanaged');
          const created:UpdateTicket={id:crypto.randomUUID(),candidate:{...candidate},participants:clients.map(c=>structuredClone(ledger.leases.find(l=>l.id===c.id)!)),phase:'requested',reloadCancelled:[],consumed:[]};
          ledger.ticket=created;return structuredClone(created);
        });
        if(before!==generation||disposed)throw Error('update-scope-stale');
        state='activating';await bridge.activate(ticket);
        // This id is a request handle, never an activation/safe-to-write ACK.
        return ticket.id;
      }catch(error){if(before===generation&&!disposed)state=error instanceof Error&&/activity-pending|unmanaged|activation-pending|census-changed/.test(error.message)?'deferred':'failed';throw error;}
    },
    async later(){live();const before=++generation;const committed=await store.transact(cancelTicket);
      if(before===generation&&!disposed)state=committed?'awaiting-controller':'idle';
    },
    /** The integration must obtain this version from the actual current
     * controller, not an activation RPC response or a requested candidate.
     * If a later cancellation supersedes this observation, integration must
     * read the real controller again; an RPC receipt cannot replace that read. */
    async controllerChanged(version:string){if(!enabled||disposed||reloaded)return false;
      while(scopePending>0){const pending=scopeTail;await pending;}
      if(!enabled||disposed||reloaded)return false;
      const before=generation,at={...current};
      let finishesReload=false;
      try{
      const permitted=await store.transact(ledger=>{
        const t=ledger.ticket;if(!t||t.phase!=='committed'||t.candidate.version!==version||before!==generation||disposed)return null;
        const p=t.participants.find(l=>l.id===client.id);if(!p||t.consumed.includes(client.id))return null;
        const l=matchingLease(ledger,client,at);
        const shouldReload=!t.reloadCancelled.includes(client.id)&&scopeEqual(p.scope,at)&&l.blockers.length===0;
        // The durable fence can settle before this transaction's promise is
        // delivered. A queued save must not start while reload is still pending.
        if(shouldReload){finishingReloads++;finishesReload=true;}
        if(!shouldReload&&!t.reloadCancelled.includes(client.id))t.reloadCancelled.push(client.id);
        t.consumed.push(client.id);
        if(t.consumed.length===t.participants.length){
          // Keep every lease: later()/changeScope() can still cancel reload
          // between this write and delivery of the transaction's completion.
          ledger.ticket=null;
        }
        return {shouldReload,settled:ledger.ticket===null};
      });
      if(!permitted||before!==generation||disposed||reloaded)return false;
      if(!permitted.shouldReload){state=permitted.settled?'idle':'awaiting-controller';return false;}
      reloaded=true;reload();return true;
      }finally{if(finishesReload)finishingReloads--;}
    },
    async leave(){if(disposed)return;disposed=true;generation++;
      if(!enabled)return;
      await store.transact(ledger=>{const committed=cancelTicket(ledger);
        // Busy leases deliberately remain durable for explicit recovery.
        // A departed committed participant needs verified recovery; absence
        // alone is not controller confirmation and cannot clear this fence.
        if(!committed)ledger.leases=ledger.leases.filter(l=>l.id!==client.id||l.blockers.length>0);
      });
    }
  };
}
