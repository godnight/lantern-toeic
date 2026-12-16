import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, writeFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkDelivery, sharedIssues, themes} from '../scripts/check-release-experience.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');
const identity={versionCode:30000,versionName:'test',buildId:'public-30000-0123456789abcdef'};
const manifestSha256=sha('manifest');
const source='c'.repeat(40);
const shared={...identity,status:'PUBLIC_RELEASE_SHARED_BUILT',manifest:{sha256:manifestSha256},sourceCommit:source};

function observations(){
  const marks=label=>[{label,covered:false,inCourse:true,ready:true}];
  return {
    scope:'formal-stage-chromium-synthetic-owner',buildId:identity.buildId,manifestSha256,errors:[],
    fresh:marks('制定单词计划'),existing:marks('开始背词'),openedCard:true,covered:[],afterCover:[],unblocked:true,unblockedAction:'开始背词',
    pageNotices:['fresh',...themes.map(t=>t.choice),'word'].map(slot=>({slot,count:1,markers:2,
      visibleInline:0,text:'本页部分内容由 AI 生成',font:12,height:27,atBottom:true,painted:true})),
    themes:themes.map(({choice,token,color,today,review})=>{
      function appearance(pair,slot){
        const common={body:token,html:token,host:choice,color,visible:true};
        if(!today)return {...common,scene:slot==='picker'?null:'neutral-'+choice};
        const image='/'+choice+'-'+slot+'.webp';
        return {...common,image,sha256:sha(image),decoded:true,...(pair?{
          scene:pair[1],backdrop:pair[0],applied:true,background:'/'+pair[0]+'.webp',backgroundSha256:sha(pair[0])}:{})};
      }
      return {choice,selected:1,picker:appearance(null,'picker'),today:appearance(today,'today'),
        review:appearance(review,'review'),reopen:appearance(today,'today'),
        beforeClose:marks('制定单词计划'),marks:marks('制定单词计划')};
    })
  };
}

function fixture(change=()=>{}){
  const phone={identity,manifest:manifestSha256,source,evidence:[],final:{signedAppMatch:true,todayReady:true}};
  const files=new Map();
  for(const [i,duration] of [2110,1910,1880,2000,1860,1900].entries()){
    const scenario=i?'cold-'+i:'first-open';
    const row={scenario,version:identity.versionCode,buildId:identity.buildId,source,
      kind:'NEW_PROCESS',newPidBoundToApp:true,tag:'LANTERN_START',validPair:true,
      preAaDateToTodayLogMs:duration,preAaDateToCreatedLogMs:210,createdToTodayMonotonicMs:duration-210,logSpanMinusMonotonicMs:0,
      beginHost:new Date(i*10000).toISOString(),finishHost:new Date(i*10000+5000).toISOString(),
      hostLaunchToTodayLogConservativeUpperMs:duration+220,observedByHostMs:4500};
    change(row,i);
    const name=scenario+'.json',bytes=Buffer.from(JSON.stringify(row));
    files.set(name,bytes);
    phone.evidence.push({path:name,bytes:bytes.length,sha256:sha(bytes)});
  }
  const overlay={channel:'public-release',manifestSha256,experience:observations()};
  return {phone,files,overlay,check:()=>checkDelivery(shared,overlay,phone,name=>files.get(name))};
}

test('six choices include four distinct picture themes, plus day/night reset',()=>{
  assert.deepEqual(themes.map(t=>t.choice).sort(),['crystal','hollow','paper','silk','whale-bay','whale-moon']);
  assert.equal(themes.filter(t=>t.today).length,4);
  assert.deepEqual(sharedIssues(observations()),[]);
});
test('disclosure must be single, actually visible and anchored across all themes and the word card',()=>{
  for(const bad of [{painted:false},{count:2},{visibleInline:1},{height:0},{atBottom:false},{slot:'fresh'},{text:''}]){
    const f=fixture();Object.assign(f.overlay.experience.pageNotices[2],bad);
    assert.equal(f.check().passed,false);
  }
  const f=fixture();delete f.overlay.experience.pageNotices;
  assert.equal(f.check().passed,false);
});
test('20096 regression: saved palettes and available neutral frames cannot replace illustrations',()=>{
  const r=observations();
  for(const row of r.themes.filter(t=>t.today.image)){
    for(const view of ['picker','today','review','reopen']){
      const s=row[view];
      Object.assign(s,{image:null,scene:'neutral-'+row.choice,backdrop:null,applied:false,decoded:false,available:true});
    }
  }
  const issues=sharedIssues(r);
  for(const choice of ['hollow','silk','whale-bay','whale-moon']){
    for(const slot of ['picker','today','review','reopen'])assert(issues.some(x=>x.startsWith(choice+' '+slot+' ')));
  }
});
test('missing, hidden, wrong, repeated or lost theme assets and unsynced preference block delivery',()=>{
  for(const breakIt of [
    r=>r.themes.pop(),r=>r.themes[1].selected=2,r=>r.themes[1].review.decoded=false,
    r=>r.themes[1].picker.visible=false,r=>r.themes[2].picker.sha256=r.themes[1].picker.sha256,
    r=>r.themes[1].today.scene='neutral-hollow',r=>r.themes[1].today.applied=false,
    r=>r.themes[1].today.backgroundSha256=null,r=>r.themes[3].review.backdrop='white-palace',
    r=>Object.assign(r.themes.at(-1).today,{applied:true,background:'/old.webp',backgroundSha256:sha('old')}),
    r=>r.themes[2].review.backgroundSha256=r.themes[1].review.backgroundSha256,
    r=>r.themes[2].reopen.backgroundSha256=sha('changed'),
    r=>r.themes[1].reopen.body='day',r=>r.themes[1].reopen.html='night',r=>r.themes[1].reopen.color='white',
    r=>r.themes[0].today.host='paper',r=>r.themes.at(-1).today.image='/previous.webp',r=>r.errors.push('404')
  ]){
    const f=fixture();breakIt(f.overlay.experience);assert.equal(f.check().passed,false,String(breakIt));
  }
});
test('blank, obscured or duplicate markers and failed taps cannot prove readiness',()=>{
  for(const breakIt of [
    r=>r.fresh=[],r=>r.existing[0].label='正在准备',r=>r.existing[0].ready=false,r=>r.existing[0].inCourse=false,
    r=>r.themes[2].marks.push(r.fresh[0]),r=>r.openedCard=false,r=>r.covered=r.existing,
    r=>r.afterCover=[{...r.existing[0],covered:true}],r=>r.unblocked=false
  ]){
    const f=fixture();breakIt(f.overlay.experience);assert.equal(f.check().passed,false,String(breakIt));
  }
});
test('after uncovering the target a persisted group can resume instead of starting again',()=>{
  const f=fixture(),r=f.overlay.experience;
  r.afterCover=[{...r.existing[0],label:'继续背词'}];
  assert.equal(f.check().passed,false);
  r.unblockedAction='继续背词';
  assert.equal(f.check().passed,true);
});
test('2 s inclusive, five independent device launches only; upgrade first open stays separate',()=>{
  const {passed,cold}=fixture().check();
  assert(passed);
  assert.deepEqual(cold,{firstOpenMs:2110,firstOpenOver2s:true,coldMs:[1910,1880,2000,1860,1900],medianMs:1900,maxMs:2000,passed:true});
});
test('one 2001 ms cold launch fails even when onCreate-to-ready and median are under 2 s',()=>{
  const f=fixture((s,i)=>{if(i===3){s.preAaDateToTodayLogMs++;s.createdToTodayMonotonicMs++;}});
  assert.equal(f.check().passed,false);
  assert.equal(f.check().cold.maxMs,2001);
});
test('wall-clock truncation cannot hide an over-budget monotonic app interval',()=>{
  const f=fixture((s,i)=>{if(i===3)Object.assign(s,{preAaDateToCreatedLogMs:1,createdToTodayMonotonicMs:2001,logSpanMinusMonotonicMs:-2});});
  assert.equal(f.check().passed,false);
});
test('reject mixed builds, invalid clocks, non-cold starts, reused samples and missing evidence',()=>{
  for(const change of [
    {source:'b'.repeat(40)},{version:2},{buildId:'other'},{kind:'WARM'},{newPidBoundToApp:false},{validPair:false},
    {tag:'other'},{scenario:'first-open'},{beginHost:new Date(0).toISOString()},{preAaDateToTodayLogMs:null},
    {createdToTodayMonotonicMs:2},{logSpanMinusMonotonicMs:100}
  ])assert.throws(fixture((s,i)=>{if(i===2)Object.assign(s,change);}).check);
  for(const change of [
    f=>f.phone.evidence.pop(),f=>f.phone.evidence.push(f.phone.evidence[1]),
    f=>f.files.get('cold-1.json').fill(0),f=>f.phone.manifest=sha('stale'),
    f=>delete f.overlay.experience,f=>f.overlay.experience.buildId='old',f=>f.overlay.manifestSha256='old',
    f=>f.phone.final.signedAppMatch=false,f=>f.phone.final.todayReady=false
  ]){
    const f=fixture();change(f);assert.throws(f.check);
  }
});

// Exercise the actual operator CLI without requiring an SDK, a live browser or a private stage in CI.
test('a valid inventory cannot produce SDK inputs if its public course identity is missing',async t=>{
  const base=await mkdtemp(path.join(tmpdir(),'lantern-experience-test-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const stage=path.join(base,'stage'),out=path.join(base,'overlay');
  const name='resources/rawfile/web/assets/course.js';
  await mkdir(path.dirname(path.join(stage,name)),{recursive:true});
  await writeFile(path.join(stage,name),'x');
  const manifest=JSON.stringify({schemaVersion:1,readyForRelease:false,channel:'public-release',files:[{path:name,bytes:1,sha256:sha('x')}]});
  await writeFile(path.join(stage,'material-manifest.json'),manifest);
  const proc=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/build-public-release.mjs',import.meta.url)),
    '--stage',stage,'--sha256',sha(manifest),'--overlay',out],{encoding:'utf8',timeout:30000});
  assert.equal(proc.status,1,proc.stderr);
  assert.match(proc.stderr,/Missing or ambiguous public build ID/);
  await assert.rejects(stat(out),{code:'ENOENT'});
});
