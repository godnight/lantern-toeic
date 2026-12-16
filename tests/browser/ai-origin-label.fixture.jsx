/* Real components; synthetic workflow/native I/O and exact-hash provenance rows.
 * This is UI verification, not a content-origin approval or phone acceptance. */
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {prepareStudyContent} from '@/lib/prepare-study-content';
import {canonicalHash,canonicalJson} from '@/lib/domain-command';
import {AI_CONTENT_PROVENANCE as table} from '__QA_AI_DATA__';
import {getExamAiDisclosure,getExamAssetAiDisclosure} from '@/lib/ai-content-provenance';
import {LearningAccessContext} from '@/lib/learning-access';
import {applyDocumentTheme} from '@/lib/ui-theme';
import '@/app/style-entry';
import '@/app/learn/vocabulary-redesign.css';
await prepareStudyContent();
const [{VocabularyStudyCard},{default:Practice},{ExamPaper},{EarListeningCard},{default:VocabularyLibrary},ear,{SCENE_WORDS},{ACTIVE_QUESTIONS}]=await Promise.all([
 import('@/app/learn/vocabulary-plan'),import('@/app/learn/practice'),import('@/app/learn/mock-exam'),
 import('@/mobile/src/ear-lessons/EarListeningCard'),import('@/app/learn/vocabulary-library'),import('@/mobile/src/ear-lessons/ear-player'),
 import('@/lib/learning-word-views'),import('@/lib/question-catalog')]);
applyDocumentTheme('paper');
const word=SCENE_WORDS.find(w=>w.word==='healthcare')||SCENE_WORDS[0],longWord={...word,word:'internationalization',id:'synthetic-long-word',example:word.example};
const question=ACTIVE_QUESTIONS.find(q=>q.part===5),picture=ACTIVE_QUESTIONS.find(q=>q.part===1&&q.image);
const record={text:true,audio:true,image:false,label:'AI 生成',sourceSha256:'0'.repeat(64),AIGC:{}};
const put=(rows,value,flags)=>rows[canonicalHash(canonicalJson(value))]={...record,...flags};
put(table.words,word,{text:false});put(table.words,longWord,{textLabel:'AI 辅助'});put(table.questions,question,{audio:false,textLabel:'AI 辅助'});put(table.questions,picture,{image:true});
for(const list of ear.earPlaylists)for(const item of list.items)put(table.ears,item,{textLabel:'AI 辅助'});
const summary={id:'qa-exam',version:1,fingerprint:'sha256:'+'a'.repeat(64)};
table.exams['qa-exam@1:'+summary.fingerprint]={...record,assets:{photo:{...record,text:false,audio:false,image:true}}};
const calls={ratings:[],attempts:[],exam:[],native:[]};
const params=new URLSearchParams(location.search);let initial=params.get('mode')||'word';
let nativeState={playlist:0,item:0,position:0,elapsed:0,total:ear.earPlaylists[0].seconds,playing:false,loading:false,error:false};
window.LanternEarHost={command(raw){const c=JSON.parse(raw);calls.native.push(c);if(c.action==='play')nativeState={...nativeState,playing:true,item:c.item??nativeState.item,position:c.position??nativeState.position};if(c.action==='pause')nativeState={...nativeState,playing:false};return JSON.stringify(nativeState);}};
ear.observeEarOwner('synthetic-ai-ui-owner');
function Fixture(){
 const [mode,setMode]=useState(initial),[mutated,setMutated]=useState(false),[receipt,setReceipt]=useState(null),[answer,setAnswer]=useState(),[attempts,setAttempts]=useState([]);
 const current=mode==='long'?longWord:word,w=mutated?{...current,example:'A different user-written example.'}:current;
 const step={id:'qa-step',word:w,intent:'new',receipt};
 const workflow={scopeKey:'qa-ai-ui',ready:true,error:null,pendingRating:null,activeSession:{id:'qa-session',status:'active',cursor:0,queue:[step],currentStep:step,dayWindow:{localDate:'2026-12-07',timezone:'Asia/Shanghai'}},submitRating:async rating=>{calls.ratings.push(rating);const next={rawRating:rating,commandId:'qa-command',legacyEventId:'qa-event',legacyPayloadHash:'synthetic',occurredAt:'2026-12-07T00:00:00Z',intent:'new',ratingPolicy:'three-label-conservative-v1'};setReceipt(next);return {status:'applied',receipt:next};},nextStep:async()=>({status:'applied'}),refresh:async()=>({status:'applied'})};
 window.__aiQA={calls,show:setMode,mutate:()=>setMutated(true),reveal:()=>setReceipt({rawRating:'known'}),setEar:position=>{nativeState={...nativeState,position,elapsed:position};window.__lanternEarReceive(nativeState);},state:()=>nativeState};
 if(mode==='word'||mode==='long')return <main style={{padding:16}} className="v041-vocabulary"><VocabularyStudyCard workflow={workflow} theme="paper"/></main>;
 if(mode==='library')return <main style={{padding:16}}><VocabularyLibrary owner="synthetic-ai-ui-owner" online={false} initialQuery={word.word} onQuestion={()=>{}}/></main>;
 if(mode==='ear')return <main style={{padding:16}}><EarListeningCard theme="paper"/></main>;
 if(mode==='practice'||mode==='picture')return <Practice key={mode} queue={[mode==='picture'?picture:question]} attempts={attempts} onAttempt={a=>{calls.attempts.push(a);setAttempts(v=>[...v,a]);return true;}} onClose={()=>{}} onFinish={()=>{}}/>;
 return <main className="mock-shell"><div className="mock-exam"><ExamPaper disclosure={getExamAiDisclosure(summary)} imageDisclosure={id=>getExamAssetAiDisclosure(summary,id)} question={{number:1,part:1,groupId:'g1',prompt:'Which option describes the picture?',choices:['A','B','C','D']}} group={{id:'g1',part:1,questionNumbers:[1],passages:[],imageIds:['photo']}} urls={{photo:picture.image}} selected={answer} submitted={false} disabled={false} previousAvailable={false} nextAvailable={true} onAnswer={choice=>{calls.exam.push(choice);setAnswer(choice);}} onSelect={()=>{}} onImage={()=>{}} onImageError={()=>{}}/></div></main>;
}
createRoot(document.getElementById('root')).render(<LearningAccessContext.Provider value={{owner:'synthetic-ai-ui-owner',canAccess:()=>true,assertAccess:()=>true}}><Fixture/></LearningAccessContext.Provider>);
