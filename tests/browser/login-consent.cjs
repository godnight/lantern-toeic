'use strict';
// Exercise the actual shared panels, PhoneFlow and legal reader, without a network or a real account.
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {build}=require('esbuild');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PublicInfoBoundary} from './app/learn/legal-pages';
import {AccountPanel} from './app/account/account-panel';
import PhoneFlow from './app/account/phone-flow';
window.actions=[];
const record=name=>window.actions.push(name);
const noop=()=>{};
const transport={request:async(action,body)=>{
 if(action==='status')return {status:200,body:{capabilities:{phoneLogin:true,phoneBinding:true}}};
 record(action);
 return {status:202,body:{...body,challengeId:'t'.repeat(32),expiresAt:new Date(Date.now()+60000).toISOString(),resendAt:new Date().toISOString()}};
}};
function Host(){
 const [purpose,open]=useState(null);
 const member=location.search==='?member';
 const state={status:'ready',user:member?{id:'usr_a',username:'learner'}:null,capabilities:{passwordLogin:true},unavailable:false,message:'',access:{epoch:1,canAccess:()=>true,assertAccess:()=>true}};
 const form=purpose?<PhoneFlow purpose={purpose} transport={transport} onMutation={async p=>record('phone-'+p)}/>:null;
 return <PublicInfoBoundary><AccountPanel nativeLogin simplified={!member} state={state}
  onSubmit={async mode=>record(mode)} onRecheck={noop} onLogout={noop} onEnter={noop}
  huawei={{login:true,binding:true,onLogin:()=>record('huawei'),onBind:()=>record('bind')}}
  phone={{login:true,binding:true,form,onOpen:open,onClose:()=>open(null)}}/></PublicInfoBoundary>
}
createRoot(document.getElementById('root')).render(<Host/>);`;
async function main(){
 const buildResult=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'app.js',
   alias:{'@':root},format:'iife',platform:'browser',jsx:'automatic',target:'es2022',define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'}});
 const code=buildResult.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const chrome=process.env.LANTERN_BROWSER_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome'].find(f=>fs.existsSync(f));
 const browser=await chromium.launch({headless:true,executablePath:chrome});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844}});
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on('pageerror',error=>errors.push(error.message));
  await p.route('**/*',r=>{
   if(r.request().isNavigationRequest()&&new URL(r.request().url()).origin==='https://lantern.local')
    return r.fulfill({contentType:'text/html',body:'<!doctype html><html><body><div id="root"></div></body></html>'});
   if(!r.request().url().endsWith('/icons/login-approved.png'))errors.push('unexpected request');
   return r.abort();
  });
  const start=async(member=false)=>{await p.goto('https://lantern.local/'+(member?'?member':''));await p.addScriptTag({content:code});await p.locator('main').waitFor();};
  const button=name=>p.getByRole('button',{name,exact:true});
  const consent=p.getByRole('checkbox',{name:'我已阅读并同意用户协议和隐私政策'});
  const calls=async(...expected)=>assert.deepEqual(await p.evaluate(()=>window.actions),expected);
  await start();
  for(const label of ['隐私政策','用户协议']){
   assert.equal(await consent.isChecked(),false);
   await p.getByRole('link',{name:label,exact:true}).click();
   await p.locator('.v041-public-info-dialog').waitFor();
   await p.goBack();
   await p.locator('.v041-public-info-dialog').waitFor({state:'hidden'});
   assert.equal(await consent.isChecked(),false);
  }
  await button('华为账号登录').click();await calls();
  await p.getByRole('alert').filter({hasText:'请先阅读'}).waitFor();
  await consent.check();await button('华为账号登录').click();await calls('huawei');
  await start();await button('账号密码登录').click();
  for(const mode of ['login','register']){
   if(mode==='register')await button('注册账号').click();
   await p.locator('[name=username]').fill('synthetic_learner');
   await p.locator('[name=password]').fill('synthetic12');
   if(mode==='register')await p.locator('[name=confirmation]').fill('synthetic12');
   await consent.uncheck();
   await p.locator('[name=password]').press('Enter');
   await calls(...(mode==='login'?[]:['login']));
   await consent.check();await button(mode==='login'?'登录':'注册').click();
   await calls(...(mode==='login'?['login']:['login','register']));
  }
  await start();await button('手机号验证码登录').click();
  await p.locator('input[type=tel]').fill('138'+'0'.repeat(8));
  await button('发送验证码').click();await calls();
  await consent.check();await button('发送验证码').click();await calls('challenge');
  await p.locator('input[name=code]').fill('123456');await consent.uncheck();
  await button('使用验证码登录').click();await button('重新发送验证码').click();await calls('challenge');
  await consent.check();await button('使用验证码登录').click();await calls('challenge','phone-login');
  await start(true);assert.equal(await consent.count(),0);
  await button('切换账号').click();await button('华为账号登录').click();await calls();
  await consent.check();await button('取消切换').click();await button('切换账号').click();
  assert.equal(await consent.isChecked(),false);
  await consent.check();await button('华为账号登录').click();await calls('huawei');
  await start(true);await button('绑定手机号').click();await p.locator('input[type=tel]').waitFor();
  assert.equal(await consent.count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: consent, legal reader, password/register Enter, Huawei, SMS send/resend/verify, account switch, bind');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
