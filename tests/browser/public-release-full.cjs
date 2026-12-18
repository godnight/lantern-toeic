'use strict';
// node tests/browser/public-release-full.cjs <stage> <material-manifest SHA-256>
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash,randomBytes}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {hostRuntime,response}=require('../helpers/native-auth-host-runtime.cjs');
const root=path.resolve(__dirname,'../..');
const appOrigin='https://lantern.local';
const user={id:'usr_bbbbbbbb-1111-4111-8111-111111111111',username:'full_public_synthetic'};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const normalize=s=>s.replace(/\*\*/g,'').replace(/\s+/g,' ').trim();
const mediaTypes={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.mp3':'audio/mpeg','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2'};
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function nav(page,name){
  const drawer=page.locator('#workspace-drawer');
  if(await drawer.getAttribute('aria-hidden')==='true')await button(page,'展开导航').click();
  await button(drawer,name).click();
}
function checkRegistration(container){
  const row=container.locator('.v041-app-registration');
  return Promise.all([
    row.getByText('浙ICP备2026102851号-1A',{exact:true}).waitFor(),
    row.getByRole('link',{name:'工信部备案查询'}).getAttribute('href').then(href=>assert.equal(href,'https://beian.miit.gov.cn/'))
  ]);
}
async function policy(page,kind,label){
  await page.getByRole('link',{name:label,exact:true}).click();
  const reader=page.locator('.v041-public-info-dialog');
  const article=reader.locator('[data-public-info-kind="'+kind+'"]');
  await article.waitFor();
  const expected=JSON.parse(fs.readFileSync(path.join(root,'content/legal',kind+'.json'))).blocks.map(b=>normalize(b.text));
  const actual=await article.locator('.v041-public-info-body > p, .v041-public-info-body > h3').allTextContents();
  assert.deepEqual(actual.map(normalize),expected);
  await checkRegistration(article);
  await button(reader,'返回').click();await reader.waitFor({state:'hidden'});
}
async function attempts(page){
  return page.evaluate(owner=>Object.keys(localStorage).filter(k=>k.startsWith('lantern-v1-'+owner+':op:'))
    .map(k=>JSON.parse(localStorage.getItem(k))).filter(r=>r.type==='attempt').map(r=>r.data),user.id);
}
async function wordEvents(page){
  return page.evaluate(owner=>Object.keys(localStorage).filter(k=>k.startsWith('lantern-vocab-v1:owner:'+owner+':'))
    .flatMap(k=>JSON.parse(localStorage.getItem(k)).events),user.id);
}
async function main(){
  const [stage,pin]=process.argv.slice(2);
  assert.ok(stage&&/^[0-9a-f]{64}$/.test(pin),'Pass an existing exact stage and its material manifest SHA-256');
  const out=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'lantern-public-full-browser-')));
  const report={status:'RUNNING',stage:path.resolve(stage),materialManifestSha256:pin,checks:[],requests:[],missing:[],pageErrors:[],
    scope:'Existing compiled full React mobile entry with actual ETS NativeAuthHost; synthetic OS, provider capabilities and identity; real Chromium storage and selected audio.'};
  console.log('Report:',out);
  const pass=s=>{report.checks.push(s);console.log('PASS',s);};
  let host,page,browser;
  try{
    const {verifyPublicStage}=await import(pathToFileURL(path.join(root,'scripts/build-public-release.mjs')));
    const manifest=await verifyPublicStage(stage,pin);
    assert.equal(manifest.readyForRelease,false);assert.equal(manifest.channel,'isolated-build-test');
    const prefix='resources/rawfile/web/';
    const files=new Map(manifest.files.filter(f=>f.path.startsWith(prefix)).map(f=>[f.path.slice(prefix.length),f]));
    const audio=[...files.keys()].filter(p=>p.endsWith('.mp3'));
    assert.deepEqual(audio,['audio/offline/43cc23fa52b87b4cc1d0.mp3']);
    assert.equal([...files.keys()].some(p=>p.includes('dictionary-legacy-ids')),false);
    const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||(fs.existsSync(chrome)?chrome:undefined),
      args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
    const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
    const secret=randomBytes(32).toString('hex'),caps={passwordLogin:true,phoneLogin:false,passwordRecovery:false,cloudSync:false};
    let cancelHuawei=false;
    host=hostRuntime({huawei:true,authorize:async request=>{
      if(cancelHuawei)throw {code:1001502012}; // The user cancelled the synthetic SDK dialog.
      return {state:request.state,data:{authorizationCode:'synthetic-login-code'}};
    },dispatch:async(url,req)=>{
      const p=new URL(url).pathname;
      if(p==='/api/auth/session'){
        if(!req.header.Cookie)return response(401,{code:'unauthenticated'});
        assert.equal(req.header.Cookie,'__Host-lantern-session='+secret);
        return response(200,{user,capabilities:caps,session:{version:2,remainingMs:3600000}});
      }
      if(p==='/api/auth/providers')return response(200,{huaweiLogin:true,huaweiBinding:true});
      if(p==='/api/auth/phone/status')return response(200,{capabilities:{phoneLogin:true,phoneBinding:true}});
      if(p==='/api/auth/huawei/login')return response(200,{user,capabilities:caps},{'set-cookie':'__Host-lantern-session='+secret+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600'});
      throw Error('Unexpected fixture route '+p);
    }});
    await ctx.exposeBinding('__publicNativeRequest',async({page,frame},raw)=>{
      assert.equal(frame,page.mainFrame());assert.equal(new URL(frame.url()).origin,appOrigin);
      host.setFrame(frame.url());return host.invoke(JSON.parse(raw));
    });
    await ctx.addInitScript(()=>{
      window.LanternAuthHost={request(raw){void window.__publicNativeRequest(raw).then(reply=>window.__lanternAuthReceive?.(reply));},
        reserveIdentity(id,action){const x=new XMLHttpRequest();x.open('POST','/__synthetic_admission',false);x.send(JSON.stringify([id,action]));return x.responseText;}};
    });
    await ctx.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!==appOrigin){report.missing.push(u.origin+u.pathname);return route.abort();}
      if(u.pathname==='/__synthetic_admission'){
        const [id,action]=route.request().postDataJSON();
        return route.fulfill({contentType:'text/plain',body:host.host.reserveIdentity(id,action)});
      }
      const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
      if(!files.has(name)){report.missing.push(name);return route.fulfill({status:404,body:''});}
      const f=files.get(name),bytes=fs.readFileSync(path.join(stage,f.path));
      assert.equal(hash(bytes),f.sha256);
      report.requests.push(name);
      return route.fulfill({contentType:mediaTypes[path.extname(name)]||'application/octet-stream',body:bytes});
    });
    page=await ctx.newPage();page.setDefaultTimeout(11000);page.on('pageerror',e=>report.pageErrors.push(String(e)));
    await page.goto(appOrigin);
    const login=page.locator('.login-simple');
    await login.getByRole('heading',{name:'登录微光英语'}).waitFor();
    await button(login,'华为账号登录').waitFor();
    await button(login,'手机号验证码登录').waitFor();await button(login,'账号密码登录').waitFor();
    assert.match(await button(login,'华为账号登录').getAttribute('class'),/login-simple-primary/);
    await page.screenshot({path:path.join(out,'signed-out.png')});
    await button(login,'手机号验证码登录').click();await login.locator('input[type=tel]').waitFor();
    await button(login,'返回').click();await button(login,'账号密码登录').click();
    await login.locator('input[name=username]').waitFor();await login.locator('input[name=password]').waitFor();
    await button(login,'返回').click();await policy(page,'privacy','隐私政策');
    assert.equal(await page.locator('#workspace-drawer').count(),0);
    const consent=login.getByRole('checkbox',{name:'我已阅读并同意用户协议和隐私政策'});
    assert.equal(await consent.isChecked(),false);
    await button(login,'华为账号登录').click();
    await login.getByRole('alert').filter({hasText:'请先阅读并勾选'}).waitFor();
    assert.equal(await consent.isChecked(),false);
    await consent.check();
    await button(login,'华为账号登录').click();
    await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
    assert.equal(host.host.trustedOwnerProvider().snapshot().uid,user.id);
    assert.ok(host.requests.some(r=>r.path==='/api/auth/session'&&r.proof==='2'&&r.hasCookie));
    assert.equal(host.sdkCalls.length,1);
    await page.screenshot({path:path.join(out,'today.png')});
    pass('The original sign-in page exposes all three configured methods, opens both secondary forms and reads the full privacy text. Synthetic Huawei authorization and the independent v2 session proof lead to Today.');
    await nav(page,'练习');
    const reading=page.locator('.v041-task-row').filter({has:page.getByText(/^Part 5 ·/)});
    await reading.getByText('1题',{exact:true}).waitFor();
    await page.locator('.listening-entry').click();
    await button(page,'听力 0 题').waitFor();
    assert.equal(await page.locator('#practice-material option').count(),0);
    await button(page,'返回练习').click();await button(page,'阅读 · Part 5 · 开始').click();
    const dialog=page.locator('.practice-dialog');
    await dialog.getByText(/The new packing method uses/).waitFor();
    const choice=dialog.getByRole('radio',{name:/less/});
    await choice.click();await button(dialog,'确认答案').click();
    await dialog.getByText('判断正确',{exact:true}).waitFor();
    const original=await attempts(page);
    assert.equal(original.length,1);assert.equal(original[0].qid,'v040-b03-p5-01');
    await button(dialog,'关闭').click();await button(page,'保存并返回').click();
    await button(page,'练习记录').click();
    const record=page.locator('[data-practice-record]');
    assert.equal(await record.count(),1);
    await record.getByText(/已答 1\/1 题/).waitFor();await button(record,'继续').click();
    await dialog.getByText('判断正确',{exact:true}).waitFor();
    assert.deepEqual(await attempts(page),original);
    await button(dialog,'完成本组答题').click();
    await dialog.getByText('本组答题已记录。',{exact:true}).waitFor();
    await button(dialog,'先休息一下').click();
    await nav(page,'进度');await page.getByRole('heading',{name:'学习时间',exact:true}).waitFor();
    await nav(page,'复习');await page.getByRole('heading',{name:'暂无到期题目',exact:true}).waitFor();
    await page.getByRole('heading',{name:'今天没有到期词卡',exact:true}).waitFor();
    pass('The ordinary practice, progress and review pages remain reachable. The one selected Part 5 item saves and resumes the same attempt; the empty listening collection contains no alternate materials.');
    await nav(page,'单词');await button(page,'制定单词计划').click();
    const editor=page.locator('section[aria-label="单词安排编辑器"]');
    const source=editor.locator('label').filter({hasText:'托业场景词'});
    await source.click();assert.ok(await source.locator('input').isChecked());
    assert.equal(await editor.locator('input[type=radio]').count(),1);
    const target=editor.getByLabel('总覆盖目标',{exact:false});
    assert.equal(await target.getAttribute('max'),'1');
    await target.fill('1');await editor.getByLabel('每日新词',{exact:false}).fill('1');
    for(const day of '一二三四五六日'){
      const label=editor.locator('label').filter({hasText:'周'+day});
      if(!await label.locator('input').isChecked())await label.click();
    }
    await button(editor,'保存计划').click();await editor.waitFor({state:'hidden'});
    await page.getByRole('button',{name:/开始背词|开始今日词组|开始新词|开始这一组/}).first().click();
    await page.locator('.phase2-current-word').getByText('document',{exact:true}).waitFor();
    await button(page,'播放 单词发音').click();
    await page.waitForFunction(()=>[...document.querySelectorAll('audio')].some(el=>el.currentTime>0&&!el.error));
    assert.ok(report.requests.includes(audio[0]));
    await button(page,'认识').click();await page.getByText('已保存：认识',{exact:true}).waitFor();
    await button(page,'改为忘记').click();await page.getByText('已改为：忘记',{exact:true}).waitFor();
    const events=await wordEvents(page);
    assert.equal(events.length,2);const review=events.find(e=>e.type==='review');
    assert.equal(review.wordId,'v-document');assert.equal(events.find(e=>e.type==='review-correction').reviewId,review.id);
    await page.screenshot({path:path.join(out,'revealed-word.png')});
    await page.reload();await page.getByRole('heading',{name:'今日',exact:true}).waitFor();
    assert.deepEqual(await attempts(page),original);assert.deepEqual(await wordEvents(page),events);
    pass('The actual plan editor offers one word. The ordinary card plays its staged MP3 and stores the first rating plus its linked correction. Both and the practice attempt survive browser reload.');
    await nav(page,'设置');
    await page.getByRole('button',{name:/账号与安全/}).click();
    const account=page.locator('.workspace-account');
    await account.getByText(user.username,{exact:true}).waitFor();
    await button(account,'绑定华为账号').waitFor();await button(account,'绑定手机号').waitFor();
    await page.screenshot({path:path.join(out,'account-and-binding.png')});
    await button(account,'绑定手机号').click();
    await account.getByRole('heading',{name:'绑定手机号',exact:true}).waitFor();
    await account.getByRole('textbox',{name:'手机号（+86）'}).waitFor();
    await button(account,'返回账号选项').click();
    assert.equal(await account.locator('input[type=tel]').count(),0);
    cancelHuawei=true;
    await button(account,'绑定华为账号').click();
    await account.getByText('华为账号授权已取消。',{exact:true}).waitFor();
    await account.getByText(user.username,{exact:true}).waitFor();
    assert.equal(host.sdkCalls.length,2);
    assert.equal(host.host.trustedOwnerProvider().snapshot().uid,user.id);
    assert.ok(!host.requests.some(r=>['/api/auth/huawei/bind','/api/auth/phone/challenge','/api/auth/phone/bind'].includes(r.path)));
    await button(account,'返回学习').click();await page.locator('#workspace-drawer').waitFor({state:'attached'});
    assert.deepEqual(await attempts(page),original);assert.deepEqual(await wordEvents(page),events);
    pass('Account and Security shows the current user and both binding entries. Backing out of phone verification and cancelling Huawei authorization retain the verified owner and learning records without sending a code or submitting a binding.');
    await nav(page,'设置');
    await policy(page,'privacy','隐私政策');await policy(page,'terms','用户协议');
    await button(page,'关于微光英语').click();await checkRegistration(page.locator('[data-v040-page=about]'));
    pass('Settings opens both complete bundled legal texts, each matching the shared source block by block. About displays the App filing number and MIIT destination.');
    assert.deepEqual(report.missing,[]);assert.deepEqual(report.pageErrors,[]);
    report.attemptId=original[0].id;report.wordEventIds=events.map(e=>e.id);report.status='PASS';
  }catch(e){
    report.status='FAIL';report.error=String(e.stack||e);
    if(page)report.body=await page.locator('body').innerText({timeout:1000}).catch(()=>'');
    throw e;
  }finally{
    if(host)report.auth=host.requests;
    await browser?.close();host?.dispose();
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
