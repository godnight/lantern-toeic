// The public compiler replaces this module using its selected course inventory.
// Private builds use their existing catalogues and assets.
export const INCLUDE_THEME_ART=true;
export const PUBLIC_COURSE_EDITION:{
  wordCount:number;
  attributions:readonly string[];
  hasLoginBrand:boolean;
  /** Exact selected scene inventory; never enables private icons or login art. */
  hasThemeScenes?:boolean;
  /** Limit choices in this Harmony edition without migrating stored preferences. */
  whaleThemesOnly?:boolean;
  /** Build-derived complete vocabulary and current recording coverage. */
  hasCompleteVocabularyPlans?:boolean;
  /** Only entries admitted into this build count, never private cached feeds. */
  hasDiscoveryContent?:boolean;
}|null=null;
