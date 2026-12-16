import {pngPartsForBackup,pngChunks} from './aigc-png.mjs';
import {Sha256} from './sha256.mjs';
import {AssetReference} from './stream-json.mjs';
import {transformMp3Chunks,hasMp3Aigc,validateAigc,MAX_ID3_BYTES} from './aigc-mp3.mjs';
const check=(ok,message)=>{if(!ok)throw new Error('模考媒体标识校验失败 (AIGC)：'+message);};
const abort=signal=>{if(signal?.aborted)throw signal.reason??new Error('操作已取消');};
const canonical=value=>JSON.stringify(validateAigc(value));
async function digest(chunks,limit,signal){const hash=new Sha256();let bytes=0;for await(const chunk of chunks){abort(signal);bytes+=chunk.length;check(bytes<=limit,'音频超过大小限制');hash.update(chunk);}return {bytes,sha256:hash.hex()};}
async function* checkedSource(stage,ref,source,limit,signal){const hash=new Sha256();let bytes=0;for await(const chunk of stage.read(ref.id)){abort(signal);bytes+=chunk.length;check(bytes<=limit,'音频超过大小限制');hash.update(chunk);yield chunk;}check(bytes===ref.bytes&&hash.hex()===source.sourceSha256,'原媒体在导出时改变');}

/** Only an exact trusted exam source may label a media stream. No persistent
 * package or spool is modified. Every read is rechecked before export succeeds. */
export async function exportAiMediaStage(prepared,stage,source,{signal,maxAssetBytes,maxImageBytes}={}){
  const selected=new Map();
  for(const asset of prepared.canonical.assets){const known=source?.assets?.[asset.id];
    const image=asset.mime==='image/png'&&known?.image===true;
    if(!image&&(asset.mime!=='audio/mpeg'||known?.audio!==true))continue;
    canonical(known.AIGC);check(/^[a-f0-9]{64}$/.test(known.sourceSha256),'来源摘要缺失');
    const ref=prepared.refs.get(asset.id),actual=await digest(stage.read(ref.id),maxAssetBytes,signal);
    check(actual.bytes===ref.bytes&&actual.sha256===known.sourceSha256,'原媒体与可信来源不符');selected.set(ref.id,{ref,known,image});
  }
  return {async *read(id){const selectedAsset=selected.get(id);if(!selectedAsset){yield*stage.read(id);return;}
    const {ref,known,image}=selectedAsset;
    const chunks=checkedSource(stage,ref,known,maxAssetBytes,signal);
    if(image) yield*pngChunks(await pngPartsForBackup(chunks,ref.bytes,known.AIGC,{restore:false,limit:maxImageBytes,signal}));
    else yield*transformMp3Chunks(chunks,known.AIGC,{mode:'label',signal});
  }};
}

/** The external index is only a hint for a reversible transform. After all
 * original bytes are recovered, the caller must verify the canonical exam
 * identity against the trusted build registry before any active IDB write. */
export async function normalizeBackupMedia(raw,stage,{signal,maxAssetBytes,maxImageBytes}={}){
  const changed=[];
  for(let p=0;p<raw.packages.length;p++){
    const item=raw.packages[p];if(!Array.isArray(item?.assets))continue;
    for(let a=0;a<item.assets.length;a++){
      const asset=item.assets[a],ref=asset?.base64;
      const image=asset?.mime==='image/png';
      if((!image&&asset?.mime!=='audio/mpeg')||!(ref instanceof AssetReference)||ref.error)continue;
      const location='/packages/'+p+'/assets/'+a;
      const matches=raw.metadata?.AIGC?.members.filter(row=>row.kind===(image?'image':'audio')&&row.paths.includes(location))??[];
      if(!matches.length)continue;check(matches.length===1,'媒体路径重复');const member=matches[0];
      const actual=await digest(stage.read(ref.id),maxAssetBytes+MAX_ID3_BYTES,signal);
      if(actual.sha256===member.sourceSha256)continue; // Original/old backup, not a derivative.
      if(!image&&!await hasMp3Aigc(stage.read(ref.id),{signal}))continue;
      canonical(member.AIGC);
      const parts=image?await pngPartsForBackup(stage.read(ref.id),ref.bytes,member.AIGC,{restore:true,limit:maxImageBytes,signal}):null;
      if(image&&!parts)continue;
      const read=dropEmptyId3=>image?pngChunks(parts):transformMp3Chunks(stage.read(ref.id),member.AIGC,{mode:'unlabel',dropEmptyId3,signal});
      // A source with no ID3 may temporarily retain an empty ten-byte header.
      // Only this candidate gets that allowance; the recovered source does not.
      let dropEmptyId3=false,result=await digest(read(false),maxAssetBytes+10,signal);
      if(!image&&result.sha256!==member.sourceSha256){dropEmptyId3=true;result=await digest(read(true),maxAssetBytes,signal);}
      check(result.bytes<=(image?maxImageBytes:maxAssetBytes)&&result.sha256===member.sourceSha256,image?'无法还原原图片摘要':'无法还原原音频摘要');
      const sink=await stage.createSink();let bytes=0,head=new Uint8Array(0);const hash=new Sha256();
      for await(const chunk of read(dropEmptyId3)){abort(signal);bytes+=chunk.length;check(bytes<=maxAssetBytes,'音频超过大小限制');hash.update(chunk);
        if(head.length<16){const part=chunk.subarray(0,16-head.length),next=new Uint8Array(head.length+part.length);next.set(head);next.set(part,head.length);head=next;}
        // Keep storage writes bounded even when the original ID3 tag is large.
        for(let at=0;at<chunk.length;at+=64*1024)await sink.write(chunk.slice(at,at+64*1024));
      }
      check(bytes===result.bytes&&hash.hex()===member.sourceSha256,'归一期间媒体改变');await sink.close();
      asset.base64=new AssetReference({id:sink.id,bytes,base64Chars:Math.ceil(bytes/3)*4,head});
      changed.push({image,packageIndex:p,assetId:asset.id,sourceSha256:member.sourceSha256,AIGC:member.AIGC});
    }
  }
  return changed;
}
export function verifyNormalizedMedia(changed,packages,resolveSource){
  for(const row of changed){const p=packages[row.packageIndex];
    const known=resolveSource?.({id:p.canonical.id,version:p.canonical.version,fingerprint:p.fingerprint})?.assets?.[row.assetId];
    check((row.image?known?.image:known?.audio)===true&&known.sourceSha256===row.sourceSha256&&canonical(known.AIGC)===canonical(row.AIGC),row.image?'当前版本无法核验该题包图片来源，原记录未修改':'当前版本无法核验该题包音频来源，原记录未修改');
  }
}
