import type {Theme} from '@/lib/study-model';
import type {ThemeSceneKind} from './ui-theme';

type SceneAsset={id:string;position:string;contain?:boolean;path?:string;background?:string;mobilePath?:string};
export const ASSETS:Record<string,SceneAsset>={
  'hollow-home':{id:'hollow-home',position:'70% 52%',background:"image-set(url('/phase2-theme/dirtmouth-hd-1x.webp') 1x,url('/phase2-theme/dirtmouth-hd-2x.webp') 2x,url('/phase2-theme/dirtmouth-hd-3x.webp') 3x)"},
  'hollow-rain':{id:'hollow-rain',position:'56% 48%'},
  'hollow-lake':{id:'hollow-lake',position:'50% 50%',contain:true},
  'hollow-station':{id:'hollow-station',position:'60% 54%'},
  'greenpath':{id:'greenpath',position:'50% 50%',path:'/images/maps/greenpath.webp',mobilePath:'/images/maps/greenpath-mobile.webp'},
  'white-palace':{id:'white-palace',position:'50% 50%',path:'/images/maps/white-palace.webp'},
  'crystal-peak':{id:'crystal-peak',position:'50% 50%',path:'/images/maps/crystal-peak.webp'},
  'silk-home':{id:'silk-home',position:'30% 52%'},
  'silk-forest':{id:'silk-forest',position:'55% 47%'},
  'silk-library':{id:'silk-library',position:'60% 48%'},
  'silk-calm':{id:'silk-calm',position:'44% 48%',contain:true},
  'crimson-bell-tower':{id:'crimson-bell-tower',position:'50% 50%',path:'/images/lantern-crimson-bell-tower.webp'},
  'greymoor':{id:'greymoor',position:'50% 50%',path:'/images/maps/greymoor.webp',mobilePath:'/images/maps/greymoor-mobile.webp'},
  'snowy-ridge':{id:'snowy-ridge',position:'50% 50%',path:'/images/themes-v3/snowy-ridge-wide.webp'},
  'whale-bay-home':{id:'whale-bay-home',position:'72% 48%',contain:true,path:'/images/whale-themes/whale-bay-home.webp'},
  'whale-moon-home':{id:'whale-moon-home',position:'72% 48%',contain:true,path:'/images/whale-themes/whale-moon-home.webp'},
  'whale-bay-study':{id:'whale-bay-study',position:'50% 50%',path:'/images/whale-themes/whale-bay-study.webp'},
  'whale-moon-study':{id:'whale-moon-study',position:'50% 50%',path:'/images/whale-themes/whale-moon-study.webp'},
  'bay-word-lighthouse':{id:'bay-word-lighthouse',position:'50% 12%',path:'/images/whale-scenes-20261115/bay-word-lighthouse.webp'},
  'bay-progress-cliff':{id:'bay-progress-cliff',position:'50% 32%',path:'/images/whale-scenes-20261115/bay-progress-cliff.webp'},
  'bay-resource-bookshop':{id:'bay-resource-bookshop',position:'50% 36%',path:'/images/whale-scenes-20261115/bay-resource-bookshop.webp'},
  'bay-practice-dawn-pier':{id:'bay-practice-dawn-pier',position:'50% 50%',path:'/images/whale-scenes-20261115/bay-practice-dawn-pier.webp'},
  'bay-review-tide-garden':{id:'bay-review-tide-garden',position:'50% 50%',path:'/images/whale-scenes-20261115/bay-review-tide-garden.webp'},
  'moon-review-moonlit-cove':{id:'moon-review-moonlit-cove',position:'50% 50%',path:'/images/whale-scenes-20261115/moon-review-moonlit-cove.webp'},
  'moon-progress-star-observatory':{id:'moon-progress-star-observatory',position:'50% 50%',path:'/images/whale-scenes-20261115/moon-progress-star-observatory.webp'},
  'moon-word-gallery':{id:'moon-word-gallery',position:'50% 45%',path:'/images/whale-scenes-20261115/moon-word-gallery.webp'},
  'moon-practice-reef':{id:'moon-practice-reef',position:'50% 12%',path:'/images/whale-scenes-20261115/moon-practice-reef.webp'},
  'moon-resource-bookshop':{id:'moon-resource-bookshop',position:'50% 21%',path:'/images/whale-scenes-20261115/moon-resource-bookshop.webp'}
};
const hollowSlots:Record<ThemeSceneKind,string>={todayHero:'hollow-home',todayRest:'hollow-lake',vocabularyOverview:'greenpath',reviewOverview:'white-palace',progressOverview:'crystal-peak',practiceOverview:'hollow-rain',resourceLibrary:'hollow-station',wordComplete:'hollow-home'};
const silkSlots:Record<ThemeSceneKind,string>={todayHero:'silk-home',todayRest:'silk-calm',vocabularyOverview:'silk-forest',reviewOverview:'greymoor',progressOverview:'snowy-ridge',practiceOverview:'crimson-bell-tower',resourceLibrary:'silk-library',wordComplete:'silk-home'};
const baySlots:Record<ThemeSceneKind,string>={todayHero:'whale-bay-study',todayRest:'whale-bay-home',vocabularyOverview:'bay-word-lighthouse',reviewOverview:'bay-review-tide-garden',progressOverview:'bay-progress-cliff',practiceOverview:'bay-practice-dawn-pier',resourceLibrary:'bay-resource-bookshop',wordComplete:'whale-bay-home'};
const moonSlots:Record<ThemeSceneKind,string>={todayHero:'whale-moon-study',todayRest:'whale-moon-home',vocabularyOverview:'moon-word-gallery',reviewOverview:'moon-review-moonlit-cove',progressOverview:'moon-progress-star-observatory',practiceOverview:'moon-practice-reef',resourceLibrary:'moon-resource-bookshop',wordComplete:'whale-moon-home'};
export function sceneAsset(theme:Theme,slot:ThemeSceneKind):SceneAsset|null{
  if(theme==='hollow')return ASSETS[hollowSlots[slot]];
  if(theme==='silk')return ASSETS[silkSlots[slot]];
  if(theme==='whale-bay')return ASSETS[baySlots[slot]];
  if(theme==='whale-moon')return ASSETS[moonSlots[slot]];
  return null;
}
// Character illustrations belong only to the page-owned foreground frames.
// Backgrounds and the word-completion/chooser artwork retain their existing assets.
const WHALE_CHARACTER_SCENES:Readonly<Record<'whale-bay'|'whale-moon',Partial<Record<ThemeSceneKind,string>>>>={
  'whale-bay':{todayRest:'bay-01-today',vocabularyOverview:'bay-02-vocabulary',practiceOverview:'bay-03-practice',reviewOverview:'bay-04-review',progressOverview:'bay-05-progress',resourceLibrary:'bay-06-discover'},
  'whale-moon':{todayRest:'moon-01-today',vocabularyOverview:'moon-02-vocabulary',practiceOverview:'moon-03-practice',reviewOverview:'moon-04-review',progressOverview:'moon-05-progress',resourceLibrary:'moon-06-discover'}
};
export function foregroundSceneAsset(theme:Theme,slot:ThemeSceneKind):SceneAsset|null{
  const id=theme==='whale-bay'||theme==='whale-moon'?WHALE_CHARACTER_SCENES[theme][slot]:undefined;
  return id?{id,position:'50% 50%',contain:true,path:`/images/whale-character-scenes-20261122/${id}.webp`}:sceneAsset(theme,slot);
}
