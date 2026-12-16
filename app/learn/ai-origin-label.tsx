'use client';
import {useLayoutEffect,useRef,useState,type ImgHTMLAttributes} from 'react';
import type {AiDisclosure} from '@/lib/ai-content-provenance';
import './ai-origin-label.css';

/** Presentation only: callers must pass a disclosure from the source-bound registry. */
export function AiContentLabel({disclosure,textName='文本',className=''}:{disclosure?:AiDisclosure;textName?:string;className?:string}) {
 if(!disclosure)return null;
 const sourceTextLabel=disclosure.textLabel??disclosure.label;
 const textLabel=sourceTextLabel==='AI 辅助'?'AI 辅助生成':sourceTextLabel;
 const label=disclosure.text&&disclosure.audio&&textLabel!=='AI 生成'
  ?`${textName} ${textLabel} · 语音 AI 生成`
  :[disclosure.text?textName:'',disclosure.audio?'语音':''].filter(Boolean).join('、')+' '+(disclosure.audio?'AI 生成':textLabel);
 return disclosure.text||disclosure.audio?<span className={'ai-origin-label '+className}>{label}</span>:null;
}

/** Keep the original image bytes; place the notice on its displayed content area. */
export function AiMarkedImage({disclosure,...props}:ImgHTMLAttributes<HTMLImageElement>&{disclosure?:AiDisclosure}) {
 const image=useRef<HTMLImageElement>(null),surface=useRef<HTMLSpanElement>(null);
 const [placement,setPlacement]=useState<{left:number;top:number;fontSize:number}>();
 const marked=disclosure?.image===true;
 function measure(){
  const node=image.current,box=surface.current;if(!marked||!node||!box||!node.naturalWidth||!node.naturalHeight)return;
  const rect=node.getBoundingClientRect(),parent=box.getBoundingClientRect();
  const contain=getComputedStyle(node).objectFit==='contain';
  const scale=Math.min(rect.width/node.naturalWidth,rect.height/node.naturalHeight);
  const width=contain?node.naturalWidth*scale:rect.width,height=contain?node.naturalHeight*scale:rect.height;
  if(width<=0||height<=0)return;
  const short=Math.min(width,height),inset=Math.max(4,short*.02);
  const next={left:rect.left-parent.left+(rect.width-width)/2+inset,top:rect.top-parent.top+(rect.height-height)/2+inset,fontSize:Math.max(12,Math.ceil(short*.05))};
  setPlacement(old=>old&&old.left===next.left&&old.top===next.top&&old.fontSize===next.fontSize?old:next);
 }
 useLayoutEffect(()=>{
  if(!marked)return;
  measure();const observer=new ResizeObserver(measure);if(image.current)observer.observe(image.current);
  return()=>observer.disconnect();
 },[props.src,marked]);
 const img=<img {...props} ref={image} onLoad={event=>{measure();props.onLoad?.(event);}}/>;
 return marked?<span ref={surface} className="ai-image-surface">{img}{placement&&<span className="ai-image-label" style={placement}>AI 生成</span>}</span>:img;
}
