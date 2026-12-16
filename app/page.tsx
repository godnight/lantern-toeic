import {webOfflineBuildConfig} from '@/lib/pwa-cold-offline/product-config';
import StudyApp from './study-app';
import {userId} from '@/lib/server-auth';
import {env} from 'cloudflare:workers';
import {authConfiguration} from '@/lib/auth-service';
import {sitesLegacyOrigin} from '@/lib/sites-legacy-identity';
import {webPracticeSiteConfigured} from '@/lib/web-practice-site';
export const dynamic='force-dynamic';
export default async function Home(){
 if(webPracticeSiteConfigured(env))return <StudyApp owner={null} webOffline={webOfflineBuildConfig(env as {LANTERN_WEB_OFFLINE_BUILD?:string})??undefined} webPracticeReadEnabled webPracticeUploadEnabled={env.LANTERN_WEB_PRACTICE_UPLOAD_ENABLED==='true'} groupContinuationEnabled={env.LANTERN_WEB_PRACTICE_GROUPS_ENABLED==='true'} webWordRatingsEnabled={env.LANTERN_WEB_WORD_RATINGS_ENABLED==='true'}/>;
 return <StudyApp owner={await userId()} accountAvailable={!!authConfiguration(env)} legacyAvailable={!!sitesLegacyOrigin(env)} remoteLearningEnabled={false}/>;
}
