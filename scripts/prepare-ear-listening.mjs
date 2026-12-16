import {readFile, mkdir, writeFile, copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = async name => JSON.parse(await readFile(path.join(root, name), 'utf8'));
const coreWords = await read('content/vocabulary.json');
const words = [...coreWords, ...await read('content/vocabulary-expansion.json')];
const bindings = (await read('content/word-audio-bindings-v040.json')).currentBindings;
const catalog = await read('content/natural-audio-catalog-v1.json');
const blocked = new Set(catalog.blockedAssetSha256);
const packs = new Map();
const items = [];
const reviewItems = [];
let duration = 0;
for (const category of ['office', 'meetings', 'people', 'sales', 'technology']) {
  for (const word of words.filter(value => value.category === category)) {
    if (duration >= 299) break;
    const binding = bindings.find(value => value.wordId === word.id && value.slot === 'example' && value.privatePracticeEligible);
    if (!binding || blocked.has(binding.mp3Sha256)) continue;
    const pack = binding.packId;
    if (!packs.has(pack)) packs.set(pack, await read('public/audio/natural/' + pack + '/manifest.json'));
    const clip = packs.get(pack).clips.find(value => value.cacheKey === binding.audio.audioKey);
    if (!clip || clip.text !== word.example || clip.sha256 !== binding.mp3Sha256 ||
      blocked.has(clip.sourceWavSha256) || (packs.get(pack).knownAssetSha256Hold ?? []).includes(clip.sha256)) continue;
    const routes = catalog.routes[binding.audio.audioKey] ?? [];
    const route = routes.find(row => catalog.packs[row[0]].packId === pack && row[3] === clip.sha256 && row[5] === binding.requestContextHash);
    if (!route || catalog.blockedContexts.some(row => row[0] === binding.audio.materialId && row[1] === route[5])) continue;
    const source = '/audio/natural/' + pack + '/' + clip.sha256 + '.mp3';
    const bytes = await readFile(path.join(root, 'public', source));
    if (createHash('sha256').update(bytes).digest('hex') !== clip.sha256) throw Error('Audio changed: ' + word.id);
    items.push({source, seconds: clip.durationSeconds, sha256: clip.sha256, wordId: word.id,
      lines: [{at: 0, en: word.example, zh: word.translation}]});
    const descriptor = catalog.packs[route[0]];
    reviewItems.push({id:word.id,category,source,text:word.example,translation:word.translation,
      seconds:clip.durationSeconds,bytes:bytes.length,sha256:clip.sha256,textSha256:clip.textSha256,
      textSource:words.indexOf(word)<coreWords.length?'content/vocabulary.json':'content/vocabulary-expansion.json',
      bindingSource:'content/word-audio-bindings-v040.json#currentBindings/'+word.id+'/example',
      packId:pack,manifestPath:descriptor.manifestPath,manifestFileSha256:descriptor.manifestFileSha256,
      admissionPath:descriptor.admissionPath,admissionFileSha256:descriptor.admissionFileSha256,
      voiceProfileId:clip.voiceProfileId,engine:clip.engine,provenanceSha256:clip.provenanceSha256,
      requestContextHash:binding.requestContextHash,humanListeningPerformed:false,formalAllowed:false,
      publishAllowed:false,licenseReview:'PENDING',humanReview:'PENDING'});
    duration += clip.durationSeconds;
  }
}
if (items.length < 50 || duration < 299 || duration > 307) throw Error('Ten-minute collection is incomplete');
const directory = path.join(root, 'public/audio/ear-listening');
await mkdir(directory, {recursive: true});
const playlists = [{id: 'workplace', title: '职场短句', repetitions: 2, distinctLines: items.length,
  seconds: Number((duration * 2).toFixed(3)), items: [...items, ...items]}];
const short = await read('mobile/src/ear-lessons/lessons.json');
for (const [index, name] of ['photo-actions-us-gb', 'office-basics-us-gb'].entries()) {
  const bytes = await readFile(path.join(root, 'mobile/src/ear-lessons', name + '.mp3'));
  await copyFile(path.join(root, 'mobile/src/ear-lessons', name + '.mp3'), path.join(directory, name + '.mp3'));
  playlists.push({id: name, title: short[index].title, repetitions: 1, distinctLines: 4, seconds: short[index].seconds,
    items: [{source: '/audio/ear-listening/' + name + '.mp3', seconds: short[index].seconds,
      sha256: createHash('sha256').update(bytes).digest('hex'), lines: short[index].lines}]});
}
await writeFile(path.join(directory, 'catalog.json'), JSON.stringify({schemaVersion: 1,
  usage: 'private-test-pending-public-review', playlists}, null, 2) + '\n');
// Native playback reads the selected catalog from this signed package's rawfile
// resources. Never generate private teaching text into the native executable.
console.log(JSON.stringify({uniqueLongSentences: items.length, totalSeconds: playlists[0].seconds, filesVerified: items.length + 2}));
const reviewDirectory = path.join(root,'docs/reviews/ear-listening-20261202');
await mkdir(reviewDirectory,{recursive:true});
const review = {schemaVersion:1,status:'PENDING_HUMAN_REVIEW',publicAllowed:false,
  playlist:playlists[0].id,seconds:playlists[0].seconds,distinctSentences:items.length,repetitions:2,
  scope:'Exact existing private-practice text, translations and audio. Technical hashes and decode checks do not grant redistribution permission or human acceptance.',
  items:reviewItems,legacyShortPlaylists:playlists.slice(1)};
await writeFile(path.join(reviewDirectory,'materials.json'),JSON.stringify(review,null,2)+'\n');
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const cards = reviewItems.map((item,index)=>`<section><h2>${index+1}. ${escape(item.id)}</h2><p lang="en">${escape(item.text)}</p><p>${escape(item.translation)}</p><audio controls preload="none" src="../../../public${escape(item.source)}"></audio><p>${item.seconds} 秒 · ${escape(item.engine)} · 待人工试听与许可确认</p><details><summary>对应来源与文件摘要</summary><p>${escape(item.bindingSource)}</p><a href="../../../public${escape(item.manifestPath)}">原音频清单</a><pre>${item.sha256}</pre></details></section>`).join('\n');
const shorts = playlists.slice(1).map(item=>`<section><h2>${escape(item.title)}（原短试听）</h2>${item.items[0].lines.map(line=>`<p lang="en">${escape(line.en)}</p><p>${escape(line.zh)}</p>`).join('')}<audio controls preload="none" src="../../../public${escape(item.items[0].source)}"></audio><p>私人测试来源：mobile/src/ear-lessons/README.md；公开许可与人审仍待办。</p></section>`).join('\n');
await writeFile(path.join(reviewDirectory,'listen.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>磨耳朵待审听单</title><style>body{max-width:850px;margin:30px auto;padding:0 16px;font-family:system-ui;line-height:1.6}section{border:1px solid #ddd;border-radius:12px;padding:16px;margin:16px 0}audio{max-width:100%}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>磨耳朵待审听单</h1><p>71 条不同职场短句，两轮 602.750 秒。下列音频均为现有私人测试字节；试听、翻译核对和公开分发许可尚未审定。此页不能生成通过回执。</p><p><a href="materials.json">逐项来源与 SHA-256 清单</a></p>${cards}${shorts}<script>document.addEventListener('play',e=>document.querySelectorAll('audio').forEach(a=>{if(a!==e.target)a.pause()}),true)</script></html>\n`);
