import type {Question} from './study-model';
import {questionContentHash} from './study-model';
import type {PracticeTaskOrigin} from './practice-task';
import {CAPACITY_DAILY_INPUT} from './capacity-daily-input';

export type CapacityReadingTask={label:string;origin:PracticeTaskOrigin;groupCount:number;questions:Question[]};
export type ReadingGroup=CapacityReadingTask&{id:string;part:number};
export type MissingListeningGroup={id:string;label:string;part:number;questionCount:number};
export type ReadingSlot={day:string;name:string;groups:ReadingGroup[];missing?:MissingListeningGroup[];task:CapacityReadingTask|null};
export type ReadingCourse={plans:{id:string;name:string;weeks:{week:number;slots:ReadingSlot[]}[]}[];groups:ReadingGroup[];attribution:string};
export type DailyAudioTrack={url:string;sourceId:string};
export const READING_TASK:CapacityReadingTask|null=null;
export const READING_COURSE=CAPACITY_DAILY_INPUT.reading;
export const LISTENING_COURSE=CAPACITY_DAILY_INPUT.listening;
const tracks=new Map(CAPACITY_DAILY_INPUT.tracks.map(({question,track})=>[question.id,{hash:questionContentHash(question),track}]));
export function getDailyListeningTrack(question:Question):DailyAudioTrack|null{
  const row=tracks.get(question.id);
  return row&&row.hash===questionContentHash(question)?row.track:null;
}
