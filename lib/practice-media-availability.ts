export type PracticeMediaState='unknown'|'failed'|'retrying'|'ready';
export type PracticeMediaEvent='observe'|'failed'|'retrying'|'ready';
type Entry={generation:number;state:PracticeMediaState};

// A generation belongs to one mounted media source. Observing a replacement
// preserves an existing failure, but invalidates callbacks from its predecessor.
export function createPracticeMediaAvailability(){
 const entries=new Map<string,Entry>();
 return {
  update(key:string,generation:number,event:PracticeMediaEvent){
   const previous=entries.get(key);
   if(event==='observe'){
    if(previous&&generation<previous.generation)return false;
    entries.set(key,{generation,state:previous?.state??'unknown'});return true;
   }
   if(!previous||previous.generation!==generation)return false;
   const state=event==='retrying'?(previous.state==='failed'||previous.state==='retrying'?'retrying':previous.state):event;
   if(state===previous.state)return false;
   entries.set(key,{generation,state});return true;
  },
  blocked(keys:readonly string[]){return keys.some(key=>{const state=entries.get(key)?.state;return state==='failed'||state==='retrying';});},
  state(key:string){return entries.get(key)?.state??'unknown';}
 };
}
