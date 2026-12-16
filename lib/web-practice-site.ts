import {webOfflineBuildConfig} from './pwa-cold-offline/product-config';
/** A private Web build shares its HTTPS origin and HttpOnly session with one
 * explicitly bound account service. The normal Sites deployment has no binding. */
export type WebPracticeSite = {
  LANTERN_WEB_OFFLINE_BUILD?:string;
  LANTERN_WEB_PRACTICE_ORIGIN?: string;
  LANTERN_WEB_PRACTICE_ACCOUNT?: {fetch(request: Request): Promise<Response>};
  LANTERN_WEB_PRACTICE_UPLOAD_ENABLED?: string;
  LANTERN_WEB_WORD_RATINGS_ENABLED?: string;
  LANTERN_WEB_PRACTICE_GROUPS_ENABLED?: string;
};

export function webPracticeSiteConfigured(env: WebPracticeSite) {
  return env.LANTERN_WEB_PRACTICE_ORIGIN !== undefined || env.LANTERN_WEB_PRACTICE_ACCOUNT !== undefined ||
    env.LANTERN_WEB_PRACTICE_UPLOAD_ENABLED !== undefined || env.LANTERN_WEB_WORD_RATINGS_ENABLED !== undefined ||
    env.LANTERN_WEB_PRACTICE_GROUPS_ENABLED !== undefined;
}

const reject = (status: number) => new Response(null, {status, headers: {'Cache-Control': 'private, no-store'}});
const authMethods = new Map([
  ['/api/auth/session', 'GET'], ['/api/auth/login', 'POST'],
  ['/api/auth/closure/confirm', 'POST'], ['/api/auth/register', 'POST'], ['/api/auth/logout', 'POST'],
]);

export async function routeWebPracticeAccount(request: Request, env: WebPracticeSite): Promise<Response | null> {
  if (!webPracticeSiteConfigured(env)) return null;
  const url = new URL(request.url);
  const service = env.LANTERN_WEB_PRACTICE_ACCOUNT;
  if (url.protocol !== 'https:' || url.origin !== env.LANTERN_WEB_PRACTICE_ORIGIN ||
      typeof service?.fetch !== 'function') return reject(503);
  if (url.pathname === '/legacy' || url.pathname.startsWith('/legacy/')) return reject(404);
  if (!url.pathname.startsWith('/api/')) return null;
  const offlineGrant=!!webOfflineBuildConfig(env)&&url.pathname==='/api/offline-study-grant/v1'&&request.method==='POST'&&!url.search;
  const method = authMethods.get(url.pathname);
  const params = [...url.searchParams.keys()];
  const study = request.method === 'GET' && url.pathname === '/api/study' &&
    url.searchParams.get('sync') === 'native-practice-v2' &&
    params.length === new Set(params).size && params.every(k => ['sync', 'checkpoint', 'cursor'].includes(k)) &&
    !(url.searchParams.has('checkpoint') && url.searchParams.has('cursor'));
  const write = env.LANTERN_WEB_PRACTICE_UPLOAD_ENABLED === 'true' && request.method === 'POST' &&
    url.pathname === '/api/study' && url.search === '?sync=native-practice-v2';
  const wordRatings=env.LANTERN_WEB_WORD_RATINGS_ENABLED==='true'&&url.pathname==='/api/vocabulary'&&
    url.searchParams.get('sync')==='word-card-v1'&&params.length===new Set(params).size&&
    ((request.method==='GET'&&params.every(p=>p==='sync'||p==='cursor'))||(request.method==='POST'&&params.length===1));
  const groups = env.LANTERN_WEB_PRACTICE_GROUPS_ENABLED === 'true' && env.LANTERN_WEB_PRACTICE_UPLOAD_ENABLED === 'true' &&
    url.pathname === '/api/study' && url.searchParams.get('sync') === 'practice-group-v1' && (request.method==='POST' ? url.search==='?sync=practice-group-v1' :
      request.method==='GET' && params.length===new Set(params).size && params.every(k=>k==='sync'||k==='after'));
  if ((offlineGrant || write || (groups || wordRatings) && request.method === 'POST' || url.pathname === '/api/auth/closure/confirm') && request.headers.get('Origin') !== url.origin) return reject(403);
  if (!(method === request.method && !url.search) && !study && !write && !groups && !wordRatings && !offlineGrant) return reject(404);
  // Preserve the original request, including the origin checks and HttpOnly cookie.
  // A disabled binding or service error must never fall through to local Sites D1.
  try { return await service.fetch(request); } catch { return reject(503); }
}
