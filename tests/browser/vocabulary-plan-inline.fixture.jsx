/* Actual inline editor with synthetic workflow only. */
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {VocabularyPlanEditor} from '@/app/learn/vocabulary-plan';
import {getWorkflowCatalog} from '@/lib/workflow-catalog';
import {applyDocumentTheme} from '@/lib/ui-theme';
import '@/app/style-entry';
import '@/app/learn/learning-plan.css';

const query=new URLSearchParams(location.search),theme=query.get('theme')||'paper';
document.documentElement.style.fontSize=query.get('font')==='200'?'200%':'100%';
applyDocumentTheme(theme);
const words=getWorkflowCatalog('general-base-1.2'),calls=[];
function Fixture(){
 const [plan,setPlan]=useState({bookId:'general-base-1.2',goal:80,dailyNew:15,weekdays:[1,2,3,4,5],revision:4});
 const projection={plan,counts:{capacity:words.length,learned:2,remaining:78,reviewDue:0},candidates:[],learnedWordIds:words.slice(0,2).map(word=>word.id),daily:{window:{localDate:'2026-10-28'},newDone:0,newRemaining:15,reviewDone:0,reviewRemaining:0,isLearningDay:true}};
 const workflow={scopeKey:'fixture-inline',ready:true,error:'',projection,activeSession:null,savePlan:async(draft,revision)=>{calls.push({draft,revision});setPlan({...draft,revision:revision+1});return {status:'applied'};},refresh:async()=>{}};
 window.__planQA={read:()=>({plan,calls})};
 return <main className="v041-vocabulary"><VocabularyPlanEditor workflow={workflow} onLeave={()=>{}} onSaved={()=>{}}/></main>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
