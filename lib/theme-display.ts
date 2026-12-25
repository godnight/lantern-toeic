import {PUBLIC_COURSE_EDITION} from '@/lib/public-course-edition';
import type {Theme} from './study-model';

export function isThemeOffered(theme:Theme):boolean {
  if(PUBLIC_COURSE_EDITION?.whaleThemesOnly===true){
    return theme==='paper'||theme==='crystal'||theme==='whale-bay'||theme==='whale-moon';
  }
  return true;
}

/** Presentation only. Keep the original ID in profiles, sync and backups. */
export function displayThemeFor(theme:Theme):Theme {
  return isThemeOffered(theme)?theme:'crystal';
}
