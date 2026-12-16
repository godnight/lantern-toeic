// Local-only browser and independent package-reader smoke test. Neither the
// sample provenance nor the derived image bytes leave memory.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {labelAiMedia} from '../../scripts/aigc-media-metadata.mjs';
import {selectThemeScenes,THEME_SCENE_DIGEST} from '../../scripts/select-theme-scenes.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const {assets}=await selectThemeScenes(root,{channel:'theme-review-only',manifestSha256:THEME_SCENE_DIGEST});
assert.equal(assets.size,45);
const chrome=process.env.LANTERN_BROWSER_EXECUTABLE||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined);
const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
const python=`
import base64,json,runpy,sys
check=runpy.run_path('harmony/scripts/verify-public-materials.py')['verify_derivative']
for line in sys.stdin.buffer:
    data,row=json.loads(line)
    check(base64.b64decode(data,validate=True),row)
    print('OK')
`;
const rows=[],pending=[];
try{
  const page=await browser.newPage({serviceWorkers:'block'});
  await page.route('**/*',r=>r.abort());
  for(const [name,source] of assets){
    const meta={Label:'1',ContentProducer:'仅测试 & <fixture>',ProduceID:'test/'+rows.length,ReservedCode1:'',
      ContentPropagator:'test only',PropagateID:'test/no-publication',ReservedCode2:''};
    const {bytes,receipt}=labelAiMedia(source,'image/webp',meta);
    const derived=bytes.toString('base64');
    const result=await page.evaluate(async pair=>{
      const decoded=[];
      for(const data of pair){
        const image=new Image();
        image.src='data:image/webp;base64,'+data;
        await image.decode();
        const c=document.createElement('canvas');
        c.width=image.naturalWidth;c.height=image.naturalHeight;
        const ctx=c.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(image,0,0);
        decoded.push([c.width,c.height,new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer)]);
      }
      const [[w,h,a],[w2,h2,b]]=decoded;
      if(w!==w2||h!==h2||!a.length)throw Error('decoded canvas size mismatch');
      for(let i=0;i<a.length;i++)if(a[i]!==b[i])throw Error('decoded pixel mismatch at '+i);
      return {width:w,height:h,pixels:a.length};
    },[source.toString('base64'),derived]);
    pending.push(JSON.stringify([derived,receipt]));
    rows.push({name,sha256:receipt.originalSha256,...result});
  }
}finally{await browser.close();}
const proc=spawnSync(process.env.PYTHON||'python',['-I','-B','-X','utf8','-c',python],
  {cwd:root,input:pending.join('\n')+'\n',encoding:'utf8',windowsHide:true});
if(proc.error)throw proc.error;
assert.equal(proc.status,0,proc.stderr);
assert.deepEqual(proc.stdout.trim().split(/\r?\n/),rows.map(()=>'OK'));
console.log(JSON.stringify({scope:'local-chromium-pixel-comparison-and-python-reader-fixture-only',
  equalImages:rows.length,equalPixels:rows.reduce((n,r)=>n+r.pixels,0),rows},null,2));
