// Test-only preload: the preflight itself must not write, spawn, or use network.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import child from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import {syncBuiltinESMExports} from 'node:module';
const attempts=[];
const deny=name=>(..._args)=>{attempts.push(name);throw Error('Readonly preflight attempted forbidden operation: '+name);};
const readFlags=(flags,name)=>{if(flags!=='r'&&flags!==fs.constants.O_RDONLY)deny(name)();};
const syncOpen=fs.openSync,callbackOpen=fs.open,promiseOpen=fsp.open;
fs.openSync=(file,flags,...rest)=>{readFlags(flags,'fs.openSync write flags');return syncOpen(file,flags,...rest);};
fs.open=(file,flags,...rest)=>{readFlags(flags,'fs.open write flags');return callbackOpen(file,flags,...rest);};
fsp.open=async(file,flags,...rest)=>{
  readFlags(flags,'fs/promises.open write flags');const handle=await promiseOpen(file,flags,...rest);
  for(const name of ['write','writev','writeFile','appendFile','truncate','chmod','chown','utimes'])if(typeof handle[name]==='function')handle[name]=deny('FileHandle.'+name);
  return handle;
};
for(const name of ['write','writeSync','writev','writevSync']){const original=fs[name];if(typeof original==='function')fs[name]=(fd,...args)=>{if(fd!==1&&fd!==2)deny('fs.'+name)();return original(fd,...args);};}
for(const name of ['writeFile','appendFile','mkdir','mkdtemp','rename','unlink','rm','rmdir','copyFile','cp','chmod','chown','symlink','link','truncate']){
  if(typeof fsp[name]==='function')fsp[name]=deny('fs/promises.'+name);
  for(const suffix of ['', 'Sync'])if(typeof fs[name+suffix]==='function')fs[name+suffix]=deny('fs.'+name+suffix);
}
fs.createWriteStream=deny('fs.createWriteStream');
for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])child[name]=deny('child_process.'+name);
for(const name of ['connect','createConnection','createServer'])net[name]=deny('net.'+name);
net.Socket.prototype.connect=deny('Socket.connect');
for(const source of [http,https])for(const name of ['request','get','createServer'])source[name]=deny('http.'+name);
tls.connect=deny('tls.connect');globalThis.fetch=deny('fetch');
syncBuiltinESMExports();
process.on('exit',()=>{console.error(JSON.stringify({readonlyGuard:true,forbiddenAttempts:attempts}));if(attempts.length)process.exitCode=2;});
