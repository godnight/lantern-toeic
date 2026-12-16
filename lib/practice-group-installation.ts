export async function groupInstallationId(){

 return new Promise<string>((resolve,reject)=>{
  // The installation identifier is outside user workflow backups. A single read/write
  // transaction serializes first use by multiple tabs, including browsers without Web Locks.
  const open=indexedDB.open('lantern-group-installation-v1',1);
  open.onupgradeneeded=()=>open.result.createObjectStore('installation');
  open.onerror=()=>reject(Error('无法读取本机接续身份。'));
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('installation','readwrite'),store=tx.objectStore('installation');
   let id:string|undefined;
   const read=store.get('id');
   read.onsuccess=()=>{const existing:unknown=read.result;
    if(existing===undefined){id=crypto.randomUUID();store.add(id,'id');}
    else if(typeof existing==='string'&&/^[a-f0-9-]{36}$/i.test(existing))id=existing;
    else tx.abort();
   };
   tx.oncomplete=()=>{db.close();if(id)resolve(id);else reject(Error('设备身份尚未保存。'));};
   tx.onabort=tx.onerror=()=>{db.close();reject(Error('无法保存本机接续身份。'));};
  };
 });
}
