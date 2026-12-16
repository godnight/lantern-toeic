// Reversible export for trusted exam PNGs only. Match the publication encoder
// in scripts/aigc-media-metadata.mjs. Never rewrite source chunks (incl. caBX).
import {validateAigc} from './aigc-mp3.mjs';

const check = (ok, detail) => { if (!ok) throw Error('AIGC PNG: '+detail); };
const keyword = 'XML:com.adobe.xmp';
const prefix = new TextEncoder().encode(keyword+'\0');
const equalsAt = (bytes, start, target) => target.every((b,i)=>bytes[start+i]===b);

function xmp(metadata) {
  const value = JSON.stringify(validateAigc(metadata)).replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
  const body = new TextEncoder().encode('iTXt'+keyword+'\0\0\0\0\0'+
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
    '<rdf:Description rdf:about="" xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/" TC260:AIGC="'+
    value+'"/></rdf:RDF></x:xmpmeta>');
  const chunk = new Uint8Array(body.length+8), view = new DataView(chunk.buffer);
  view.setUint32(0,body.length-4);
  chunk.set(body,4);
  let crc = 0xffffffff;
  for (const b of body) {
    crc ^= b;
    for(let i=0;i<8;i++) crc = (crc>>>1)^((crc&1)?0xedb88320:0);
  }
  view.setUint32(chunk.length-4,~crc);
  return chunk;
}

// Buffer one bounded image at a time. Never allocate from a PNG chunk length.
// Only remove the exact deterministic packet immediately before IEND. The caller
// checks recovered bytes, package fingerprint and registry before publication.
export async function pngPartsForBackup(chunks, bytes, metadata, {restore,limit,signal}) {
  const tag=xmp(metadata);
  check(Number.isSafeInteger(bytes) && bytes>=45 && bytes<=limit+(restore?tag.length:0),'size');
  const png=new Uint8Array(bytes);
  let size=0;
  for await(const chunk of chunks) {
    if(signal?.aborted) throw signal.reason??Error('Cancelled');
    check(size+chunk.length<=bytes,'overflow');
    png.set(chunk,size);size+=chunk.length;
  }
  check(size===bytes && equalsAt(png,0,[137,80,78,71,13,10,26,10]),'signature');
  const view=new DataView(png.buffer);
  let marker=-1;
  for(let at=8;at<bytes;) {
    check(bytes-at>=12,'truncated chunk');
    const length=view.getUint32(at), end=at+length+12;
    check(end<=bytes,'chunk bounds');
    const type=String.fromCharCode(...png.subarray(at+4,at+8));
    if(type==='iTXt' && length>=prefix.length && equalsAt(png,at+8,prefix)) {
      check(restore && marker<0 && end===bytes-12 && end-at===tag.length && equalsAt(png,at,tag),'conflicting XMP');
      marker=at;
    }
    if(type==='IEND') {
      check(length===0 && end===bytes && view.getUint32(at+8)===0xae426082,'IEND');
      if(restore) return marker<0 ? null : [png.subarray(0,marker),png.subarray(at)];
      return [png.subarray(0,at),tag,png.subarray(at)];
    }
    at=end;
  }
  throw Error('AIGC PNG: missing IEND');
}

export async function* pngChunks(parts) {
  for(const part of parts)
    for(let i=0;i<part.length;i+=65536) yield part.subarray(i,i+65536);
}
