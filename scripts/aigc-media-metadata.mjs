import {createHash} from 'node:crypto';

export const AIGC_FIELDS=Object.freeze(['Label','ContentProducer','ProduceID','ReservedCode1','ContentPropagator','PropagateID','ReservedCode2']);
const sha=b=>createHash('sha256').update(b).digest('hex');
const check=(ok,message)=>{if(!ok)throw Error('AIGC metadata: '+message);};
export function validateAigc(value){
  check(value&&Object.keys(value).sort().join(',')===[...AIGC_FIELDS].sort().join(','),'exact seven fields required');
  check(AIGC_FIELDS.every(k=>typeof value[k]==='string'&&value[k].length<=2048&&!/[\u0000-\u001f]/.test(value[k])),'invalid field');
  check(value.Label==='1','only positively identified AI content');
  check(['ContentProducer','ProduceID','ContentPropagator','PropagateID'].every(k=>value[k].length>0),'missing producer/distribution identity');
  return Object.fromEntries(AIGC_FIELDS.map(k=>[k,value[k]]));
}
const json=v=>JSON.stringify(validateAigc(v));
function synchsafe(n){check(Number.isSafeInteger(n)&&n>=0&&n<0x10000000,'ID3 size');return Buffer.from([n>>>21&127,n>>>14&127,n>>>7&127,n&127]);}
function fromSynchsafe(b){check(b.length===4&&b.every(n=>n<128),'invalid ID3 size');return b[0]*2097152+b[1]*16384+b[2]*128+b[3];}
function mp3Parts(bytes){
  if(bytes.subarray(0,3).toString()!=='ID3'){
    check(bytes.length>4&&bytes[0]===255&&(bytes[1]&224)===224,'not MPEG audio');
    return {version:4,header:null,frames:[],padding:Buffer.alloc(0),audio:bytes};
  }
  const version=bytes[3];check([3,4].includes(version)&&bytes[4]===0&&bytes[5]===0,'unsupported ID3 flags/version');
  const size=fromSynchsafe(bytes.subarray(6,10)),end=10+size;check(end<=bytes.length,'truncated ID3');
  const frames=[];let at=10;
  while(at<end&&bytes[at]!==0){
    check(at+10<=end,'truncated ID3 frame');const id=bytes.subarray(at,at+4).toString();
    check(/^[A-Z0-9]{4}$/.test(id),'invalid frame id');
    const length=version===4?fromSynchsafe(bytes.subarray(at+4,at+8)):bytes.readUInt32BE(at+4);
    check(at+10+length<=end,'truncated frame body');
    frames.push({id,bytes:bytes.subarray(at,at+10+length),body:bytes.subarray(at+10,at+10+length)});at+=10+length;
  }
  check(bytes.subarray(at,end).every(n=>n===0),'invalid ID3 padding');
  return {version,header:bytes.subarray(0,10),frames,padding:bytes.subarray(at,end),audio:bytes.subarray(end)};
}
function txxx(frame){
  if(frame.id!=='TXXX'||!frame.body.length)return null;
  const encoding=frame.body[0],body=frame.body.subarray(1);
  if(encoding===3||encoding===0){const at=body.indexOf(0);return at<0?null:{description:body.subarray(0,at).toString(encoding===3?'utf8':'latin1'),value:body.subarray(at+1).toString(encoding===3?'utf8':'latin1')};}
  if(encoding===1&&body[0]===255&&body[1]===254){let at=2;while(at+1<body.length&&(body[at]!==0||body[at+1]!==0))at+=2;
    if(at+1>=body.length)return null;let value=body.subarray(at+2);if(value[0]===255&&value[1]===254)value=value.subarray(2);
    return {description:body.subarray(2,at).toString('utf16le'),value:value.toString('utf16le')};}
  return null;
}
function labelMp3(bytes,value){
  const p=mp3Parts(bytes),matches=p.frames.map(txxx).filter(v=>v?.description==='AIGC');
  check(matches.length<=1,'duplicate AIGC frame');
  if(matches.length){check(matches[0].value===value,'conflicting existing AIGC');return bytes;}
  const body=p.version===4?Buffer.concat([Buffer.from([3]),Buffer.from('AIGC\0'+value)]):
    Buffer.concat([Buffer.from([1,255,254]),Buffer.from('AIGC','utf16le'),Buffer.from([0,0,255,254]),Buffer.from(value,'utf16le')]);
  const head=Buffer.alloc(10);head.write('TXXX');if(p.version===4)synchsafe(body.length).copy(head,4);else head.writeUInt32BE(body.length,4);
  const data=Buffer.concat([...p.frames.map(f=>f.bytes),head,body,p.padding]);
  const header=Buffer.from(p.header??Buffer.from([73,68,51,4,0,0,0,0,0,0]));synchsafe(data.length).copy(header,6);
  return Buffer.concat([header,data,p.audio]);
}
function wavParts(bytes){
  check(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WAVE'&&bytes.readUInt32LE(4)+8===bytes.length,'invalid RIFF/WAVE');
  const chunks=[];for(let at=12;at<bytes.length;){check(at+8<=bytes.length,'truncated RIFF chunk');const size=bytes.readUInt32LE(at+4),end=at+8+size+(size%2);check(end<=bytes.length,'truncated RIFF data');chunks.push({id:bytes.toString('ascii',at,at+4),bytes:bytes.subarray(at,end),data:bytes.subarray(at+8,at+8+size)});at=end;}
  check(chunks.some(c=>c.id==='fmt ')&&chunks.some(c=>c.id==='data'),'missing WAV audio');return chunks;
}
function labelWav(bytes,value){const chunks=wavParts(bytes),matches=chunks.filter(c=>c.id==='AIGC');check(matches.length<=1,'duplicate RIFF AIGC');if(matches.length){check(matches[0].data.toString('utf8')===value,'conflicting existing AIGC');return bytes;}
  const body=Buffer.from(value),chunk=Buffer.alloc(8+body.length+body.length%2);chunk.write('AIGC');chunk.writeUInt32LE(body.length,4);body.copy(chunk,8);
  const result=Buffer.concat([bytes,chunk]);result.writeUInt32LE(result.length-8,4);return result;}
const crcTable=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc(bytes){let value=0xffffffff;for(const byte of bytes)value=crcTable[(value^byte)&255]^(value>>>8);return (value^0xffffffff)>>>0;}
const PNG=Buffer.from([137,80,78,71,13,10,26,10]),XMP='XML:com.adobe.xmp';
function pngParts(bytes){check(bytes.subarray(0,8).equals(PNG),'not PNG');const chunks=[];for(let at=8;at<bytes.length;){check(at+12<=bytes.length,'truncated PNG');const size=bytes.readUInt32BE(at),end=at+12+size;check(end<=bytes.length,'truncated PNG chunk');const id=bytes.toString('ascii',at+4,at+8),data=bytes.subarray(at+8,end-4);check(crc(bytes.subarray(at+4,end-4))===bytes.readUInt32BE(end-4),'PNG CRC');chunks.push({id,data,bytes:bytes.subarray(at,end)});at=end;}
  check(chunks[0]?.id==='IHDR'&&chunks.at(-1)?.id==='IEND','PNG structure');return chunks;}
function pngChunk(id,data){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(id,4);data.copy(b,8);b.writeUInt32BE(crc(b.subarray(4,-4)),b.length-4);return b;}
function xmpText(chunk){if(chunk.id!=='iTXt')return null;const at=chunk.data.indexOf(0);if(at<0||chunk.data.subarray(0,at).toString()!==XMP)return null;
  check(chunk.data[at+1]===0&&chunk.data[at+2]===0,'compressed XMP unsupported');let next=chunk.data.indexOf(0,at+3);check(next>=0,'XMP language');next=chunk.data.indexOf(0,next+1);check(next>=0,'XMP translated name');return {prefix:chunk.data.subarray(0,next+1),xml:chunk.data.subarray(next+1).toString('utf8')};}
const escapeXml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
function aigcDescription(value){return '<rdf:Description rdf:about="" xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/" TC260:AIGC="'+escapeXml(value)+'"/>';}
function xmpPacket(addition){return '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+addition+'</rdf:RDF></x:xmpmeta>';}
function labelPng(bytes,value){const chunks=pngParts(bytes),matches=chunks.map((c,i)=>({xmp:xmpText(c),i})).filter(v=>v.xmp);check(matches.length<=1,'multiple XMP packets');
  const addition=aigcDescription(value);
  if(matches.length){const {xmp,i}=matches[0];if(xmp.xml.includes('TC260:AIGC="'+escapeXml(value)+'"')&&xmp.xml.includes('xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/"'))return bytes;
    check(!/(?:TC260:AIGC|http:\/\/www\.tc260\.org\.cn\/ns\/AIGC\/1\.0\/)/.test(xmp.xml),'existing AIGC XMP requires explicit verification');
    check((xmp.xml.match(/<\/rdf:RDF>/g)||[]).length===1,'unsupported XMP RDF');chunks[i]={bytes:pngChunk('iTXt',Buffer.concat([xmp.prefix,Buffer.from(xmp.xml.replace('</rdf:RDF>',addition+'</rdf:RDF>'))]))};
  }else{const xml=xmpPacket(addition);chunks.splice(chunks.length-1,0,{bytes:pngChunk('iTXt',Buffer.concat([Buffer.from(XMP+'\0'),Buffer.from([0,0,0,0]),Buffer.from(xml)]))});}
  return Buffer.concat([PNG,...chunks.map(c=>c.bytes)]);}

// Only the simple, static VP8 files in the scene inventory and this writer's
// exact extended output are supported. Reject unknown metadata, never drop it.
// https://developers.google.com/speed/webp/docs/riff_container
function riffWebP(chunks){
  const body=Buffer.concat([Buffer.from('WEBP'),...chunks]);
  const header=Buffer.alloc(8);
  header.write('RIFF');header.writeUInt32LE(body.length,4);
  return Buffer.concat([header,body]);
}
function webpChunk(id,data){
  const bytes=Buffer.alloc(8+data.length+(data.length&1));
  bytes.write(id);bytes.writeUInt32LE(data.length,4);data.copy(bytes,8);
  return bytes;
}
function webpFrame(bytes){
  check(bytes.length>=12&&bytes.toString('latin1',0,4)==='RIFF'&&bytes.toString('latin1',8,12)==='WEBP'
    &&bytes.readUInt32LE(4)===bytes.length-8,'WebP RIFF header');
  const chunks=[];
  for(let at=12;at<bytes.length;){
    check(at+8<=bytes.length&&chunks.length<3,'WebP unexpected or truncated chunk');
    const size=bytes.readUInt32LE(at+4),end=at+8+size,next=end+(size&1);
    check(next<=bytes.length&&(end===next||bytes[end]===0),'WebP chunk length or padding');
    chunks.push({id:bytes.toString('latin1',at,at+4),raw:bytes.subarray(at,next),data:bytes.subarray(at+8,end)});
    at=next;
  }
  const ids=chunks.map(c=>c.id).join('/');
  check(ids==='VP8 '||ids==='VP8X/VP8 /XMP ','WebP simple VP8 or labelled VP8 only');
  const frame=chunks[chunks.length===1?0:1],d=frame.data;
  check(d.length>10&&(d[0]&1)===0&&d.subarray(3,6).toString('hex')==='9d012a','WebP VP8 key frame');
  const width=d.readUInt16LE(6),height=d.readUInt16LE(8);
  check(width&&height&&width<=0x3fff&&height<=0x3fff,'WebP dimensions or scaling');
  const header=Buffer.alloc(10);
  header[0]=4; // XMP flag only, no animation, alpha, EXIF or colour profile.
  header.writeUIntLE(width-1,4,3);header.writeUIntLE(height-1,7,3);
  if(chunks.length===3)check(chunks[0].data.equals(header),'WebP VP8X flags or dimensions');
  return {header,frame:frame.raw,packet:chunks[2]?.data};
}
function labelWebP(bytes,value){
  const {header,frame,packet}=webpFrame(bytes);
  const xml=Buffer.from(xmpPacket(aigcDescription(value)));
  if(packet)check(packet.equals(xml),'conflicting existing WebP XMP');
  const output=packet?bytes:riffWebP([webpChunk('VP8X',header),frame,webpChunk('XMP ',xml)]);
  check(webpFrame(output).frame.equals(frame),'WebP frame changed');
  return {output,original:packet?riffWebP([frame]):bytes,invariants:{nonXmpChunksSha256:sha(frame)}};
}

/** The original remains the approval identity. No decoder, resampler or image
 * encoder is used. A preserved caBX chunk is not a claim of C2PA validity. */
export function labelAiMedia(bytes,mime,metadata){
  check(Buffer.isBuffer(bytes),'Buffer required');const value=json(metadata);
  let output,invariants,original=bytes;
  if(mime==='audio/mpeg'){output=labelMp3(bytes,value);const before=mp3Parts(bytes),after=mp3Parts(output);check(before.audio.equals(after.audio),'MPEG payload changed');invariants={mpegPayloadSha256:sha(before.audio)};}
  else if(mime==='audio/wav'){output=labelWav(bytes,value);const before=wavParts(bytes).filter(c=>c.id!=='AIGC'),after=wavParts(output).filter(c=>c.id!=='AIGC');check(Buffer.concat(before.map(c=>c.bytes)).equals(Buffer.concat(after.map(c=>c.bytes))),'WAV chunks changed');invariants={nonAigcChunksSha256:sha(Buffer.concat(before.map(c=>c.bytes)))};}
  else if(mime==='image/png'){output=labelPng(bytes,value);const before=pngParts(bytes),after=pngParts(output),stable=chunks=>Buffer.concat(chunks.filter(c=>!xmpText(c)).map(c=>c.bytes));check(stable(before).equals(stable(after)),'non-XMP PNG chunks changed');invariants={nonXmpChunksSha256:sha(stable(before)),c2paChunksPreserved:true,c2paSignatureRevalidated:false};}
  else if(mime==='image/webp')({output,invariants,original}=labelWebP(bytes,value));
  else throw Error('AIGC metadata: unsupported MIME '+mime);
  return {bytes:output,receipt:{originalSha256:sha(original),originalBytes:original.length,sha256:sha(output),bytes:output.length,mime,metadata:validateAigc(metadata),invariants}};
}

export function verifyAiMediaDerivation(bytes,receipt){
  check(bytes.length===receipt.bytes&&sha(bytes)===receipt.sha256,'derived bytes differ');
  const result=labelAiMedia(bytes,receipt.mime,receipt.metadata);
  check(result.bytes.equals(bytes),'missing explicit file metadata');
  if(receipt.mime==='image/webp')check(receipt.originalSha256===result.receipt.originalSha256&&receipt.originalBytes===result.receipt.originalBytes,'WebP source identity differs');
  check(JSON.stringify(result.receipt.invariants)===JSON.stringify(receipt.invariants),'derived payload invariant differs');
  return true;
}
