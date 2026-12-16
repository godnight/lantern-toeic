import {createHash} from 'node:crypto';
export const COMPLETION_ROOT='content/candidates/cap01-au-completion-20261203';
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
