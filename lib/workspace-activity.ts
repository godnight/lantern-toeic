import {dayKey,dayOffset,type StudyData} from './study-model';

// Bucket each record once in the learner's time zone. Today's rows keep their
// source order, including repeats, and a zero-minute check-in still counts.
export function workspaceActivity(
 {attempts,recordings,checkins}:Pick<StudyData,'attempts'|'recordings'|'checkins'>,
 today:string,timezone:string
){
 const week=Array.from({length:7},(_,i)=>({date:dayOffset(today,i-6),minutes:0,started:false}));
 const byDate=new Map(week.map(day=>[day.date,day]));
 for(const checkin of checkins){
  const day=byDate.get(checkin.date);
  if(day){day.minutes+=checkin.minutes;day.started=true;}
 }
 function recordActivity({createdAt}:{createdAt:string}){
  const date=dayKey(createdAt,timezone);
  const day=byDate.get(date);
  if(day)day.started=true;
  return date===today;
 }
 const todayAttempts=attempts.filter(recordActivity);
 const todayRecordings=recordings.filter(recordActivity);
 return {week,todayAttempts,todayRecordings,todayMinutes:week[6].minutes};
}
