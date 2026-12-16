import catalog from '../../../public/audio/ear-listening/catalog.json';
import {isNativeForeground, subscribeNativeState} from '@/lib/native-host';
export const earPlaylists = catalog.playlists;
export type EarSnapshot = {playlist:number;item:number;position:number;elapsed:number;total:number;playing:boolean;loading:boolean;error:boolean};
type Command={action:'state'|'play'|'pause'|'stop';playlist?:number;item?:number;position?:number};
type EarWindow=Window&{LanternEarHost?:{command(raw:string):string};__lanternEarReceive?:(state:EarSnapshot)=>void;__lanternEarFocus?:()=>void};
const initial=():EarSnapshot=>({playlist:0,item:0,position:0,elapsed:0,total:earPlaylists[0]?.seconds??0,playing:false,loading:false,error:false});
let snapshot=initial(),player:HTMLAudioElement|undefined,initialized=false,generation=0,owner:string|null=null;
const subscribers=new Set<()=>void>();
const host=()=>(window as EarWindow).LanternEarHost;
const emit=()=>subscribers.forEach(fn=>fn());
function receive(value:EarSnapshot){
 if(!value||!Number.isInteger(value.playlist)||!earPlaylists[value.playlist]||!Number.isInteger(value.item)||!earPlaylists[value.playlist].items[value.item]||!Number.isFinite(value.position)||!Number.isFinite(value.elapsed)||value.position<0||value.elapsed<0||value.total!==earPlaylists[value.playlist].seconds||typeof value.playing!=='boolean'||typeof value.loading!=='boolean'||typeof value.error!=='boolean')return;
 snapshot={...value};emit();
}
function patch(value:Partial<EarSnapshot>){snapshot={...snapshot,...value};const list=earPlaylists[snapshot.playlist];if(!list){snapshot=initial();emit();return;}snapshot.elapsed=list.items.slice(0,snapshot.item).reduce((sum,item)=>sum+item.seconds,0)+snapshot.position;emit();}
function focus(){
 window.dispatchEvent(new CustomEvent('lantern-stop-lesson-audio',{detail:'ear-listening'}));
 document.querySelectorAll<HTMLMediaElement>('audio,video').forEach(other=>{if(other!==player)other.pause();});
 window.speechSynthesis?.cancel();
}
function initialize(){
 if(initialized)return;initialized=true;if(earPlaylists.length===0)return;
 (window as EarWindow).__lanternEarReceive=receive;(window as EarWindow).__lanternEarFocus=focus;
 window.addEventListener('lantern-stop-lesson-audio',event=>{if((event as CustomEvent).detail!=='ear-listening')pauseEar();});
 document.addEventListener('play',event=>{if(event.target!==player)pauseEar();},true);
 window.addEventListener('pagehide',()=>{if(!host())stopEar();});
 subscribeNativeState(active=>{if(active)refreshEar();else if(!host())pauseEar();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshEar();else if(!host())pauseEar();});
}
function native(command:Command):boolean{
 if(earPlaylists.length===0)return false;const bridge=host();if(!bridge)return false;
 try{const raw=bridge.command(JSON.stringify(command));if(raw)receive(JSON.parse(raw));else if(command.action==='play')patch({playing:false,loading:false,error:true});}
 catch{patch({playing:false,loading:false,error:true});}return true;
}
export function refreshEar(){initialize();native({action:'state'});}
export function observeEarOwner(next:string|null){if(owner!==null&&next!==owner)stopEar();owner=next;}
export function stopEar(){initialize();generation++;player?.pause();player?.removeAttribute('src');player?.load();native({action:'stop'});snapshot=initial();emit();}
export function pauseEar(){initialize();generation++;if(native({action:'pause'}))return;player?.pause();patch({playing:false,loading:false,...(player?{position:player.currentTime}:{})});}
export function playEar(playlist?:number,item=0,position=0){
 initialize();const list=earPlaylists[playlist??snapshot.playlist];
 if(!list||!Number.isInteger(item)||!list.items[item]||!Number.isFinite(position)||position<0||position>=list.items[item].seconds||document.hidden||!isNativeForeground())return;focus();
 if(native({action:'play',...(playlist===undefined?{}:{playlist,item,position})}))return;
 if(playlist!==undefined)patch({playlist,item,position,total:earPlaylists[playlist].seconds});
 if(snapshot.elapsed>=snapshot.total)patch({item:0,position:0});void browserPlay();
}
async function browserPlay(){
 if(!earPlaylists[snapshot.playlist]?.items[snapshot.item])return;
 const version=++generation;
 if(!player){
  player=new Audio();player.preload='none';
  player.addEventListener('timeupdate',()=>patch({position:Math.min(player!.currentTime,earPlaylists[snapshot.playlist].items[snapshot.item].seconds)}));
  player.addEventListener('pause',()=>patch({playing:false}));
  player.addEventListener('ended',()=>{const list=earPlaylists[snapshot.playlist];if(snapshot.item+1<list.items.length){patch({item:snapshot.item+1,position:0});void browserPlay();}else patch({playing:false,position:list.items[snapshot.item].seconds});});
  player.addEventListener('error',()=>patch({playing:false,loading:false,error:true}));
 }
 const current=player,source=earPlaylists[snapshot.playlist].items[snapshot.item].source;patch({loading:true,error:false});
 try{current.pause();if(current.getAttribute('src')!==source||current.error){current.src=source;current.load();}current.currentTime=snapshot.position;await current.play();if(version!==generation){current.pause();return;}patch({playing:true,loading:false});}
 catch{if(version===generation)patch({playing:false,loading:false,error:true});}
}
export const earStore={getSnapshot:()=>snapshot,subscribe:(listener:()=>void)=>{initialize();subscribers.add(listener);return()=>subscribers.delete(listener);}};

