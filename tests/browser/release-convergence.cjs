'use strict';
// Exercise a frozen selected-materials application at the native origin.
// Actual ETS assistant with local TLS and synthetic OS ports; no supplier calls.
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

const {assistantRuntime}=require('../helpers/learning-assistant-runtime.cjs');
const {speechRuntime}=require('../helpers/assistant-speech-runtime.cjs');
const out=process.argv[3]||fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lantern-compiled-convergence-'));
async function run() {
  const assistant=await assistantRuntime();
  const speech=speechRuntime();
  fs.mkdirSync(out,{recursive:true});
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({executablePath: fs.existsSync(chrome) ? chrome : undefined, args: ['--mute-audio']});
  const context = await browser.newContext({viewport: {width: 390, height: 844}});
  const streams = new Set(), errors = [];
  let external = 0, failNext = false, page;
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
    page = await context.newPage();
    await page.exposeFunction('nativeAssistantRequest',raw=>assistant.sendRaw(raw));
    await page.exposeFunction('nativeAssistantCancel',id=>assistant.host.cancel(id));
    await page.exposeFunction('nativeSpeechStart',raw=>speech.raw(raw));
    await page.exposeFunction('nativeSpeechFinish',id=>speech.host.finish(id));
    await page.exposeFunction('nativeSpeechCancel',id=>speech.host.cancel(id));
    assistant.onOutput(value=>{void page.evaluate(v=>window.__LANTERN_ASSISTANT_REPLY__?.(v),value).catch(()=>{});});
    speech.onOutput(value=>{void page.evaluate(v=>window.__LANTERN_ASSISTANT_SPEECH__?.(v),value).catch(()=>{});});
    await page.addInitScript(()=>{
      window.LanternAssistantHost={request:raw=>void window.nativeAssistantRequest(raw),cancel:id=>void window.nativeAssistantCancel(id)};
      window.LanternAssistantSpeechHost={start:raw=>void window.nativeSpeechStart(raw),finish:id=>void window.nativeSpeechFinish(id),cancel:id=>void window.nativeSpeechCancel(id)};
    });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin);
    const card = page.getByRole('region', {name:'磨耳朵'});
    await card.waitFor();
    await page.screenshot({path:path.join(out,"home-390.png")});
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
    await page.screenshot({path:path.join(out,'home-320.png')});
    const question=page.getByRole('textbox',{name:'输入学习问题'});
    assert.equal(speech.events.length,0);
    await question.fill('我的问题');
    await page.getByRole('button',{name:'语音输入',exact:true}).click();
    await page.getByRole('button',{name:'结束语音输入',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'发送问题',exact:true}).isDisabled(),true);
    await page.getByRole('button',{name:'结束语音输入',exact:true}).click();
    await page.getByText('正在转为文字…',{exact:true}).waitFor();
    speech.result('这个例句怎么理解');speech.complete();
    await page.getByText('已转为文字，确认后再发送。',{exact:true}).waitFor();
    assert.equal(await question.inputValue(),'我的问题\n这个例句怎么理解');
    assert.equal(assistant.requests.length,0);
    await page.screenshot({path:path.join(out,'speech-draft-320.png')});
    await page.getByRole('button',{name:'语音输入',exact:true}).click();
    await page.getByRole('button',{name:'结束语音输入',exact:true}).waitFor();
    const canceledEngine=speech.engines.at(-1);
    await page.getByRole('button',{name:'取消',exact:true}).click();
    speech.result('取消后不得追加',true,canceledEngine);speech.complete(canceledEngine);
    assert.equal(await question.inputValue(),'我的问题\n这个例句怎么理解');
    assert.deepEqual(await exerciseData(page),before);
    await question.fill('Explain the selected example.');
    await page.getByRole('button',{name:'发送问题'}).click();
    await page.getByRole('heading',{name:'模型设置',exact:true}).waitFor();
    assert.equal(assistant.requests.length,0);
    await page.getByLabel('服务商',{exact:true}).selectOption('custom');
    await page.getByLabel('API Key',{exact:true}).fill('synthetic-combined-key');
    await page.getByRole('textbox',{name:'模型',exact:true}).fill('synthetic-model');
    await page.getByRole('textbox',{name:'接口地址',exact:true}).fill(assistant.baseUrl);
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await page.getByText('配置已保存',{exact:true}).waitFor();assert.equal(assistant.requests.length,0);
    await page.getByRole('button',{name:'测试连接',exact:true}).click();
    await page.locator('.assistant-form-notice').filter({hasText:'连接成功'}).waitFor();assert.equal(assistant.requests.length,1);
    await page.screenshot({path:path.join(out,'settings-320.png')});
    await page.getByRole('button',{name:'关闭模型设置'}).click();
    assert.equal(await question.inputValue(),'Explain the selected example.');
    await page.getByRole('button',{name:'发送问题'}).click();
    await page.locator('.assistant-answer').filter({hasText:'你好，这是合成回答。'}).waitFor();
    assert.equal(await page.locator('.assistant-turn .assistant-ai-label').innerText(),'AI 生成');
    assert.equal(await page.getByRole('button',{name:/复制|导出|下载/}).count(),0);
    assert.equal(assistant.requests.length,2);
    const sent=JSON.stringify(assistant.requests[1].body);
    for(const forbidden of ['attempts','recordings','checkins',owner.id,owner.username])assert(!sent.includes(forbidden));
    assert.deepEqual(await exerciseData(page),before);
    await page.screenshot({path:path.join(out,'assistant-answer-320.png')});
    await page.getByRole('button',{name:'返回首页',exact:true}).click();
    await page.evaluate(()=>{
      window.updateRequests=[];
      window.LanternUpdateHost={request(id,action){window.updateRequests.push({id,action});return 'ACCEPTED';},cancel(){return 'ACCEPTED';}};
    });
    await page.getByRole('button',{name:'展开导航',exact:true}).click();
    await page.getByRole('button',{name:'设置',exact:true}).click();
    await page.getByRole('button',{name:'关于微光英语',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.updateRequests.length),0);
    await page.getByRole('button',{name:'检查更新',exact:true}).click();
    await page.evaluate(()=>{
      const item=window.updateRequests.at(-1);
      window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:item.id,status:'available'}}));
    });
    await page.getByText('发现新版本',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.updateRequests.length),1);
    await page.getByRole('button',{name:'查看更新',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.updateRequests.at(-1).action),'show');
    await page.evaluate(()=>{
      const item=window.updateRequests.at(-1);
      window.dispatchEvent(new CustomEvent('lantern-app-update',{detail:{id:item.id,status:'dialog'}}));
    });
    await page.getByText('请按华为应用市场提示操作',{exact:true}).waitFor();
    await page.screenshot({path:path.join(out,'about-update-320.png')});
    assert.deepEqual(await exerciseData(page),before);
    assert.equal(external,0);assert.deepEqual(errors,[]);
    const report={status:'PASS_COMPILED_CONVERGENCE',stage:dist,earAudioSources:streams.size,assistantRequests:assistant.requests.length,externalBrowserRequests:external,learningFactsUnchanged:true,
      checks:['actual long-list MP3/pause/71 lines','both legacy short lists/seek','404 retry and 320 layout',
        'actual speech ETS: explicit start/finish adds draft without a model request','cancelled speech drops late transcript',
        'save configuration with no request','explicit native loopback TLS connection test',
        'streamed reply through actual ETS host in full compiled Root with visible AI label/no export action','only chosen question sent/no learning records',
        'same local learning facts before and after','settings/About official update entry: no auto request, explicit check and separate show action'],
      limitations:['Local loopback model and synthetic OS speech/microphone ports; no paid provider request or real microphone',
        'Official store response is synthetic, not device/store acceptance','Native background and lock-screen are separate phone checks','Audition-only materials remain unapproved']};
    fs.writeFileSync(path.join(out,'compiled-interaction-report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
  }catch(error){
    if(page){await page.screenshot({path:path.join(out,'failure.png')});fs.writeFileSync(path.join(out,'failure-dom.txt'),await page.locator('body').innerText());}
    fs.writeFileSync(path.join(out,'compiled-interaction-report.json'),JSON.stringify({status:'FAIL',stage:dist,failure:error.stack,errors,externalBrowserRequests:external},null,2));
    throw error;
  }finally{speech.close();await browser.close();await assistant.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
