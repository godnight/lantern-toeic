'use client';

import {useState} from 'react';
import type {CSSProperties} from 'react';
import {Check} from 'lucide-react';
import type {Theme} from '@/lib/study-model';
import {UI_THEME_ORDER,UI_THEME_META,PRIVATE_BRAND} from '@/lib/ui-theme';
import {displayThemeFor,isThemeOffered} from '@/lib/theme-display';
import {ASSETS,sceneAsset,foregroundSceneAsset} from './theme-art';
import {INCLUDE_THEME_ART,PUBLIC_COURSE_EDITION} from '@/lib/public-course-edition';

const sceneArtEnabled=INCLUDE_THEME_ART||PUBLIC_COURSE_EDITION?.hasThemeScenes===true;

export type ThemeMotifProps = {theme:Theme};
export type ThemeBrandMarkProps = {size?:number;className?:string};

/** Keep the existing approved brand asset; scene art is a separate component. */
export function ThemeBrandMark({size=40,className=''}:ThemeBrandMarkProps){
  if(!INCLUDE_THEME_ART)return PUBLIC_COURSE_EDITION?.hasLoginBrand?
    <img className={className} src="/icons/login-approved.png" width={size} height={size} alt=""/>:null;
  return <img className={`phase2-brand-mark ${className}`.trim()}
    src={PRIVATE_BRAND.src}
    srcSet={PRIVATE_BRAND.srcSet}
    sizes={`${size}px`} width={size} height={size} alt="" aria-hidden="true" decoding="async"/>;
}

export type ThemeSceneKind='todayHero'|'todayRest'|'vocabularyOverview'|'reviewOverview'|'progressOverview'|'practiceOverview'|'resourceLibrary'|'wordComplete';
type LegacySceneKind='blue-lake'|'dirtmouth'|'home'|'ambient'|'resources'|'calm';
export type ThemeSceneProps={theme:Theme;scene?:ThemeSceneKind|LegacySceneKind;caption?:string;className?:string;loading?:'eager'|'lazy'};
const LEGACY_SCENE:Record<LegacySceneKind,ThemeSceneKind>={home:'todayHero','blue-lake':'todayRest',dirtmouth:'wordComplete',ambient:'practiceOverview',resources:'resourceLibrary',calm:'reviewOverview'};
const PAGE_SCENE:Readonly<Record<string,ThemeSceneKind>>={today:'todayHero',vocabulary:'vocabularyOverview',review:'reviewOverview',progress:'progressOverview',train:'practiceOverview',resources:'resourceLibrary',profile:'resourceLibrary',themes:'resourceLibrary',about:'resourceLibrary',settings:'resourceLibrary'};
/** Backgrounds retain the existing page-purpose map independently of foreground art. */
export function workspaceSceneBackdrop(preference:Theme,nav:string,discoveryFeedActive=false):{id:string;background:string;mobileBackground:string}|null{
  if(!sceneArtEnabled||nav==='resources'&&discoveryFeedActive)return null;
  const theme=displayThemeFor(preference);
  const slot=PAGE_SCENE[nav]??(theme==='whale-bay'||theme==='whale-moon'?'resourceLibrary':null);
  if(!slot)return null;
  const asset=sceneAsset(theme,slot);if(!asset)return null;
  const path=asset.path??`/design-r1/${asset.id}.webp`;
  const background=asset.background??`url('${path}')`;
  return {id:asset.id,background,mobileBackground:asset.mobilePath?`url('${asset.mobilePath}')`:background};
}

/** The page decides which slot exists; every theme keeps the same image frame. */
export function ThemeScene({theme:preference,scene='todayHero',caption,className='',loading}:ThemeSceneProps){
  const theme=displayThemeFor(preference);
  const slot=scene in LEGACY_SCENE?LEGACY_SCENE[scene as LegacySceneKind]:scene as ThemeSceneKind;
  const asset=sceneArtEnabled?foregroundSceneAsset(theme,slot):null;
  // A new asset selection starts a fresh load, even when returning to a prior
  // asset. The generation also rejects errors from an earlier, detached image.
  const selectedId=asset?.id??`neutral-${theme}`;
  const [imageState,setImageState]=useState(()=>({id:selectedId,generation:0,failed:false}));
  let current=imageState;
  if(imageState.id!==selectedId){current={id:selectedId,generation:imageState.generation+1,failed:false};setImageState(current);}
  const generation=current.generation,failed=!!asset&&current.failed;
  const neutral=asset===null;
  return <figure className={`phase2-scene-window v041-theme-scene v041-theme-scene--${slot}${asset?.contain?' v041-theme-scene--contain':''}${neutral?` v041-theme-neutral v041-theme-neutral--${theme}`:''} ${className}`.trim()}
    data-scene={slot} data-scene-source={asset?.id??`neutral-${theme}`} data-scene-status={failed?'unavailable':'available'} aria-hidden={caption?undefined:true}
    style={{'--scene-position':asset?.position??'50% 50%'} as CSSProperties}>
    {neutral?<><span className="v041-neutral-page"/><span className="v041-neutral-light"/></>:failed?<div className="v041-scene-placeholder" aria-hidden="true"><span/></div>:<img
      src={asset.path??`/design-r1/${asset.id}.webp`} width={1672} height={941} alt=""
      loading={loading??(slot==='todayHero'?'eager':'lazy')} fetchPriority={slot==='todayHero'?'high':'auto'} decoding="async"
      onError={()=>setImageState(previous=>previous.id===asset.id&&previous.generation===generation?{...previous,failed:true}:previous)}/>}
    {caption&&<figcaption>{caption}</figcaption>}
  </figure>;
}

/** The page scene replaces repeated logo ornaments in ordinary headings. */
export function ThemeMotif(_props:ThemeMotifProps){return null;}

export type ThemeChooserProps={theme:Theme;onChange:(theme:Theme)=>void;disabled?:boolean};

/** One real theme change action; the parent remains the only persisted-state writer. */
export function ThemeChooser({theme,onChange,disabled=false}:ThemeChooserProps){
  const displayTheme=displayThemeFor(theme);
  return <div className="ui-theme-chooser v041-theme-chooser" role="group" aria-label="界面主题">
    {UI_THEME_ORDER.filter(isThemeOffered).map(candidate=>{
      const selected=displayTheme===candidate;
      const art=!sceneArtEnabled?null:candidate==='hollow'?ASSETS['hollow-home']:candidate==='silk'?ASSETS['silk-home']:candidate==='whale-bay'||candidate==='whale-moon'?ASSETS[candidate+'-home']:null;
      return <button key={candidate} type="button" className="ui-theme-card v041-theme-option"
        data-theme-choice={candidate} aria-pressed={selected} disabled={disabled}
        aria-label={`${UI_THEME_META[candidate].name}${selected?'，正在使用':''}`}
        onClick={()=>{if(!selected)onChange(candidate);}}>
        <span className={`v041-theme-thumb v041-theme-thumb--${candidate}`} aria-hidden="true">
          {art&&<img src={art.path??`/design-r1/${art.id}.webp`} style={{objectPosition:art.position}} width={1672} height={941} alt="" loading="lazy" decoding="async" onError={event=>{event.currentTarget.style.visibility='hidden';}}/>}
        </span>
        <span className="v041-theme-option-name"><strong>{UI_THEME_META[candidate].name}</strong><span className="v041-theme-check" aria-hidden="true">{selected&&<Check size={18}/>}</span></span>
      </button>;
    })}
  </div>;
}
