import {gunzipSync} from 'fflate';

type Packet = readonly [number,string,number,string];
let tables: ({text:string,remaining:number}|undefined)[] | undefined;

// Only build-selected constants from the signed local bundle reach this
// decoder. It is never used for a downloaded file or personal backup.
function decodeBytes(encoded:string){
  const bytesClass=Uint8Array as typeof Uint8Array & {fromBase64?:(text:string)=>Uint8Array<ArrayBuffer>};
  if(typeof bytesClass.fromBase64==='function')return bytesClass.fromBase64(encoded);
  const binary=atob(encoded);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}
async function decode([length,encoded,,digest]: Packet) {
  const bytes=decodeBytes(encoded);
  let plain: Uint8Array<ArrayBuffer>;
  try{
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    plain=new Uint8Array(await new Response(stream).arrayBuffer());
  }catch{
    // Older WebViews can expose a partial Streams API. fflate's synchronous
    // decoder doesn't validate the gzip checksum, so verify the original pin.
    plain=new Uint8Array(gunzipSync(bytes));
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',plain));
    if(Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')!==digest)throw Error('course-table-hash');
  }
  if(plain.byteLength!==length)throw Error('course-table-size');
  return new TextDecoder('utf-8',{fatal:true}).decode(plain);
}

export async function prepareCourseTables(packets:readonly Packet[]) {
  // Never expose a partially decoded set.
  tables=await Promise.all(packets.map(async packet=>({text:await decode(packet),remaining:packet[2]})));
}

export function readCourseTable(index:number) {
  const entry=tables?.[index];
  if(!tables||!entry)throw Error('course-table-unavailable');
  // Duplicate JSON selects the same payload, not the same mutable objects.
  const value=JSON.parse(entry.text);
  if(--entry.remaining===0)tables[index]=undefined;
  return value;
}
