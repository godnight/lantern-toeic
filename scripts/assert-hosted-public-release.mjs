import {inspectProject} from './public-materials-preflight.mjs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

/**
 * The existing materials audit is source-only.  A PASS there cannot approve a
 * built Hosted artifact or edge routing.  Public release is intentionally
 * closed until an actual-artifact/network verifier is implemented; private
 * local builds do not call this gate.
 */
export function requireVerifiedHostedProjection(result, expectedVersionCode){
 if(!Number.isSafeInteger(expectedVersionCode)||expectedVersionCode<1)throw Error('PUBLIC_PROJECTION_INVALID_VERSION');
 if(!result||result.target!=='hosted'||result.version?.versionCode!==expectedVersionCode||
   result.materialsGate!=='PASS'||result.exitCode!==0||result.issues?.length!==0||
   result.counts?.PUBLIC_BLOCKED!==0||result.counts?.EVIDENCE_MISSING!==0){
  throw Error('PUBLIC_PROJECTION_MATERIALS_BLOCKED');
 }
 // Do not turn local declarations or a source-only scan into proof that compiled
 // chunks, direct assets, Range responses and edge/static routing are safe.
 if(result.projection!=='ACTUAL_HOSTED_ARTIFACT'||result.artifactVerified!==true||
    result.networkAndRangeVerified!==true||result.readyForRelease!==true){
  throw Error('PUBLIC_PROJECTION_ACTUAL_ARTIFACT_UNVERIFIED');
 }
}
export async function assertHostedPublicationReady({root=process.cwd(),expectedVersionCode}){
 const result=await inspectProject({root,target:'hosted',expectedVersionCode});
 requireVerifiedHostedProjection(result,expectedVersionCode);
}
async function main(args){
 if(args.length!==2||args[0]!=='--expected-version-code'||!/^\d+$/.test(args[1]))throw Error('PUBLIC_PROJECTION_INVALID_ARGUMENTS');
 const expectedVersionCode=Number(args[1]);
 await assertHostedPublicationReady({expectedVersionCode});
 console.log('PUBLIC_PROJECTION_VERIFIED');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main(process.argv.slice(2)).catch(error=>{console.error(error instanceof Error?error.message:'PUBLIC_PROJECTION_UNAVAILABLE');process.exitCode=1;});
}
