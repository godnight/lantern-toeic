// 0.4.25 formal-only overlay. No recording prompts ship in this selection.
// Audio output and previously saved recordings stay available. Never edit a
// developer checkout or a private build. Reassess when the selection changes.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');

const pins = {
  'entry/src/main/module.json5': 'cead2b141aabbdb16a19f7e3298afac46a97d2d483ebaa1c4062dfdf00f5f93b',
  'entry/src/main/resources/base/element/string.json': '42b7afc2ff12c4fedda01cf812e6ca7573c702708f0a7acc3e9e51bde4a60c49',
  'entry/src/main/ets/pages/Index.ets': '0679475a93155b8f3f176d120c921e096d546447bf8f63dde4eaea8badc78e58',
  'entry/src/main/ets/build/BuildCapabilities.ets': 'fb49288bd930fb61b3cc3cde8e513aaada913038678cfa0691683ea59c17a639',
  'entry/src/main/resources/rawfile/web/bundle-manifest.json': 'da4f27cbf9f1f7f6e08d27c0fd884bfb6a488491b9dc2d5d5d460060b8c848d1'
};
const sha = b => createHash('sha256').update(b).digest('hex');
function apply(root) {
  const base = fs.realpathSync(root);
  const read = file => {
    const p = path.join(base,file);
    assert.equal(fs.realpathSync(p),p);
    assert.equal(fs.statSync(p).nlink,1);
    return fs.readFileSync(p);
  };
  const {app} = JSON.parse(read('AppScope/app.json5'));
  assert.equal(app.bundleName,'com.lantern.toeic');
  assert.equal(app.versionCode,20096);
  assert.equal(app.versionName,'0.4.25');
  const [manifest,strings,page,capabilities,web] = Object.keys(pins).map(file=>{
    const data=read(file);
    assert.equal(sha(data),pins[file],file);
    return data.toString('utf8');
  });
  assert.equal(JSON.parse(web).channel,'public-release');
  assert.match(capabilities,/ONLINE_LEARNING_ASSISTANT_ENABLED: boolean = false;/);
  const config = JSON.parse(manifest);
  const values = JSON.parse(strings);
  const keep = config.module.requestPermissions.filter(p=>p.name!=='ohos.permission.MICROPHONE');
  assert.deepEqual(keep.map(p=>p.name),['ohos.permission.KEEP_BACKGROUND_RUNNING','ohos.permission.INTERNET']);
  config.module.requestPermissions=keep;
  values.string=values.string.filter(s=>s.name!=='microphone_reason');
  values.string.find(s=>s.name==='ability_desc').value=values.string.find(s=>s.name==='module_desc').value;
  const output=page
    .replace('import { abilityAccessCtrl, common }','import { common }')
    .replace(/  private async requestMicrophone\([\s\S]*?(?=  private openExternal\()/,'')
    .replace(/            this\.speakingMedia = new SpeakingMediaHost\([\s\S]*?if \(!this\.speakingMedia\.attach\(\)\) \{[^\n]+\n/,'')
    .replace('this.requestMicrophone(event.request);','event.request.deny();');
  assert.doesNotMatch(output,/requestMicrophone|requestPermissionsFromUser|new SpeakingMediaHost|speakingMedia\.attach|ohos.permission.MICROPHONE/);
  assert.match(output,/\.onPermissionRequest\(\(event\) => \{\s*event\.request\.deny\(\);/);
  assert.match(output,/if \(ONLINE_LEARNING_ASSISTANT_ENABLED\)/);
  assert.match(output,/new NativeDownloads/);
  assert.match(output,/new EarListeningHost/);
  const rendered = [JSON.stringify(config,null,2)+'\n',JSON.stringify(values,null,2)+'\n',output];
  const changes=rendered.map((data,i)=>{
    const file=Object.keys(pins)[i];
    fs.writeFileSync(path.join(base,file),data);
    assert.equal(sha(read(file)),sha(data));
    return {file,before:pins[file],after:sha(data)};
  });
  return {version:20096,web:pins[Object.keys(pins)[4]],changes};
}
if (require.main===module) console.log(JSON.stringify(apply(process.argv[2])));
module.exports={apply,pins};
