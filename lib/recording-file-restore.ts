import {NATIVE_MEDIA_MAX_BYTES} from './native-speaking-media';
import type {Recording} from './study-model';

export class MissingRecordingAudioError extends Error {}

export function recordingRestoreMessage(error:unknown):string {
 if(error instanceof DOMException){
  if(error.name==='QuotaExceededError')return '本机存储空间不足，原音频未写入。请保留文件，腾出空间后重试。';
  if(error.name==='NotReadableError')return '无法读取所选文件，请保留原文件并重新选择。';
  return '本机音频读写未完成。原记录与练习时间保留，请重新读取后重试。';
 }
 return error instanceof Error?error.message:'恢复未完成，请保留原文件后重试。';
}

function format(mime:string) {
 const base=mime.split(';',1)[0].trim().toLowerCase();
 if(['audio/wav','audio/wave','audio/x-wav','audio/vnd.wave'].includes(base))return 'wav';
 if(['audio/mp4','audio/m4a','audio/x-m4a'].includes(base))return 'm4a';
 if(base==='audio/webm')return 'webm';
 if(base==='audio/ogg'||base==='application/ogg')return 'ogg';
 return undefined;
}

export function recordingDownloadName(recording:Recording) {
 const stamp=recording.createdAt.replace(/[^\dTZ]/g,'-');
 const id=recording.id.replace(/[^a-zA-Z0-9_-]/g,'_');
 return `speaking-${stamp}-${id}.${format(recording.mime)||'audio'}`;
}

/** Old downloads have a generic filename and sometimes no declared MIME. Use
 * the target metadata and actual container bytes; the learner identifies the speech. */
export async function checkRecordingFile(file:Blob,recording:Recording):Promise<Blob>{
 if(!file.size||file.size>NATIVE_MEDIA_MAX_BYTES)throw Error('请选择非空且不超过 12 MB 的原音频');
 const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
 const headerSize=bytes.length===12?new DataView(bytes.buffer):null;
 const text=(start:number,value:string)=>[...value].every((c,i)=>bytes[start+i]===c.charCodeAt(0));
 const actual=headerSize&&file.size>=44&&text(0,'RIFF')&&text(8,'WAVE')&&headerSize.getUint32(4,true)<=file.size-8?'wav':
  headerSize&&text(4,'ftyp')&&headerSize.getUint32(0)>=16&&headerSize.getUint32(0)<=file.size?'m4a':
  bytes.length===12&&bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3?'webm':file.size>=27&&text(0,'OggS')?'ogg':undefined;
 const declared=file.type.split(';',1)[0].trim().toLowerCase();
 if(!actual||actual!==format(recording.mime)||(declared&&declared!=='application/octet-stream'&&format(declared)!==actual)){
  throw Error('文件格式与这条录音不符，请选择原音频');
 }
 return file.slice(0,file.size,recording.mime);
}

export type RestoreOriginalResult='restored'|'identical';
type Guard=()=>void;

/** The first completed writer owns the original. Compare a concurrent winner
 * outside the transaction, without replacing it or keeping IDB alive for Blob I/O. */
export async function restoreMissingAudio(open:()=>Promise<IDBDatabase>,key:string,blob:Blob,signal:AbortSignal,guard:Guard):Promise<RestoreOriginalResult>{
 const check=()=>{if(signal.aborted)throw new DOMException('已取消恢复','AbortError');guard();};
 check();
 const db=await open();
 let existing:Blob|undefined;
 try {
  check();
  existing=await new Promise<Blob|undefined>((resolve,reject)=>{
   const tx=db.transaction('audio','readwrite');
   const store=tx.objectStore('audio');
   let winner:Blob|undefined;
   let reason:unknown;
   const abort=()=>{try{tx.abort();}catch{/* the completion handler owns the outcome */}};
   signal.addEventListener('abort',abort,{once:true});
   const cleanup=()=>signal.removeEventListener('abort',abort);
   tx.oncomplete=()=>{cleanup();resolve(winner);};
   tx.onabort=()=>{cleanup();reject(reason||tx.error||Error('原音频未写入，请保留文件后重试'));};
   // Request errors keep the default IDB abort behavior.
   tx.onerror=()=>{reason??=tx.error;};
   const found=store.get(key);
   found.onsuccess=()=>{
    try{
     check();
     if(found.result!==undefined){
      if(!(found.result instanceof Blob))throw Error('现有原音频无法核对，已保留原件');
      winner=found.result;
     }else{
      const add=store.add(blob,key);
      add.onsuccess=()=>{try{check();}catch(e){reason=e;abort();}};
     }
    }catch(e){reason=e;abort();}
   };
  });
 }finally{db.close();}
 check();
 if(existing===undefined)return 'restored';
 if(existing.size===blob.size){
  const [a,b]=await Promise.all([existing.arrayBuffer(),blob.arrayBuffer()]);
  check();
  const right=new Uint8Array(b);
  if(new Uint8Array(a).every((value,i)=>value===right[i]))return 'identical';
 }
 throw Error('这条记录已有不同的原音频，已保留原件');
}
