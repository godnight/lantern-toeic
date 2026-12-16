export type EarTranscriptLine = {id?:string;at:number;en:string;zh:string;usAt?:number;ukAt?:number};
export type EarTranscriptPlaylist = {
 repetitions:number;
 items:readonly {seconds:number;lines:readonly EarTranscriptLine[]}[];
};

/** One displayed row per sentence, independent of repeats or the number of files. */
export function earTranscriptRows(playlist:EarTranscriptPlaylist) {
 const count=playlist.items.length/playlist.repetitions;
 return playlist.items.slice(0,count).flatMap((item,itemIndex)=>
  item.lines.map((line,lineIndex)=>({...line,item:itemIndex,line:lineIndex})));
}

/** Media position is authoritative, including seeks and native foreground refreshes. */
export function earTranscriptPosition(playlist:EarTranscriptPlaylist,item:number,position:number) {
 const count=playlist.items.length/playlist.repetitions;
 const current=playlist.items[item];
 if(!current||!Number.isFinite(position)||position<0||!Number.isInteger(count)||count<1)return null;
 const baseItem=item%count;
 let within=0;
 for(let index=1;index<current.lines.length;index++) {
  if(position<current.lines[index].at)break;
  within=index;
 }
 const preceding=playlist.items.slice(0,baseItem).reduce((sum,entry)=>sum+entry.lines.length,0);
 return {index:preceding+within,round:Math.floor(item/count)+1};
}
