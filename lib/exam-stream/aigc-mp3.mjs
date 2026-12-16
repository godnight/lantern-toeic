// Bounded ID3-only transform. MPEG bytes are streamed verbatim, never decoded.
export const MAX_ID3_BYTES=1024*1024;
const FIELDS=['Label','ContentProducer','ProduceID','ReservedCode1','ContentPropagator','PropagateID','ReservedCode2'];
const check=(ok,message)=>{if(!ok)throw new Error('AIGC MP3: '+message);};
const abort=signal=>{if(signal?.aborted)throw signal.reason??new Error('Cancelled');};
const utf8=new TextEncoder(),decode=(bytes,encoding='utf-8')=>new TextDecoder(encoding,{fatal:true}).decode(bytes);
const ascii=bytes=>Array.from(bytes,b=>String.fromCharCode(b)).join('');
const join=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
const safeSize=bytes=>{check(bytes.length===4&&bytes.every(n=>n<128),'invalid ID3 size');return bytes[0]*2097152+bytes[1]*16384+bytes[2]*128+bytes[3];};
const sizeBytes=n=>{check(Number.isSafeInteger(n)&&n>=0&&n<0x10000000,'ID3 size');return new Uint8Array([n>>>21&127,n>>>14&127,n>>>7&127,n&127]);};
const u32=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0);
export function validateAigc(value){
  check(value&&typeof value==='object'&&Object.keys(value).sort().join(',')===[...FIELDS].sort().join(','),'exact seven fields required');
  check(FIELDS.every(k=>typeof value[k]==='string'&&value[k].length<=2048&&!/[\u0000-\u001f]/.test(value[k])),'invalid field');
  check(value.Label==='1'&&['ContentProducer','ProduceID','ContentPropagator','PropagateID'].every(k=>value[k].length>0),'missing AI identity');
  return Object.fromEntries(FIELDS.map(k=>[k,value[k]]));
}
function utf16(text){const out=new Uint8Array(text.length*2),view=new DataView(out.buffer);for(let i=0;i<text.length;i++)view.setUint16(i*2,text.charCodeAt(i),true);return out;}
function txxx(frame){
  if(frame.id!=='TXXX')return null;check(frame.body.length>0,'empty TXXX frame');
  const encoding=frame.body[0],body=frame.body.subarray(1);
  if(encoding===3||encoding===0){const at=body.indexOf(0);return at<0?null:{description:encoding===3?decode(body.subarray(0,at)):ascii(body.subarray(0,at)),value:encoding===3?decode(body.subarray(at+1)):ascii(body.subarray(at+1))};}
  if(encoding===1&&body[0]===255&&body[1]===254){let at=2;while(at+1<body.length&&(body[at]!==0||body[at+1]!==0))at+=2;
    if(at+1>=body.length)return null;let value=body.subarray(at+2);if(value[0]===255&&value[1]===254)value=value.subarray(2);
    return {description:decode(body.subarray(2,at),'utf-16le'),value:decode(value,'utf-16le')};}
  throw new Error('AIGC MP3: unsupported TXXX encoding');
}
async function prefix(chunks,signal){
  const iterator=chunks[Symbol.asyncIterator]();let pending=new Uint8Array(0),ended=false;
  async function take(n){const out=new Uint8Array(n);let used=0;while(used<n){abort(signal);
    if(!pending.length){const next=await iterator.next();if(next.done){ended=true;break;}check(next.value instanceof Uint8Array,'byte chunks required');pending=next.value;if(!pending.length)continue;}
    const count=Math.min(n-used,pending.length);out.set(pending.subarray(0,count),used);pending=pending.subarray(count);used+=count;
  }return out.subarray(0,used);}
  async function* rest(){try{if(pending.length){abort(signal);yield pending;}while(!ended){abort(signal);const next=await iterator.next();if(next.done){ended=true;break;}check(next.value instanceof Uint8Array,'byte chunks required');yield next.value;}}finally{await iterator.return?.();}}
  try{
    const header=await take(10);
    if(ascii(header.subarray(0,3))!=='ID3'){check(header.length>4&&header[0]===255&&(header[1]&224)===224,'not MPEG audio');return {version:4,header:null,frames:[],padding:new Uint8Array(0),audioPrefix:header,rest,close:()=>iterator.return?.()};}
    check(header.length===10&&[3,4].includes(header[3])&&header[4]===0&&header[5]===0,'unsupported ID3 flags/version');
    const size=safeSize(header.subarray(6));check(size<=MAX_ID3_BYTES,'ID3 tag exceeds bounded limit');
    const tag=await take(size);check(tag.length===size,'truncated ID3');const frames=[];let at=0;
    while(at<tag.length&&tag[at]!==0){check(at+10<=tag.length,'truncated ID3 frame');const id=ascii(tag.subarray(at,at+4));check(/^[A-Z0-9]{4}$/.test(id),'invalid frame id');
      const length=header[3]===4?safeSize(tag.subarray(at+4,at+8)):u32(tag.subarray(at+4,at+8));check(at+10+length<=tag.length,'truncated frame body');
      frames.push({id,bytes:tag.subarray(at,at+10+length),body:tag.subarray(at+10,at+10+length)});at+=10+length;
    }
    const padding=tag.subarray(at);check(padding.every(n=>n===0),'invalid ID3 padding');
    return {version:header[3],header,frames,padding,audioPrefix:new Uint8Array(0),rest,close:()=>iterator.return?.()};
  }catch(error){await iterator.return?.();throw error;}
}
export async function hasMp3Aigc(chunks,{signal}={}){
  const p=await prefix(chunks,signal);try{return p.frames.some(frame=>txxx(frame)?.description==='AIGC');}finally{await p.close();}
}
export async function* transformMp3Chunks(chunks,metadata,{mode='label',dropEmptyId3=false,signal}={}){
  const value=JSON.stringify(validateAigc(metadata));check(['label','unlabel'].includes(mode),'invalid mode');abort(signal);
  const p=await prefix(chunks,signal);
  try{
    const matches=p.frames.map((frame,index)=>({frame,index,value:txxx(frame)})).filter(row=>row.value?.description==='AIGC');
    check(matches.length<=1,'duplicate AIGC frame');
    if(matches.length){check(matches[0].value.value===value,'conflicting existing AIGC');check(matches[0].frame.bytes[8]===0&&matches[0].frame.bytes[9]===0,'unsupported AIGC frame flags');}
    if(mode==='label'&&matches.length){abort(signal);yield p.header;for(const frame of p.frames){abort(signal);yield frame.bytes;}if(p.padding.length){abort(signal);yield p.padding;}}
    else{
      let frames;
      if(mode==='unlabel'){
        check(matches.length===1,'missing AIGC frame');const selected=matches[0];check(selected.frame.bytes[8]===0&&selected.frame.bytes[9]===0,'unsupported AIGC frame flags');
        frames=p.frames.filter((_,i)=>i!==selected.index).map(f=>f.bytes);
      }else{
        const body=p.version===4?join([new Uint8Array([3]),utf8.encode('AIGC\0'+value)]):join([new Uint8Array([1,255,254]),utf16('AIGC'),new Uint8Array([0,0,255,254]),utf16(value)]);
        const head=new Uint8Array(10);head.set(utf8.encode('TXXX'));if(p.version===4)head.set(sizeBytes(body.length),4);else new DataView(head.buffer).setUint32(4,body.length);
        frames=[...p.frames.map(f=>f.bytes),head,body];
      }
      const bytes=frames.reduce((n,f)=>n+f.length,0)+p.padding.length;check(bytes<=MAX_ID3_BYTES,'ID3 tag exceeds bounded limit');
      if(mode==='unlabel'&&dropEmptyId3)check(bytes===0,'cannot remove a nonempty original ID3 tag');
      else{const header=p.header?p.header.slice():new Uint8Array([73,68,51,4,0,0,0,0,0,0]);header.set(sizeBytes(bytes),6);abort(signal);yield header;}
      for(const frame of frames){abort(signal);yield frame;}if(p.padding.length){abort(signal);yield p.padding;}
    }
    if(p.audioPrefix.length){abort(signal);yield p.audioPrefix;}
    for await(const chunk of p.rest()){abort(signal);yield chunk;}
  }finally{await p.close();}
}
