// Release QA. No live HDC calls. Only aggregate redacted reports are read here.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

// UI contract independent of the public bundler. Day/night intentionally have no art.
// Start on night and return to day last so each choice is an actual change.
export const themes=[
  {choice:'crystal',token:'night',color:'rgb(24, 26, 25)'},
  {choice:'hollow',token:'hollow',color:'rgb(16, 24, 32)',today:['hollow-home','hollow-lake'],review:['white-palace','white-palace']},
  {choice:'silk',token:'silk',color:'rgb(32, 24, 34)',today:['silk-home','silk-calm'],review:['greymoor','greymoor']},
  {choice:'whale-bay',token:'whale-bay',color:'rgb(244, 241, 233)',today:['whale-bay-study','bay-01-today'],review:['bay-review-tide-garden','bay-04-review']},
  {choice:'whale-moon',token:'whale-moon',color:'rgb(15, 27, 48)',today:['whale-moon-study','moon-01-today'],review:['moon-review-moonlit-cove','moon-04-review']},
  {choice:'paper',token:'day',color:'rgb(245, 245, 245)'}
];

export function themesForPolicy(policy){
  if(policy===undefined)return themes;
  assert.equal(policy,'whale-themes-only','unknown material theme policy');
  return themes.filter(t=>['crystal','paper','whale-bay','whale-moon'].includes(t.choice));
}

function validMarks(marks,label){
  return Array.isArray(marks)&&marks.length===1&&marks[0]?.ready===true&&marks[0].inCourse===true&&marks[0].label===label&&marks[0].covered===false;
}

export function sharedIssues(report,themePolicy){
  const issues=[];
  const expected=themesForPolicy(themePolicy);
  if(report.themePolicy!==themePolicy)issues.push('theme policy differs from material manifest');
  if(report.scope!=='formal-stage-chromium-synthetic-owner'||!Array.isArray(report.errors)||report.errors.length)issues.push('page or resource error');
  if(!validMarks(report.fresh,'制定单词计划')||!validMarks(report.existing,'开始背词')||report.openedCard!==true)issues.push('today action not proven');
  // Opening the card in the preceding step can create a resumable group. The
  // post-cover mark, if present, must match the actual action that opened it.
  if(!Array.isArray(report.covered)||report.covered.length!==0||report.unblocked!==true||!Array.isArray(report.afterCover)||
    !['开始背词','继续背词'].includes(report.unblockedAction)||
    (report.afterCover.length&&!validMarks(report.afterCover,report.unblockedAction)))issues.push('covered or premature startup marker');
  if(report.themes?.length!==expected.length)issues.push('incomplete theme coverage');
  if(themePolicy==='whale-themes-only'){
    const rows=report.legacyThemes;
    const night=expected.find(t=>t.choice==='crystal');
    if(!Array.isArray(rows)||rows.length!==2||!['hollow','silk'].every(choice=>{
      const row=rows.find(r=>r?.choice===choice),view=row?.today;
      return row?.stored===choice&&row.profile===choice&&row.selected==='crystal'&&
        validMarks(row.marks,'制定单词计划')&&view?.visible===true&&view.host==='crystal'&&
        view.body===night.token&&view.html===night.token&&view.color===night.color&&
        view.scene==='neutral-crystal'&&!view.image&&!view.backdrop&&!view.background&&!view.applied;
    }))issues.push('missing or destructive legacy theme fallback');
  }
  if(report.pageNotices!==undefined||themePolicy==='whale-themes-only'){
    const rows=report.pageNotices,slots=['fresh',...expected.map(t=>t.choice),'word'];
    if(!Array.isArray(rows)||rows.length!==slots.length||slots.some(slot=>!rows.some(r=>
      r?.slot===slot&&r.count===1&&r.markers>0&&r.visibleInline===0&&
      r.text==='本页部分内容由 AI 生成'&&r.font>=12&&r.height>=27&&r.atBottom===true&&r.painted===true)))
      issues.push('missing, hidden or repeated page disclosure');
  }
  const artwork=new Map();
  for(const t of expected){
    const row=report.themes?.find(r=>r.choice===t.choice);
    const fail=reason=>issues.push(t.choice+' '+reason);
    if(!row||row.selected!==1){fail('selection');continue;}
    if(!validMarks(row.beforeClose,'制定单词计划')||!validMarks(row.marks,'制定单词计划'))fail('startup marker count/readiness');
    for(const slot of ['picker','today','review','reopen']){
      const state=row[slot];
      if(!state||state.body!==t.token||state.html!==t.token||state.host!==t.choice||state.color!==t.color)fail(slot+' preference/palette/host');
      if(state?.visible!==true)fail(slot+' not visible');
      if(!t.today){
        if(state?.image||state?.backdrop||state?.background||state?.applied||(slot!=='picker'&&state?.scene!=='neutral-'+t.choice))
          fail(slot+' stale artwork');
        continue;
      }
      if(!state?.image||state.decoded!==true||!/^[a-f0-9]{64}$/.test(state.sha256))fail(slot+' missing/undecodable artwork');
      else if(slot==='reopen'){
        if(state.sha256!==row.today?.sha256)fail('wrong image on reopen');
      }else{
        if(artwork.has(state.sha256)&&artwork.get(state.sha256)!==t.choice)fail(slot+' image reused from another theme');
        artwork.set(state.sha256,t.choice);
      }
      if(slot!=='picker'){
        const [backdrop,scene]=slot==='review'?t.review:t.today;
        if(state?.applied!==true||!state.background||!/^[a-f0-9]{64}$/.test(state.backgroundSha256)||state.backdrop!==backdrop||state.scene!==scene)
          fail(slot+' wrong scene or missing background');
        else if(slot==='reopen'){
          if(state.backgroundSha256!==row.today?.backgroundSha256)fail('wrong background on reopen');
        }else{
          if(artwork.has(state.backgroundSha256)&&artwork.get(state.backgroundSha256)!==t.choice)fail(slot+' background reused from another theme');
          artwork.set(state.backgroundSha256,t.choice);
        }
      }
    }
  }
  return issues;
}

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(readFileSync(file,'utf8'));
export function coldStartResult(shared,phone,readSample){
  const {versionCode,versionName,sourceCommit,buildId,manifest}=shared;
  assert.equal(shared.status,'PUBLIC_RELEASE_SHARED_BUILT');
  assert.match(sourceCommit,/^[a-f0-9]{40}$/);
  assert.match(manifest.sha256,/^[a-f0-9]{64}$/);
  assert(Number.isSafeInteger(versionCode)&&versionCode>0);
  assert.match(buildId,new RegExp('^public-'+versionCode+'-[a-f0-9]{16}$'));
  assert.equal(phone.source,sourceCommit,'phone source mismatch');
  assert.equal(phone.manifest,manifest.sha256,'phone manifest mismatch');
  assert.equal(phone.identity.versionCode,versionCode);
  assert.equal(phone.identity.versionName,versionName);
  assert.equal(phone.identity.buildId,buildId);
  assert(phone.final?.signedAppMatch===true&&phone.final.todayReady===true,'installed app or final Today page not confirmed');
  const rows=phone.evidence.filter(e=>/^(cold-.*|first-open)\.json$/.test(e.path));
  assert.equal(rows.length,6,'require one upgrade launch and exactly five cold samples');
  let previousEnd=-Infinity;
  function sample(scenario){
    const name=scenario+'.json';
    const pins=rows.filter(e=>e.path===name);
    assert.equal(pins.length,1,'missing or duplicate '+name);
    const bytes=readSample(name);
    assert(bytes.length===pins[0].bytes&&sha256(bytes)===pins[0].sha256,'changed '+name);
    const s=JSON.parse(bytes);
    assert(s.scenario===scenario&&s.source===sourceCommit&&s.version===versionCode&&s.buildId===buildId,'wrong candidate or scenario '+name);
    assert(s.kind==='NEW_PROCESS'&&s.newPidBoundToApp===true&&s.tag==='LANTERN_START'&&s.validPair===true,'unconfirmed new PID/marker '+name);
    const begin=Date.parse(s.beginHost),end=Date.parse(s.finishHost);
    assert(Number.isFinite(begin)&&begin>=previousEnd&&Number.isFinite(end)&&end>begin,'repeated or invalid time window '+name);
    previousEnd=end;
    const duration=s.preAaDateToTodayLogMs,app=s.createdToTodayMonotonicMs,pre=s.preAaDateToCreatedLogMs;
    assert(Number.isFinite(duration)&&duration>0&&Number.isFinite(pre)&&pre>=0&&duration>=pre&&
      Number.isInteger(app)&&app>0&&app<30000&&duration<=end-begin+2,'bad timing '+name);
    assert(Number.isFinite(s.logSpanMinusMonotonicMs)&&Math.abs(duration-pre-app)<=50&&
      Math.abs(duration-pre-app-s.logSpanMinusMonotonicMs)<0.02,'inconsistent clocks '+name);
    return {duration,app};
  }
  const firstOpenMs=sample('first-open').duration;
  const launches=Array.from({length:5},(_,i)=>sample('cold-'+(i+1)));
  const coldMs=launches.map(s=>s.duration);
  const maxMs=Math.max(...coldMs);
  // A monotonic onCreate interval above 2 s already disproves the target even
  // if the wall-clock log timestamps are a little closer together.
  return {firstOpenMs,firstOpenOver2s:firstOpenMs>2000,coldMs,medianMs:[...coldMs].sort((a,b)=>a-b)[2],maxMs,
    passed:maxMs<=2000&&launches.every(s=>s.app<=2000)};
}

export function checkDelivery(shared,overlay,phone,readSample,materialBytes){
  const cold=coldStartResult(shared,phone,readSample);
  const {experience}=overlay;
  assert(overlay.channel==='public-release'&&overlay.manifestSha256===shared.manifest.sha256&&
    experience?.manifestSha256===shared.manifest.sha256&&experience.buildId===shared.buildId,'no same-build formal theme and startup result');
  // A shortened report cannot select the four-theme contract. Only the exact
  // staged manifest pinned by both the shared build and device may do so.
  let themePolicy;
  if(materialBytes!==undefined){
    assert.equal(sha256(materialBytes),shared.manifest.sha256,'material manifest mismatch');
    themePolicy=JSON.parse(materialBytes).themePolicy;
  }
  const issues=sharedIssues(experience,themePolicy);
  if(shared.versionCode>=20097&&experience.pageNotices===undefined)issues.push('missing page disclosure observations');
  if(!cold.passed)issues.push('ordinary cold start exceeds 2000 ms');
  return {buildId:shared.buildId,cold,issues,passed:issues.length===0};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const [prepared,phone]=process.argv.slice(2);
    assert(process.argv.length===4,'Usage: node scripts/check-release-experience.mjs PREPARED_DIR PHONE_QA_DIR');
    const manifest=path.join(prepared,'public-stage','material-manifest.json');
    const result=checkDelivery(read(path.join(prepared,'shared-build-receipt.json')),
      read(path.join(prepared,'native-resource-overlay.stdout.log')),read(path.join(phone,'report.json')),
      name=>readFileSync(path.join(phone,name)),existsSync(manifest)?readFileSync(manifest):undefined);
    console.log(JSON.stringify(result));
    if(!result.passed)process.exitCode=1;
  }catch(error){console.error(error.message);process.exitCode=1;}
}
