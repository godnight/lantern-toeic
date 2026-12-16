'use strict';
// Exercise the private Vite build at the native origin with a synthetic account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const dist = path.resolve(process.argv[2]);
const origin = 'https://lantern.local';
const owner = {id: 'usr_aaaaaaaa-1111-4111-8111-111111111111', username: 'synthetic_a'};
const key = 'lantern-v1-' + owner.id;
const exerciseData = page => page.evaluate(k => {
  const {attempts, checkins, recordings} = JSON.parse(localStorage.getItem(k)).data;
  return {attempts, checkins, recordings};
}, key);

async function run() {
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({executablePath: fs.existsSync(chrome) ? chrome : undefined, args: ['--mute-audio']});
  const context = await browser.newContext({viewport: {width: 390, height: 844}});
  const streams = new Set(), errors = [];
  let external = 0, failNext = false;
  try {
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { external++; return route.abort(); }
      const file = path.resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return route.fulfill({status: 404, body: ''});
      const bytes = fs.readFileSync(file);
      if (file.endsWith('.mp3')) {
        if (failNext) return route.fulfill({status: 404, body: ''});
        streams.add(path.basename(file));
        const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
        if (range) {
          const start = Number(range[1]), end = range[2] ? Math.min(+range[2], bytes.length - 1) : bytes.length - 1;
          return route.fulfill({status: 206, headers: {'Content-Type': 'audio/mpeg', 'Accept-Ranges':'bytes',
            'Content-Range': 'bytes ' + start + '-' + end + '/' + bytes.length}, body: bytes.subarray(start, end + 1)});
        }
      }
      const types = {'.mp3':'audio/mpeg','.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.png':'image/png','.webp':'image/webp'};
      return route.fulfill({contentType: types[path.extname(file)] || 'application/octet-stream', body: bytes});
    });
    await context.addInitScript(({owner, key}) => {
      window.__earTestAudios=[];const OriginalAudio=window.Audio;window.Audio=function(...args){const audio=new OriginalAudio(...args);window.__earTestAudios.push(audio);return audio;};
      localStorage.setItem(key, JSON.stringify({data:{schemaVersion:2,profile:{name:owner.username,lrGoal:650,
        speakingGoal:130,examDate:'2027-01-15',dailyMinutes:25,timezone:'Asia/Shanghai',theme:'paper',weeklyTarget:4,
        onboarded:true},attempts:[],checkins:[],recordings:[],questionMarks:[],resourceTasks:[]}}));
      window.LanternAuthHost = {request(raw) {
        const op = JSON.parse(raw);
        const caps = {passwordLogin:true, phoneLogin:false, passwordRecovery:false, cloudSync:false};
        const body = op.action === 'session' ? {user:owner, capabilities:caps, session:{validForMs:3600000}} :
          op.action === 'providers' ? {huaweiLogin:false, huaweiBinding:false} : {code:'native-auth-unavailable'};
        queueMicrotask(() => window.__lanternAuthReceive?.({id:op.id, version:op.version,
          status: op.action === 'providers' || op.action === 'session' ? 200 : 503, body}));
      }};
    }, {owner, key});
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin);
    const card = page.getByRole('region', {name:'磨耳朵'});
    await card.waitFor();
    const before = await exerciseData(page);
    await card.getByText('职场短句 · 约10分钟').waitFor();
    await card.getByRole('button',{name:'播放「职场短句」'}).click();
    await page.waitForFunction(()=>window.__earTestAudios.some(a=>!a.paused&&a.currentTime>0.1));
    await card.getByRole('button',{name:'暂停「职场短句」'}).click();
    const paused=await page.evaluate(()=>window.__earTestAudios[0].currentTime);
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(()=>window.__earTestAudios[0].currentTime),paused);
    await card.getByRole('button',{name:'查看本组短句'}).click();
    const sheet=page.getByRole('dialog');
    assert.equal(await sheet.locator('[lang=en]').count(),71);
    await sheet.getByRole('button',{name:/Keep a copy of this document/}).click();
    await page.waitForFunction(()=>window.__earTestAudios.some(a=>!a.paused));
    await card.getByRole('button',{name:'选集'}).click();
    await sheet.getByRole('button',{name:/看图常见动作/}).click();
    await page.waitForFunction(()=>window.__earTestAudios.some(a=>!a.paused&&a.duration>24&&a.duration<25));
    await card.getByRole('button',{name:'查看本组短句'}).click();
    await sheet.getByRole('button',{name:/Two people are arranging/}).click();
    await page.waitForFunction(()=>window.__earTestAudios[0].currentTime>=18.347&&!window.__earTestAudios[0].paused);
    // This compiled browser has no native media SDK: its fallback must pause.
    await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(false));
    assert.equal(await page.evaluate(()=>window.__earTestAudios[0].paused),true);
    await page.evaluate(()=>window.__LANTERN_HARMONY__.onAppState(true));
    await card.getByRole('button',{name:'选集'}).click();failNext=true;
    await sheet.getByRole('button',{name:/办公室日常/}).click();await card.getByRole('status').waitFor();
    failNext=false;await card.getByRole('button',{name:'播放「办公室日常」'}).click();
    await page.waitForFunction(()=>window.__earTestAudios[0].duration>25&&!window.__earTestAudios[0].paused);
    await card.getByRole('button',{name:'暂停「办公室日常」'}).click();
    await page.setViewportSize({width:320,height:568});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(await exerciseData(page),before);assert.equal(external,0);assert.deepEqual(errors,[]);
    console.log(JSON.stringify({status:'PASS_COMPILED_EAR_CARD',audioSources:streams.size,external,limitations:'Native media SDK/background/system controls require separate native and phone acceptance.'}));
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
