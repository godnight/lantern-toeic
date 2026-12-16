import {createHash} from 'node:crypto';

// One explicit user choice, not a rights approval or a reusable bypass.
export const ORIGINAL_BRANDING_DECISION={path:'docs/reviews/branding-20261207/user-choice.json',sha256:'62d947764cfd38d2a40fc1880617dd714aec947fc333bd14c49ee6c51bd5b761'};
export const ORIGINAL_BRANDING_FILES=[
  {path:'resources/base/media/app_icon.png',bytes:61877,sha256:'39b0955e69d36cc36453165b5be18cc50641c2d043b7f92039778362c4156dc9'},
  {path:'resources/base/media/start_window_icon.png',bytes:92898,sha256:'b4a4b686612841343de74a8606497b1dc157a2c812d0133d523303b0bd082ce7'},
  {path:'resources/rawfile/web/icons/login-approved.png',bytes:1358501,sha256:'5940264ed74770f44a0849ce1a647819276a7073f6ae50da39693e294301ce58'},
];
// A separately pinned size adaptation. The historical choice and private
// sources remain immutable; this is not a layered-icon or rights approval.
export const FORMAL_ICON_ADAPTATION_DECISION={path:'docs/reviews/branding-20261210/size-adaptation.json',sha256:'56d780bd52255119ca2539ad7e48efe56ab0da9e2c0bd72147949fd210e24f11'};
export const FORMAL_ICON_DESIGN_DELIVERY={path:'art/branding/formal-20261210/delivery.json',sha256:'628fad4e1dce1bac9ce82d1cd8c0cce680be26b50265b696f59fb9a1d236bdc7'};
export const FORMAL_ICON_SOURCE='art/branding/formal-20261210/app-icon-approved-1024-flat.png';
export const FORMAL_ICON_ADAPTATION_FILE={path:'resources/base/media/app_icon.png',bytes:982477,sha256:'528eed2bd731ef3bea9d33b56f6444a0273ce5b46251741c7508fd0e62957aad'};
const canonical=value=>value&&typeof value==='object'?Array.isArray(value)?value.map(canonical):Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const check=(ok,message)=>{if(!ok)throw Error('Original branding choice: '+message);};
export function originalBrandingReview(){return {content:{status:'approved-evidence-matched'},branding:{status:'user-selected-original',rightsEvidence:'unavailable',rightsVerified:false,
  decision:{...ORIGINAL_BRANDING_DECISION},files:ORIGINAL_BRANDING_FILES.map(row=>({...row}))},allMaterialsRightsVerified:false};}

export function formalIconBrandingReview(){const review=originalBrandingReview();
  review.branding.decision={...FORMAL_ICON_ADAPTATION_DECISION};
  review.branding.basedOn={...ORIGINAL_BRANDING_DECISION};
  review.branding.adaptation={scope:'formal-harmony-desktop-size-only',width:1024,height:1024,layers:1,layeredIconVerified:false,bakedCornersRetained:true,startupUnchanged:true};
  review.branding.files[0]={...FORMAL_ICON_ADAPTATION_FILE};return review;
}
function selectedReview(review){return [originalBrandingReview(),formalIconBrandingReview()].find(expected=>same(review,expected));}

export function selectedNativeBrandingSource(member,review){
  check(ORIGINAL_BRANDING_FILES.slice(0,2).some(row=>row.path===member),'unknown native branding member');
  check(review===undefined||!!selectedReview(review),'review status or scope changed');
  return same(review,formalIconBrandingReview())&&member===FORMAL_ICON_ADAPTATION_FILE.path?FORMAL_ICON_SOURCE:'harmony/AppScope/'+member;
}

export async function readOriginalBrandingChoice(io,pin){
  if(pin===undefined)return undefined;
  const adapted=same(pin,FORMAL_ICON_ADAPTATION_DECISION);
  check(adapted||same(pin,ORIGINAL_BRANDING_DECISION),'only the fixed user decision is accepted');
  for(const expected of adapted?[pin,ORIGINAL_BRANDING_DECISION,FORMAL_ICON_DESIGN_DELIVERY,{path:'public/icons/login-approved.png',sha256:ORIGINAL_BRANDING_FILES[2].sha256}]:[pin]){
    const bytes=await io.bytes(expected.path);
    check(createHash('sha256').update(bytes).digest('hex')===expected.sha256,'decision bytes changed: '+expected.path);
  }
  return adapted?formalIconBrandingReview():originalBrandingReview();
}

export function isSelectedOriginalBranding(record,review){
  return !!record&&!!selectedReview(review)?.branding.files.some(row=>row.path===record.path&&row.sha256===record.sha256&&record.kind==='image');
}

export function validateOriginalBrandingReview(review,files,channel,aiMetadata){
  const selected=selectedReview(review);
  check(channel==='public-release'&&!!selected,'review status or scope changed');
  for(const expected of selected.branding.files){
    const matching=files.filter(row=>row.path===expected.path);
    const derivative=aiMetadata?.derivations?.find(row=>row.path===expected.path&&row.originalSha256===expected.sha256&&row.originalBytes===expected.bytes&&row.mime==='image/png'&&row.invariants?.c2paChunksPreserved===true&&row.invariants?.c2paSignatureRevalidated===false&&/^[a-f0-9]{64}$/.test(row.invariants?.nonXmpChunksSha256));
    check(matching.length===1&&(same(matching[0],expected)||derivative&&same(matching[0],{path:expected.path,bytes:derivative.bytes,sha256:derivative.sha256})),'missing or changed exact branding member: '+expected.path);
  }
  return review;
}
