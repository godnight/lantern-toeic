const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=process.env.LANTERN_REVIEW_ROOT||path.resolve(__dirname,'..'),ts=require(path.join(root,'node_modules/typescript'));
const fields=['v','stage','phase','elapsedMs','identityReady','legacyReady','legacyError','workflowReady'].sort();
function renderer(enabled,overrides={}){
 const lines=[],timers=new Map(),exports={};let now=0,next=0;
 const source=fs.readFileSync(path.join(root,'lib/workflow-read-diagnostics.ts'),'utf8');
 const sandbox={exports,performance:{now:()=>now},console:{info:line=>lines.push(line)},setTimeout:fn=>{timers.set(++next,fn);return next;},clearTimeout:id=>timers.delete(id),...overrides};
 if(enabled!==undefined)sandbox.__LANTERN_WORKFLOW_DIAGNOSTICS__=enabled;
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox);
 return {start:exports.startWorkflowReadDiagnostic,lines,timers,rows:()=>lines.map(x=>JSON.parse(x.slice('Workflow read '.length))),wait(){now=3000;for(const [id,fn] of [...timers]){timers.delete(id);fn();}}};
}
const flags={identityReady:true,legacyReady:true,legacyError:false};
function native(){
 const source=fs.readFileSync(path.join(root,'harmony/entry/src/main/ets/pages/Index.ets'),'utf8'),start=source.indexOf('const WORKFLOW_CONSOLE_PREFIX'),end=source.indexOf('\n',source.indexOf('const workflowReadDiagnostics:',start));
 assert.ok(start>=0&&end>start);const logs=[],sandbox={hilog:{info:(_domain,tag,_format,text)=>logs.push({tag,text})}};
 vm.runInNewContext(ts.transpileModule(source.slice(start,end)+'\nglobalThis.Diagnostic=WorkflowReadDiagnostics;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox);
 const d=new sandbox.Diagnostic();return {logs,forward:row=>d.forward(typeof row==='string'?row:'Workflow read '+JSON.stringify(row))};
}
test('default and explicitly disabled builds allocate no timer or log',()=>{
 for(const flag of [undefined,false]){const h=renderer(flag);assert.equal(h.start(flags),undefined);assert.equal(h.timers.size,0);assert.equal(h.lines.length,0);}
 const config=fs.readFileSync(path.join(root,'mobile/vite.config.ts'),'utf8');
 assert.match(config,/__LANTERN_WORKFLOW_DIAGNOSTICS__:JSON\.stringify\(!!candidate&&process\.env\.LANTERN_WORKFLOW_DIAGNOSTICS==='1'\)/);
});
test('private observation emits only booleans, enumerated stages and elapsed time; waiting is once and cleanup cancels it',()=>{
 const h=renderer(true),d=h.start({...flags,owner:'SECRET',key:'SECRET',count:999});d.mark('create');d.observe('open-start');d.observe('open-start');h.wait();h.wait();
 assert.equal(h.rows().filter(x=>x.stage==='waiting').length,1);assert.equal(h.rows().at(-1).phase,'open');assert.equal(h.rows().at(-1).elapsedMs,3000);
 for(const row of h.rows())assert.deepEqual(Object.keys(row).sort(),fields);assert.doesNotMatch(h.lines.join(''),/SECRET|owner|count|key/);
 d.close();const n=h.lines.length;d.mark('created');assert.equal(h.lines.length,n);assert.equal(h.timers.size,0);
 const other=h.start(flags);other.close();assert.equal(h.timers.size,0);
});
test('projection completion and errors stop observation without retries or per-frame logging',()=>{
 const h=renderer(true),d=h.start(flags);d.mark('create');d.observe('open-ok');d.mark('projection');for(let i=0;i<100;i++)d.observe('request-ok');d.mark('ready',true);h.wait();
 assert.equal(h.rows().filter(x=>x.stage==='request-ok').length,1);assert.equal(h.rows().at(-1).workflowReady,true);assert.equal(h.rows().at(-1).phase,'done');assert.equal(h.rows().some(x=>x.stage==='waiting'),false);
 for(let i=0;i<300;i++)h.start(flags).close();assert.ok(h.lines.length<=192);assert.equal(h.timers.size,0);
});
test('diagnostic clock, timers and sinks cannot throw into workflow creation or cleanup',()=>{
 for(const overrides of [{performance:{now(){throw Error('SECRET clock');}}},{setTimeout(){throw Error('SECRET timer');}}]){
  const h=renderer(true,overrides);assert.doesNotThrow(()=>assert.equal(h.start(flags),undefined));
 }
 const h=renderer(true,{clearTimeout(){throw Error('SECRET clear');},console:{info(){throw Error('SECRET sink');}}});
 const d=h.start(flags);assert.ok(d);assert.doesNotThrow(()=>d.mark('ready',true));assert.doesNotThrow(()=>d.close());
});
test('native normal console forwarding strictly filters fields and caps process messages',()=>{
 const h=renderer(true),d=h.start(flags);d.mark('projection');h.wait();const n=native();for(const row of h.rows())assert.equal(n.forward(row),true);
 assert.equal(n.logs.length,h.rows().length);assert.ok(n.logs.every(x=>x.tag==='LANTERN_WORKFLOW'));
 const row=h.rows()[0];for(const invalid of [{...row,uid:'SECRET'},{...row,stage:'SECRET'},{...row,phase:'SECRET'},{...row,elapsedMs:-1},{...row,elapsedMs:Infinity},{...row,identityReady:'true'},{...row,v:2},null,[]])assert.equal(n.forward(invalid),false);
 assert.equal(n.forward('Workflow read '+ 'x'.repeat(769)),false);assert.equal(n.forward('Other '+JSON.stringify(row)),false);
 for(let i=0;i<300;i++)n.forward(row);assert.equal(n.logs.length,192);assert.doesNotMatch(JSON.stringify(n.logs),/SECRET/);d.close();
});
test('optional observer cannot change real IDB read results; hanging open only observes and never retries',async()=>{
 const {buildSync}=require(path.join(root,'node_modules/esbuild')),{IDBFactory}=require(path.join(root,'node_modules/fake-indexeddb'));
 const code=buildSync({entryPoints:[path.join(root,'lib/learning-domain-repository.ts')],bundle:true,write:false,format:'cjs',platform:'node',logLevel:'silent'}).outputFiles[0].text;
 const module={exports:{}};new Function('module','exports','require',code)(module,module.exports,require);const {openLearningDomainRepository}=module.exports;
 const stages=[],scope={kind:'web-local',partition:'existing-device'};const repo=await openLearningDomainRepository(scope,{factory:new IDBFactory(),observeRead:stage=>{stages.push(stage);throw Error('SECRET sink');}});
 assert.deepEqual(await repo.list('plans'),[]);repo.close();assert.deepEqual(stages,['open-start','open-ok','transaction-start','request-ok','transaction-ok']);
 const h=renderer(true),d=h.start(flags);let opens=0,settled=false;d.mark('create');void openLearningDomainRepository(scope,{factory:{open(){opens++;return {}; }},observeRead:d.observe}).then(()=>{settled=true;});h.wait();
 assert.equal(opens,1);assert.equal(settled,false);assert.equal(h.rows().at(-1).stage,'waiting');assert.equal(h.rows().at(-1).phase,'open');d.close();assert.equal(h.timers.size,0);
});
