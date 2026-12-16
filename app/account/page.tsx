import StudyApp from '../study-app';
import {webOfflineBuildConfig} from '@/lib/pwa-cold-offline/product-config';
import AccountForm from './account-form';
import {userId} from '@/lib/server-auth';
import {env} from 'cloudflare:workers';
import {sitesLegacyOrigin} from '@/lib/sites-legacy-identity';
import {webPracticeSiteConfigured} from '@/lib/web-practice-site';

export const dynamic = 'force-dynamic';

export default async function AccountPage({searchParams}:{searchParams:Promise<{mode?:string;from?:string}>}) {
  const query=await searchParams;
  const practiceSite=webPracticeSiteConfigured(env);
  const offline=webOfflineBuildConfig(env as {LANTERN_WEB_OFFLINE_BUILD?:string});
  if(practiceSite&&offline)return <StudyApp owner={null} webOffline={offline} initialAccount webPracticeReadEnabled webPracticeUploadEnabled={env.LANTERN_WEB_PRACTICE_UPLOAD_ENABLED==='true'} webWordRatingsEnabled={env.LANTERN_WEB_WORD_RATINGS_ENABLED==='true'} groupContinuationEnabled={env.LANTERN_WEB_PRACTICE_GROUPS_ENABLED==='true'}/>;
  const returnOwner=!practiceSite&&query.from==='workspace'?await userId():null;
  return <main className="workspace"><div className="page-content" style={{maxWidth:760}}>
    <AccountForm initialMode={query.mode==='register'?'register':'login'} returnOwner={returnOwner}/>
    {!practiceSite&&!!sitesLegacyOrigin(env)&&<section className="panel"><h2>旧版记录</h2><p>查看与导出此 Sites 账号原有的学习资料。</p><a className="button secondary" href="/legacy">查看旧版记录</a></section>}
  </div></main>;
}
