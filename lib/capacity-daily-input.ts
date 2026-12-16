import type {ReadingCourse,DailyAudioTrack} from './capacity-reading-edition';
import type {Question} from './study-model';

export type CapacityDailyInput={reading:ReadingCourse|null;listening:ReadingCourse|null;
  tracks:{question:Question;track:DailyAudioTrack}[]};
// Explicit release selection supplies this value. Ordinary builds select none.
export const CAPACITY_DAILY_INPUT:CapacityDailyInput={reading:null,listening:null,tracks:[]};
