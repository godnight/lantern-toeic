import {installHarmonyHost} from '@/lib/native-host';
import {installNativeThemeSync} from '@/lib/native-theme';
import packets from 'lantern-packed-tables';
import {prepareCourseTables} from './packed-course';

// The first foreground indication can arrive while local tables are being
// unpacked. Subscribe now, before any account or owner-specific work.
installHarmonyHost();
installNativeThemeSync();

// One fixed marker to the local Harmony host, never a DOM value or account
// identifier. The host times from Ability creation and ignores warm resumes.
function measureFirstTask(){
  if(location.origin!=='https://lantern.local'||document.hidden)return;
  const root=document.getElementById('root');
  if(!root)return;
  let frame=0,done=false;
  const stop=()=>{
    done=true;
    observer.disconnect();
    window.clearTimeout(limit);
    cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange',stop);
  };
  const inspect=()=>{
    if(done||frame)return;
    const button=root.querySelector<HTMLButtonElement>('.phase2-today-vocabulary:not([aria-busy="true"]) button.primary:enabled');
    if(!button)return;
    frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(()=>{
      frame=0;
      if(done||document.hidden||!button.isConnected||button.disabled)return;
      const box=button.getBoundingClientRect();
      const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
      if(!hit||!button.contains(hit)||button.closest('[inert],[aria-hidden="true"]'))return;
      stop();
      console.info('Lantern today interactive');
    })});
  };
  const observer=new MutationObserver(inspect);
  const limit=window.setTimeout(stop,30000);
  document.addEventListener('visibilitychange',stop);
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','aria-busy','aria-hidden','inert','hidden']});
  inspect();
}
async function start(){
  try{
    await prepareCourseTables(packets);
    packets.length=0;
    await import('../src/main');
    try{measureFirstTask();}catch{/* Measurement must not interrupt a working page. */}
  }catch{
    const root=document.getElementById('root')!;
    const message=document.createElement('p');
    message.textContent='暂时无法加载学习内容，已保存的学习记录会保留。';
    const retry=document.createElement('button');
    retry.textContent='重试';
    retry.onclick=()=>location.reload();
    root.replaceChildren(message,retry);
  }
}
void start();
