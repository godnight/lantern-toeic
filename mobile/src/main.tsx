import React from 'react';
import {createRoot} from 'react-dom/client';
import '../../app/style-entry';
import {NativeStudyWait} from '../../app/learn/native-study-wait';
import {installHarmonyHost} from '../../lib/native-host';
import {installNativeThemeSync} from '../../lib/native-theme';
import {installBundledLessonAudio} from '../../lib/bundled-lesson-audio';
import {prepareStudyContent} from '../../lib/prepare-study-content';
import audio from '../offline-audio/manifest.json';
installBundledLessonAudio(audio.clips);
installHarmonyHost();
installNativeThemeSync();
const root=createRoot(document.getElementById('root')!);
async function boot(retry=false){
 root.render(<NativeStudyWait/>);
 try{
  // Browser module consumers synchronously read the published catalogues.
  // They must not be evaluated until every original admission has completed.
  await prepareStudyContent(retry);
  const [{default:NativeAccountRoot},{TodayListeningSlot},{EarListeningCard},{PublicInfoBoundary}]=await Promise.all([
   import('./NativeAccountRoot'),import('../../app/learn/today-listening-slot'),
   import('./ear-lessons/EarListeningCard'),import('../../app/learn/legal-pages')]);
  root.render(<React.StrictMode><TodayListeningSlot.Provider value={EarListeningCard}><PublicInfoBoundary><NativeAccountRoot/></PublicInfoBoundary></TodayListeningSlot.Provider></React.StrictMode>);
 }catch{
  root.render(<main className="workspace" style={{padding:'24px 18px'}}><section className="panel" aria-live="polite"><h1>暂时无法加载学习内容</h1><p>已保存的学习记录会保留。</p><button className="button primary" onClick={()=>void boot(true)}>重试</button></section></main>);
 }
}
void boot();
