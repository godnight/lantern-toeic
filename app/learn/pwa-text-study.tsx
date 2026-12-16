'use client';
import {useEffect,useState} from 'react';
import {WebOfflineProduct} from './web-offline-product';
import {OrdinaryPractice} from '@/lib/pwa-cold-offline/practice-candidate';
import type {PwaOfflineCandidate} from '@/lib/pwa-cold-offline/client';
import type {WebOfflineBuildConfig} from '@/lib/pwa-cold-offline/product-config';
import type {AccountAccess} from '@/lib/session-proof';
import type {Question} from '@/lib/study-model';
import {prepareStudyContent} from '@/lib/prepare-study-content';
import {applyDocumentTheme} from '@/lib/ui-theme';
import {PUBLIC_COURSE_EDITION} from '@/lib/public-course-edition';

/** Standalone static target. The normal Web root keeps its full Workspace. */
export default function PwaTextStudy({config}:{config:WebOfflineBuildConfig}){
 useEffect(()=>{applyDocumentTheme('paper');},[]);
 return <><WebOfflineProduct config={config} online={(access,_account,client)=><OnlineReading key={access.owner+':'+access.epoch} access={access} client={client}/>}/>{PUBLIC_COURSE_EDITION&&<footer className="workspace pwa-offline-practice"><details><summary>内容来源与许可</summary>{PUBLIC_COURSE_EDITION.attributions.map(source=><p key={source}>{source}</p>)}</details></footer>}</>;
}
function OnlineReading({access,client}:{access:AccountAccess;client:PwaOfflineCandidate}){
 const [questions,setQuestions]=useState<Question[]|null>(null),[failed,setFailed]=useState(false);
 useEffect(()=>{let active=true;void prepareStudyContent().then(()=>import('@/lib/question-catalog')).then(({QUESTIONS})=>{if(active)setQuestions(QUESTIONS);},()=>{if(active)setFailed(true);});return()=>{active=false;};},[]);
 useEffect(()=>{let active=true,busy=false;const sync=async()=>{if(!active||busy||!access.canAccess())return;busy=true;try{await client.onlineSyncOnce(access.owner!);}finally{busy=false;}};void sync();const timer=setInterval(()=>void sync(),3000);return()=>{active=false;clearInterval(timer);};},[access,client]);
 return <main className="workspace pwa-offline-practice"><h1>阅读练习</h1><p>作答与打卡保存后同步到当前账号。</p>{questions?<OrdinaryPractice access={access} client={client} questions={questions} maxQuestions={5}/>:<p role="status">{failed?'练习暂不可用，请重新打开页面。':'正在准备练习…'}</p>}</main>;
}
