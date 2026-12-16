import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {EarListeningCard} from '@/mobile/src/ear-lessons/EarListeningCard';
import {earStore,earPlaylists,observeEarOwner,stopEar,playEar,pauseEar} from '@/mobile/src/ear-lessons/ear-player';
import {installHarmonyHost} from '@/lib/native-host';
import {applyDocumentTheme} from '@/lib/ui-theme';
installHarmonyHost();applyDocumentTheme('paper');observeEarOwner('synthetic-a');
window.__earQA={state:earStore.getSnapshot,lists:earPlaylists,owner:observeEarOwner,stop:stopEar,play:playEar,pause:pauseEar};
function Fixture(){const [page,setPage]=useState('today');return <main style={{maxWidth:600,margin:'auto',padding:16}}><button onClick={()=>setPage(page==='today'?'other':'today')}>切换页面</button>{page==='today'?<EarListeningCard theme="paper"/>:<section><h2>另一学习页</h2><button onClick={()=>window.dispatchEvent(new Event('lantern-stop-lesson-audio'))}>播放其他学习音频</button></section>}</main>;}
createRoot(document.getElementById('root')).render(<Fixture/>);

