'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const React=require('react'),jsx=require('react/jsx-runtime');
const {renderToStaticMarkup}=require('react-dom/server');
const {createSourceLoader}=require('./helpers/actual-source-loader.cjs');
const root=path.resolve(__dirname,'..');
let nativeBackCalls=0;
const loader=createSourceLoader({root,imports:{
  react:React,'react/jsx-runtime':jsx,'lucide-react':require('lucide-react'),
  '@/lib/native-host':{registerNativeBack(){nativeBackCalls++;return ()=>{};}},
  '@/components/ui/dialog':Object.fromEntries(['Dialog','DialogContent','DialogHeader','DialogTitle','DialogDescription'].map(name=>[name,()=>null])),
  '@/lib/ui-theme':{UI_THEME_META:{paper:{name:'纸白'}}},'./ui-theme':{ThemeChooser:()=>null},
}});
const {AboutSettings}=loader.load('app/learn/personal-settings.tsx');
const {PublicInfoPage}=loader.load('app/learn/legal-pages.tsx');
const render=(component,props)=>renderToStaticMarkup(React.createElement(component,props));
const assertRegistration=html=>{
  assert.match(html,/App备案号：<span>浙ICP备2026102851号-1A<\/span>/);
  assert.match(html,/<a href="https:\/\/beian\.miit\.gov\.cn\/" target="_blank" rel="noopener noreferrer">工信部备案查询<\/a>/);
  assert.ok(html.indexOf('浙ICP备2026102851号-1A')<html.indexOf('工信部备案查询'));
};
test('native launcher and ability still resolve the shared label without changing application identity',()=>{
  const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
  const app=read('harmony/AppScope/app.json5').app;
  const module=read('harmony/entry/src/main/module.json5').module;
  const strings=read('harmony/AppScope/resources/base/element/string.json').string;
  assert.equal(app.bundleName,'com.lantern.toeic');
  assert.equal(app.versionName,read('release-manifest.json').version);
  assert.equal(app.versionCode,20099);
  const rendered=render(AboutSettings,{version:app.versionName,versionCode:app.versionCode,buildId:'fixture',nativeMode:true,onSources(){},onInstall(){}});
  assert.ok(rendered.includes('v'+app.versionName+' / '+app.versionCode));
  assert.equal(app.icon,'$media:app_icon');
  assert.equal(module.abilities[0].icon,app.icon);
  assert.equal(module.abilities[0].startWindowIcon,'$media:start_window_icon');
  assert.equal(app.label,'$string:app_name');
  assert.equal(module.abilities[0].label,app.label);
  assert.equal(strings.find(item=>item.name==='app_name').value,'微光英语');
});
test('About shows the full App filing and preserves native version and build identity',()=>{
  const html=render(AboutSettings,{version:'0.4.10',versionCode:20081,buildId:'synthetic_build',nativeMode:true,onSources(){},onInstall(){}});
  assert.match(html,/<h1>关于微光英语<\/h1>/);
  assert.match(html,/v0\.4\.10 \/ 20081/);
  assert.match(html,/synthetic_build/);
  assert.match(html,/TOEIC 是 ETS 注册商标/);
  assertRegistration(html);
});
test('Web About keeps its own version presentation while sharing filing information',()=>{
  const html=render(AboutSettings,{version:'0.4.10',nativeMode:false,onSources(){},onInstall(){}});
  assert.match(html,/网页版/);
  assert.doesNotMatch(html,/构建标识/);
  assertRegistration(html);
});
test('About offers an idle native update check and keeps the web channel closed without reporting success',()=>{
  for(const nativeMode of [true,false]){
    const html=render(AboutSettings,{version:'0.4.10-preview',versionCode:20081,buildId:'fixture',nativeMode,onSources(){},onInstall(){}});
    const state=nativeMode?'<div class="v040-native-update"><button type="button">检查更新</button></div>':'版本检查尚未开放';
    assert.ok(html.includes('<div><dt>应用更新</dt><dd>'+state+'</dd></div>'));
    assert.match(html,/v0\.4\.10-preview/);
    assert.equal(html.includes('20081'),nativeMode);
    assert.doesNotMatch(html,/已是最新版本|新版本已准备好|前往应用市场|发现新版本|查看更新|正在检查/);
    assert.equal((html.match(/<button\b[^>]*>[^<]*(?:更新|检查)/g)??[]).length,nativeMode?1:0);
    assert.doesNotMatch(html,/<a\b[^>]*>[^<]*(?:更新|检查)/);
  }
});
for(const kind of ['privacy','terms','support'])test(`public ${kind} page exposes filing information without account or native access`,()=>{
  const before=nativeBackCalls,html=render(PublicInfoPage,{kind});
  assertRegistration(html);
  assert.equal(nativeBackCalls,before);
  if(kind!=='support')assert.doesNotMatch(html,/微光托业/);
});
test('only the approved support and closure draft URIs are accepted by the native mail allowlist',()=>{
  const source=fs.readFileSync(path.join(root,'harmony/entry/src/main/ets/pages/Index.ets'),'utf8');
  const fragment=source.slice(source.indexOf('const SUPPORT_MAILTO:'),source.indexOf('// Process-local diagnostic budget'));
  assert.ok(fragment.includes('function isSupportMailto'));
  const ts=require('typescript'),native={exports:{}};
  const output=ts.transpileModule(fragment+'\nexports.accept=isSupportMailto;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  require('node:vm').runInNewContext(output,native);
  const {SUPPORT_MAILTO,CLOSURE_MAILTO}=loader.load('app/learn/legal-pages.tsx');
  assert.equal(native.exports.accept(CLOSURE_MAILTO),true);
  assert.equal(native.exports.accept(CLOSURE_MAILTO+'&body=unexpected'),false);
  assert.equal(native.exports.accept(SUPPORT_MAILTO),true);
  assert.equal(native.exports.accept(SUPPORT_MAILTO+'&body=unexpected'),false);
});
