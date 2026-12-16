import React,{useLayoutEffect,useState} from 'react';

// The native root passes through several owners of the same empty screen.
// Keep one deadline across a React handoff, including StrictMode remounts.
let deadline:number|undefined;
let mounted=0;

export function NativeStudyWait({label='正在准备学习内容…'}:{label?:string}){
  const [visible,setVisible]=useState(false);
  useLayoutEffect(()=>{
    mounted++;
    const now=performance.now();
    const remaining=(deadline??=now+1200)-now;
    const timer=remaining>0?setTimeout(()=>setVisible(true),remaining):undefined;
    if(remaining<=0)setVisible(true);
    return()=>{
      clearTimeout(timer);
      mounted--;
      queueMicrotask(()=>{if(!mounted)deadline=undefined;});
    };
  },[]);
  return <main className="native-study-wait">
    <section role="status">
      {/* Keep a single visual message as checks overlap. Announce the active step only on a long wait. */}
      <h1 aria-label={label} aria-hidden={!visible} style={{opacity:visible?1:0}}>正在准备学习内容…</h1>
    </section>
  </main>;
}
