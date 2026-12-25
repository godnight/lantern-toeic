'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const {root,workspaceDeclarations}=require('./helpers/lr-entry-harness.cjs');

const restricted={hasThemeScenes:true,whaleThemesOnly:true};
const offered=['paper','crystal','whale-bay','whale-moon'];
const all=['paper','crystal','hollow','silk','whale-bay','whale-moon'];
function product(edition){
  const document={documentElement:{dataset:{},style:{}},body:{dataset:{},style:{}}};
  const {load}=createSourceLoader({root,globals:{document},imports:{
    react:React,'react/jsx-runtime':require('react/jsx-runtime'),'lucide-react':require('lucide-react'),
    '@/lib/public-course-edition':{PUBLIC_COURSE_EDITION:edition,INCLUDE_THEME_ART:!edition}
  }});
  const ui=load('app/learn/ui-theme.tsx'),display=load('lib/theme-display.ts');
  function picker(theme,onChange=()=>assert.fail('Unsolicited theme change')){
    const element=ui.ThemeChooser({theme,onChange});
    const buttons=React.Children.toArray(element.props.children);
    const id=button=>button.props['data-theme-choice'];
    return {markup:renderToStaticMarkup(element),ids:buttons.map(id),
      selected:buttons.filter(b=>b.props['aria-pressed']).map(id),
      click:theme=>buttons.find(b=>id(b)===theme).props.onClick()};
  }
  return {ui,display,load,document,picker};
}

for(const old of ['hollow','silk']){
  test('restricted '+old+' displays night without overwriting the stored preference',()=>{
    const {load,display,picker,document}=product(restricted);
    const {EMPTY_DATA}=load('lib/study-model.ts');
    const {createStudyBackup,restoreStudyBackup}=load('lib/study-backup.ts');
    const {applyDocumentTheme,UI_THEME_META}=load('lib/ui-theme.ts');
    const profile=Object.freeze({...EMPTY_DATA.profile,theme:old});
    const writes=[];
    const {displayTheme,changeTheme}=workspaceDeclarations(['displayTheme','changeTheme'],{
      ...display,profile,saveTheme:value=>writes.push(value)
    });
    assert.equal(displayTheme,'crystal');
    assert.equal(UI_THEME_META[displayTheme].name,'夜间');
    applyDocumentTheme(displayTheme);
    for(const target of [document.documentElement,document.body]){
      assert.equal(target.dataset.uiTheme,'night');
      assert.equal(target.style.colorScheme,'dark');
    }
    const view=picker(old,changeTheme);
    assert.deepEqual(view.ids,offered);
    assert.deepEqual(view.selected,['crystal']);
    assert.match(view.markup,/夜间，正在使用/);
    assert.doesNotMatch(view.markup,/空洞骑士|丝之歌|hollow|silk/);
    assert.equal(view.markup.match(/<img /g)?.length,2);
    view.click('crystal');
    changeTheme('crystal');
    changeTheme(old);
    assert.deepEqual(writes,[]);
    const backup=createStudyBackup({...EMPTY_DATA,profile});
    assert.equal(backup.profile.theme,old);
    assert.equal(restoreStudyBackup(EMPTY_DATA,backup,true).profile.theme,old);
    view.click('whale-bay');
    assert.deepEqual(writes,['whale-bay']);
  });

  test('restricted '+old+' uses no old foreground or background assets',()=>{
    const {ui}=product(restricted);
    for(const scene of ['todayHero','todayRest','vocabularyOverview','reviewOverview','progressOverview','practiceOverview','resourceLibrary','wordComplete']){
      const markup=renderToStaticMarkup(React.createElement(ui.ThemeScene,{theme:old,scene}));
      assert.match(markup,/data-scene-source="neutral-crystal"/);
      assert.doesNotMatch(markup,/<img |hollow|silk/);
    }
    for(const nav of ['today','vocabulary','review','progress','train','resources','themes','settings']){
      assert.equal(ui.workspaceSceneBackdrop(old,nav),null);
    }
  });
}

test('all four allowed choices remain selectable and keep their own selection',()=>{
  const {picker,display}=product(restricted);
  for(const theme of offered){
    assert.equal(display.displayThemeFor(theme),theme);
    const view=picker(theme);
    assert.deepEqual(view.ids,offered);
    assert.deepEqual(view.selected,[theme]);
    view.click(theme);
  }
});

test('Web, private and earlier editions retain all six IDs unless explicitly restricted',()=>{
  for(const edition of [null,{hasThemeScenes:true},{hasThemeScenes:true,whaleThemesOnly:false}]){
    const {picker,display}=product(edition);
    for(const theme of all){
      assert.equal(display.displayThemeFor(theme),theme);
      const view=picker(theme);
      assert.deepEqual(view.ids,all);
      assert.deepEqual(view.selected,[theme]);
      assert.match(view.markup,/空洞骑士/);
      assert.match(view.markup,/丝之歌/);
    }
  }
});
