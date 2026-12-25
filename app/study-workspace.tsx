'use client';
import {useState,useEffect,useLayoutEffect,useRef,useCallback,useMemo,type ReactNode} from 'react';
import {workspaceActivity} from '@/lib/workspace-activity';
import {personalJourneyProgress} from '@/lib/personalized-plan';
import {usePersonalPlan} from '@/lib/use-personal-plan';
import {useLrGoalV2} from '@/lib/use-lr-goal-v2';
import {useLrExamDiagnostics} from '@/lib/use-lr-exam-diagnostics';
import {installedLrUnitsV2} from '@/lib/lr-goal-v2-adapter';
import type {LrContextV2} from '@/lib/lr-goal-v2';
import {LrGoalPersistentEntry} from './learn/lr-goal-persistent-entry';
import type {Outcome} from './learn/lr-goal-v2';
import {PersonalJourney} from './learn/personalized-journey';
import {Search,Flame,Compass,BookOpen,Headphones,Mic,RotateCcw,ChartNoAxesCombined,Library,Settings2,ArrowUpRight,ArrowRight,Check,CheckCircle2,Clock,Sun,Moon,Sparkles,Download,Cloud,RefreshCw,ChevronRight,Target,Feather,CalendarDays,Play,NotebookPen,Monitor,Smartphone,ExternalLink} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import {Select,SelectTrigger,SelectValue,SelectContent,SelectItem} from '@/components/ui/select';
import {RadioGroup,RadioGroupItem} from '@/components/ui/radio-group';
import {Progress} from '@/components/ui/progress';
import {Toaster} from '@/components/ui/sonner';
import {toast} from 'sonner';
import {useStudy} from '@/lib/use-study';
import {useLearningAccess} from '@/lib/learning-access';
import {useVocabulary} from '@/lib/use-vocabulary';
import {vocabularyStates} from '@/lib/dictionary-model';
import {useVocabularyWorkflow} from '@/lib/use-vocabulary-workflow';
import {usePracticeWorkflow} from '@/lib/use-practice-workflow';
import {currentPracticeReviews,practiceUnits,selectPractice} from '@/lib/practice-selection';
import {partitionPracticeBatch} from '@/lib/practice-batches';
import {PracticeBatchActions,type GroupView} from './learn/practice-batch-actions';
import {StudyBackupRestore} from './learn/study-backup-restore';
import {createStudyBackup,StudyBackupDateError} from '@/lib/study-backup';
import {isNativeForeground,registerNativeBack} from '@/lib/native-host';
import {EMPTY_DATA,createId,expandQuestionGroups,PARTS,dayKey,dayOffset,firstAttempts,dailyPlan,type Profile,type Question,type Speaking,type Recording,type Theme} from '@/lib/study-model';
import {activePlanUnits,practicePoolForIntent} from '@/lib/practice-active-catalog';
import {QUESTIONS as questions,ACTIVE_QUESTIONS as activeQuestions,LISTENING_COLLECTION_QUESTIONS,LISTENING50_STATS,PRACTICE_QUESTION_CATALOGS,QUESTION_CATALOG_STATS} from '@/lib/question-catalog';
import sData from '@/content/speaking.json';
import {PUBLIC_COURSE_EDITION} from '@/lib/public-course-edition';
import release from '@/release-manifest.json';
import buildIdentity from '@/public/build-identity.json';
import ResourceLibrary from './learn/resource-library';
import DiscoveryView from './learn/discovery-view';
import {readDiscoveryReturnSnapshot,rememberDiscoveryReturn} from '@/lib/discovery-return';
import ExamCollection from './learn/exam-collection';
import VocabularyLibrary,{VocabularyEntry,VocabularyReviewSummary,VocabularyRecordData} from './learn/vocabulary-library';
import MockExam,{type ReviewReturn} from './learn/mock-exam';
import {remedyRequestId,type RemedyPreview} from '@/lib/exam-remedy';
import './practice-task-resume.css';
import {PracticeHome} from './learn/practice-home';
import {PracticeRecords,PracticeTaskActions,PracticeRestartDialog} from './learn/practice-records';
import {PracticeHistory} from './learn/practice-history';
import {createPracticeReturnFocus} from './learn/practice-return-focus';
import {practiceProgressText,practiceSavedCount,practiceTaskLabel,practiceTaskOriginKey,sortPracticeSessions,type PracticeTaskOrigin} from '@/lib/practice-task';
import type {PracticeSession} from '@/lib/practice-workflow';
import {PublicInfoLinks} from './learn/legal-pages';
import {getWorkflowBook} from '@/lib/workflow-catalog';
import Practice from './learn/practice';
import PracticeSettlement from './learn/practice-settlement';
import {InteractiveExample} from './learn/interactive-example';
import {VocabularyPlan,TodayVocabularyTask,CandidateAction,VocabularyWorkflowData} from './learn/vocabulary-plan';
import SpeakingRoom,{SpeakingTaskCatalog,SpeakingRecordingHistory} from './learn/speaking';
import {RecordingPlayer} from './learn/recording-player';
import {recordingDownloadName} from '@/lib/recording-file-restore';
import {recordingMediaTrace} from '@/lib/recording-media-diagnostics';
import {WorkspaceShell,WorkspaceHeading,BackToWorkspace} from './learn/workspace-shell';
import {ThemeChooser,ThemeScene} from './learn/ui-theme';
import {TodayDashboard} from './learn/today-dashboard';
import {LearningAssistant} from './learn/learning-assistant';
import {ONLINE_LEARNING_ASSISTANT_ENABLED} from '@/lib/build-capabilities';
import {HAS_DISCOVERY_CONTENT,availableWorkspaceNav} from '@/lib/workspace-capabilities';
import {PersonalSettings,ThemeSettings,AboutSettings} from './learn/personal-settings';
import {LearningPlanDialog,type LearningPlanPage} from './learn/learning-plan';
import {workspaceParent,isPersonalPage} from '@/lib/workspace-navigation';
import {useWorkspaceDialogHistory} from '@/lib/use-workspace-dialog-history';
import {formatStudyDate,isSupportedStudyTimezone,studyTimezoneChoices} from '@/lib/study-format';
import localAsrProfile from '@/content/local-asr-profile.json';
import {stopLessonAudio} from '@/lib/lesson-audio';
import {applyDocumentTheme,UI_THEME_META,PRIVATE_THEME_CREDIT} from '@/lib/ui-theme';
import {displayThemeFor,isThemeOffered} from '@/lib/theme-display';
import {permitNativeTheme} from '@/lib/native-theme';
import {NativeStudyWait} from './learn/native-study-wait';
import {getSpeakingRecovery,hasSpeakingRecovery,retainSpeakingRecovery,releaseSpeakingRecovery,subscribeSpeakingRecovery} from '@/lib/speaking-recovery';
import {nativeWorkspaceResume,resumeForOwner,type VocabularyPrevious,type DiscoveryResume} from '@/lib/native-workspace-resume';
import {groupInstallationId} from '@/lib/practice-group-installation';
import {PracticeGroupHandoff,useSavedGroupSync,usePracticeGroupChannel} from './learn/practice-group-handoff';
import type {StudyWorkspaceProps} from './study-app';
let workspaceOwnerEpoch=Date.now();
const prompts=sData as Speaking[];
const activeQuestionIds=new Set(activeQuestions.map(question=>question.id));
const listeningReviewQuestions=[...LISTENING_COLLECTION_QUESTIONS,...questions.filter(question=>question.part<=4&&!activeQuestionIds.has(question.id))];
const questionById=new Map(questions.map(question=>[question.id,question]));
const installedLrCatalog=installedLrUnitsV2(questions,PRACTICE_QUESTION_CATALOGS);
const ONLINE_SITE_URL='https://lantern-toeic-godnight.zhuangzeliang.chatgpt.site';
function saveFile(name:string,text:string,type='application/json'){const u=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000);}
function ChoiceSelect({value,onChange,items,label}:{value:string;onChange:(v:string)=>void;items:{value:string;label:string}[];label:string}){return <Select value={value} onValueChange={onChange}><SelectTrigger className="form-select" aria-label={label}><SelectValue/></SelectTrigger><SelectContent>{items.map(x=><SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}</SelectContent></Select>}
const TRANSFER_SCOPES={
 checkins:{label:'打卡',detail:'联网后会补传打卡记录。同一账号可以在其他设备查看已同步的打卡。'},
 practice:{label:'普通作答和打卡',detail:'联网后会补传普通练习的作答和打卡。同一账号可以在其他设备查看已同步的记录。'},
 practiceWithWords:{label:'普通作答、打卡和词卡评级',detail:'联网并核对同一账号后，会补传普通练习的作答、打卡，以及普通词卡的评级和改判。你可以在其他设备查看这些记录和词卡的复习日期。'},
 readWithWords:{label:'查看作答和打卡 · 同步词卡评级',detail:'此浏览器可以查看账号已同步的作答和打卡。在这里新增的作答和打卡保存在本机。普通词卡的评级和改判会在联网核对同一账号后补传，供其他设备安排复习。'},
 read:{label:'查看云端记录',detail:'此浏览器可以查看账号已同步的作答和打卡。在这里新增的记录保存在本机。'},
} as const;
// Keep the library mounted after first use so folding it preserves search and focus.
function WordLibraryDetails({hidden,children}:{hidden:boolean;children:ReactNode}){
 const [opened,setOpened]=useState(false);
 return <details className="panel" hidden={hidden} onToggle={event=>{if(event.currentTarget.open)setOpened(true);}}>
  <summary>词库与收藏</summary>{opened&&children}
 </details>;
}

export function StudyWorkspace({owner,nativeMode=false,onAccount,legacyAvailable=false,remoteLearningEnabled=false,practiceTransfer,groupContinuationEnabled=false,wordRatingAccess,nativeWordRatingPort,onWordRatingIdentityRejected,resumeSnapshot,onResumeSnapshot}:StudyWorkspaceProps){
 const admittedResume=nativeMode?resumeForOwner(resumeSnapshot??null,owner):null;
 const pendingNativeResume=useRef(admittedResume?.nav==='resources'&&!HAS_DISCOVERY_CONTENT?null:admittedResume);
 const accountAccess=useLearningAccess(owner);
 const personalPlan=usePersonalPlan(owner,accountAccess,nativeMode?'native':'web');
 const nativeThemeAccess=useLearningAccess(owner,true);
 const [assistantSettingsRequest,setAssistantSettingsRequest]=useState(0);
 useEffect(()=>()=>stopLessonAudio(),[]);
 const [feedbackOwnerGeneration]=useState(()=>++workspaceOwnerEpoch);
 const recoveryScope=JSON.stringify([nativeMode,owner]);const [,setRecoveryVersion]=useState(0);
 useEffect(()=>subscribeSpeakingRecovery(recoveryScope,()=>setRecoveryVersion(value=>value+1)),[recoveryScope]);
 const recoveryClip=getSpeakingRecovery(recoveryScope);
 const {data:storedData,ready,recordsReadable,sync,issues,syncNow,retryIssue,saveProfile,saveTheme,addAttempt,addCheckin,readAttempt,readCheckin,addRecording,recordingUrl,restoreRecordingFile,restoreBackup}=useStudy(owner,remoteLearningEnabled);
 // The hook can retain the previous owner's snapshot until its owner effect runs.
 // Project a safe empty view while unreadable; never mutate or persist that view.
 const data=ready&&recordsReadable!==false?storedData:EMPTY_DATA;
 // The release catalog can omit prompts. Never hide an owner's existing recordings.
 const speakingMode=prompts.length?'practice':data.recordings.length?'history':'none';
 const legacyVocabulary=useVocabulary(owner,remoteLearningEnabled);
 const vocabularyWorkflow=useVocabularyWorkflow({owner,nativeMode,identityReady:ready&&recordsReadable!==false,timezone:data.profile.timezone,practiceQuestionCatalogs:PRACTICE_QUESTION_CATALOGS,legacy:legacyVocabulary,wordRatingAccess,nativeWordRatingPort,onWordRatingIdentityRejected});
 const groupChannel=usePracticeGroupChannel(groupContinuationEnabled,owner,nativeMode);
 const practiceWorkflow=usePracticeWorkflow({groupChannel,owner,nativeMode,ready:ready&&recordsReadable!==false,timezone:data.profile.timezone,questions,compatibleQuestionCatalogs:PRACTICE_QUESTION_CATALOGS,attempts:data.attempts,legacy:{addAttempt:(attempt,version)=>addAttempt(attempt,owner&&(nativeMode||!remoteLearningEnabled)?version:undefined),addCheckin,readAttempt,readCheckin}});
 useSavedGroupSync(groupChannel,practiceWorkflow);
 async function saveAndClosePractice(){
  const session=practiceWorkflow.session;if(!session)return;
  if(groupContinuationEnabled&&owner&&session.task?.origin.kind==='reading'&&!session.restartOf&&session.status==='active'&&
    !session.integrityError&&!session.steps.every(s=>s.status==='applied')&&!session.steps.some(s=>s.status==='pending')&&
    !(session.training.answerDraft?.choice!=null&&session.steps[session.cursor].status!=='applied')){
   try{const id=await groupInstallationId();if(!accountAccess())return;
    const result=await practiceWorkflow.offerGroup?.(session.id,id);
    if(accountAccess()&&result&&'reason'in result)toast.message('本机练习已保留，暂不能在另一设备继续。');
   }catch{if(accountAccess())toast.message('本机练习已保留，设备间的接续尚未保存。');}
  }
  if(!accountAccess())return;
  const result=await practiceWorkflow.closeView(session.id);
  if(result.status==='closed'&&accountAccess()){restorePracticeOrigin();toast.success('进度已保存',{id:'practice-saved',duration:1600});}
 }
 const queue=practiceWorkflow.session?.queue??null;
 const practiceBlocked=!!practiceWorkflow.session&&(!!practiceWorkflow.session.integrityError||practiceWorkflow.session.steps.some(step=>step.status==='reference-unverified'));
 const [practiceSettlementId,setPracticeSettlementId]=useState<string|null>(null);const [practicePart,setPracticePart]=useState('all');const [practiceTarget,setPracticeTarget]=useState('5');
 const [listeningMaterial,setListeningMaterial]=useState('');
 const [mockOpen,setMockOpen]=useState(false);
 const remedyReturn=useRef<ReviewReturn|undefined>(undefined);
 const [practiceRecords,setPracticeRecords]=useState<{filter?:string}|null>(null),recordScroll=useRef(0),[practiceHistoryId,setPracticeHistoryId]=useState<string|null>(null);
 const [practiceRestart,setPracticeRestart]=useState<{session:PracticeSession;requestId:string;scope:string}|null>(null),[restartError,setRestartError]=useState('');
 const latestPracticeScope=useRef(practiceWorkflow.scopeKey);latestPracticeScope.current=practiceWorkflow.scopeKey;
 const pendingPractice=sortPracticeSessions(practiceWorkflow.sessions.filter(s=>s.status==='active')),recentPractice=pendingPractice.find(s=>s.task?.origin.kind!=='exam-remedy'&&!s.integrityError)??pendingPractice.find(s=>!s.integrityError)??pendingPractice[0];
 useEffect(()=>{setPracticeRecords(null);setPracticeHistoryId(null);setPracticeRestart(null);setRestartError('');},[practiceWorkflow.scopeKey]);
 useEffect(()=>{if(new URLSearchParams(window.location.search).get('examLibrary')==='1')setMockOpen(true);},[]);
 const [vocabEntryView,setVocabEntryView]=useState<'plan'|'study'>('study');
 const [vocabReviewDirect,setVocabReviewDirect]=useState<{owner:string|null;token:string;autoStart:boolean}|null>(null),[planReviewBusy,setPlanReviewBusy]=useState(false);
 const [pendingDiscoveryReturn,setPendingDiscoveryReturn]=useState(()=>({owner,value:HAS_DISCOVERY_CONTENT?readDiscoveryReturnSnapshot(owner):null}));
 // A return captured on startup can expire or be replaced while the app is in
 // the background. Validate the exact record before either child sees it.
 const storedDiscoveryReturn=pendingDiscoveryReturn.owner===owner&&pendingDiscoveryReturn.value?readDiscoveryReturnSnapshot(owner):null;
 const discoveryReturn=storedDiscoveryReturn&&storedDiscoveryReturn.token===pendingDiscoveryReturn.value?.token?storedDiscoveryReturn.state:null;
 const discoveryReturnToken=discoveryReturn?storedDiscoveryReturn?.token??null:null;
 const externalReturnAtMount=useRef(!!discoveryReturn);
 const consumeDiscoveryReturn=useCallback(()=>setPendingDiscoveryReturn(previous=>previous.owner===owner&&previous.value?{...previous,value:null}:previous),[owner]);
 useLayoutEffect(()=>{setPendingDiscoveryReturn(previous=>previous.owner===owner?previous:{owner,value:null});},[owner]);
 const [discoveryLibraryActive,setDiscoveryLibraryActive]=useState(discoveryReturn?.category==='library');
 const [nav,setNavState]=useState<string>(availableWorkspaceNav(pendingNativeResume.current?.nav??(discoveryReturn?'resources':'today')));const setNav=(next:string)=>setNavState(availableWorkspaceNav(next));const [planRoute,setPlanRoute]=useState<{id:number;initial:LearningPlanPage}|null>(null);const [themeOpen,setThemeOpen]=useState(false);const [installOpen,setInstallOpen]=useState(false);const [speaking,setSpeaking]=useState<Speaking|null>(null);const [checkinOpen,setCheckinOpen]=useState(false);const [minutes,setMinutes]=useState('5');const [load,setLoad]=useState<'轻'|'刚好'|'重'>('刚好');const [note,setNote]=useState('');const [selectedResource,setSelectedResource]=useState<{id:string;title:string}|null>(null);const [trainingTab,setTrainingTab]=useState('lr');const [recordingPlay,setRecordingPlay]=useState<{url:string;title:string;recording:Recording;request:number}|null>(null);const [installPrompt,setInstallPrompt]=useState<any>(null);const [now,setNow]=useState(new Date());
 const [listeningFocused,setListeningFocused]=useState(!!pendingNativeResume.current?.listeningFocused),[practicePageMode,setPracticePageMode]=useState(false);
 const initialPractice=queue&&practiceWorkflow.session&&practiceWorkflow.session.id!==practiceHistoryId?queue[Math.min(practiceWorkflow.session.training?.viewIndex??practiceWorkflow.session.cursor,queue.length-1)]:null;
 const listeningQuestionOpen=!!initialPractice&&initialPractice.part<=4;
 // The records list stays mounted behind a resumed listening question for the return action.
 const recordsBlockResume=!!practiceRecords&&!(listeningQuestionOpen&&practiceWorkflow.session?.status==='active'&&!practiceBlocked);
 useEffect(()=>{setPlanReviewBusy(false);},[owner,nav]);
 const planId=useRef(0),planBackRef=useRef<(()=>void)|null>(null),planScroll=useRef(0);
 const searchOrigin=useRef<{nav:string;scroll:number;focus:HTMLElement|null;focusTag:string;focusLabel:string|null;focusText:string;focusIndex:number;searchTrigger?:boolean}|null>(null);const consumedSearchPop=useRef(false);
 const [resourceFocus,setResourceFocus]=useState(false);
 const [practiceLookup,setPracticeLookup]=useState<{term:string;token:string;focus:HTMLElement|null;origin:'practice'|'vocabulary';scroll:number}|null>(null);const lookupRef=useRef(practiceLookup);lookupRef.current=practiceLookup;const consumedLookupPop=useRef(false),lookupReturnRef=useRef<typeof practiceLookup>(null);
 const [searchFrom,setSearchFrom]=useState('today');const [vocabFocus,setVocabFocus]=useState(false);const [checkinError,setCheckinError]=useState('');
 const [discoveryView,setDiscoveryView]=useState<DiscoveryResume|null>(()=>pendingNativeResume.current?.discovery??null);
 const discoveryOwner=useRef(owner);
 useLayoutEffect(()=>{const changed=discoveryOwner.current!==owner;discoveryOwner.current=owner;if(changed||nav!=='resources')setDiscoveryView(null);},[nav,owner]);
 const [vocabularyPrevious,setVocabularyPrevious]=useState<VocabularyPrevious|null>(()=>pendingNativeResume.current?.vocabularyPrevious??null);
 const vocabularyPreviousOwner=useRef(owner);
 useLayoutEffect(()=>{const changed=vocabularyPreviousOwner.current!==owner;vocabularyPreviousOwner.current=owner;if(changed||nav!=='vocabulary')setVocabularyPrevious(null);},[nav,owner]);
 const resumeIntent=useRef(0),resumeCaptureBlocked=useRef(false),resumePublish=useRef<(()=>void)|null>(null),[resumeRevision,setResumeRevision]=useState(0);
 const interruptResume=useCallback(()=>{
  if(!nativeMode||!onResumeSnapshot)return;
  resumeIntent.current++;resumeCaptureBlocked.current=true;
  if(pendingNativeResume.current){pendingNativeResume.current=null;setResumeRevision(value=>value+1);}
  if(accountAccess())onResumeSnapshot(null);
 },[nativeMode,onResumeSnapshot,accountAccess]);
 // Clear the committed hint before a gesture can navigate, even if the app backgrounds in the same turn.
 useLayoutEffect(()=>{
  if(!nativeMode||!onResumeSnapshot)return;
  const interrupt=(event?:Event)=>{
   // Playing or pausing the current question does not change the page to resume.
   const playbackGesture=event?.type==='click'||event?.type==='pointerdown'||(event?.type==='keydown'&&['Enter',' '].includes((event as KeyboardEvent).key));
   if(playbackGesture&&!pendingNativeResume.current&&event?.target instanceof Element&&event.target.closest('.listening-practice-page [data-playback-toggle]'))return;
   interruptResume();
  };
  const afterGesture=()=>{const intent=resumeIntent.current;requestAnimationFrame(()=>{if(intent===resumeIntent.current&&accountAccess()&&isNativeForeground()&&document.visibilityState!=='hidden'){resumeCaptureBlocked.current=false;resumePublish.current?.();}});};
  let scrollGesture=false;
  const passive=(target:EventTarget|null)=>target instanceof Element&&(target===document.body||!!target.closest('#workspace-main'))&&!target.closest('button,a,input,select,textarea,summary,label,[contenteditable="true"],[role="button"],[role="dialog"]');
  const pointerDown=(event:PointerEvent)=>{scrollGesture=passive(event.target);interrupt(event);};
  const pointerUp=()=>{if(scrollGesture)afterGesture();scrollGesture=false;};
  const pointerCancel=()=>{if(scrollGesture)afterGesture();scrollGesture=false;};
  const blankClick=(event:MouseEvent)=>{if(passive(event.target))afterGesture();};
  // Discovery actions such as retry, opening sources and choosing the already
  // selected category can leave its view unchanged. Recapture after React has
  // processed that gesture; external links and library navigation remain out.
  const discoveryGesture=(event:Event)=>{const target=event.target;if(!(target instanceof Element)||!target.closest('.discovery-view')||target.closest('a,[hidden],.discovery-library-button,.discovery-library-back'))return;if(target.closest('button,input,.discovery-sheet-backdrop'))afterGesture();};
  const unregisterBack=registerNativeBack(()=>{if(pendingNativeResume.current)interrupt();return false;},210);
  document.addEventListener('pointerdown',pointerDown,true);for(const type of ['click','keydown','input','submit'])document.addEventListener(type,interrupt,true);
  document.addEventListener('pointerup',pointerUp,true);document.addEventListener('pointercancel',pointerCancel,true);document.addEventListener('click',blankClick,true);
  for(const type of ['click','input','keyup'])document.addEventListener(type,discoveryGesture,true);
  window.addEventListener('popstate',interrupt,true);
  return()=>{for(const type of ['click','input','keyup'])document.removeEventListener(type,discoveryGesture,true);unregisterBack();document.removeEventListener('pointerdown',pointerDown,true);for(const type of ['click','keydown','input','submit'])document.removeEventListener(type,interrupt,true);document.removeEventListener('pointerup',pointerUp,true);document.removeEventListener('pointercancel',pointerCancel,true);document.removeEventListener('click',blankClick,true);window.removeEventListener('popstate',interrupt,true);};
 },[nativeMode,onResumeSnapshot,accountAccess,interruptResume]);
 useLayoutEffect(()=>{resumeCaptureBlocked.current=false;},[nav,practiceWorkflow.session,practiceWorkflow.ready,vocabularyWorkflow.activeSession,vocabularyPrevious,discoveryView,mockOpen,speaking,recordingPlay,practiceLookup,practiceSettlementId,practiceRecords,practiceRestart,planRoute,themeOpen,installOpen,checkinOpen,vocabFocus,resourceFocus,discoveryLibraryActive,listeningFocused]);
 const resumeWorkflow=useRef(practiceWorkflow);resumeWorkflow.current=practiceWorkflow;
 useEffect(()=>{
  const saved=pendingNativeResume.current;if(!saved||!ready||!practiceWorkflow.ready||!accountAccess())return;
  if(saved.practiceSessionId){
   if(!resumeWorkflow.current.sessions.some(item=>item.id===saved.practiceSessionId&&item.status==='active')){pendingNativeResume.current=null;setResumeRevision(value=>value+1);onResumeSnapshot?.(null);return;}
   let live=true;const intent=resumeIntent.current;const wanted=()=>live&&accountAccess()&&resumeIntent.current===intent&&pendingNativeResume.current===saved;
   void resumeWorkflow.current.resumeGuarded(saved.practiceSessionId,wanted).then(result=>{if(!wanted())return;pendingNativeResume.current=null;setResumeRevision(value=>value+1);if(['restored','replayed'].includes(result.status))requestAnimationFrame(()=>{if(live&&accountAccess()&&resumeIntent.current===intent)window.scrollTo({top:saved.scroll});});else onResumeSnapshot?.(null);});
   return()=>{live=false;};
  }
  // A valid external-return token owns its focus and scroll; do not overwrite
  // those with the older short-background workspace snapshot.
  if(saved.nav==='resources'&&externalReturnAtMount.current){pendingNativeResume.current=null;setResumeRevision(value=>value+1);return;}
  let live=true;const intent=resumeIntent.current;pendingNativeResume.current=null;setResumeRevision(value=>value+1);requestAnimationFrame(()=>{if(live&&resumeIntent.current===intent&&accountAccess()&&isNativeForeground())window.scrollTo({top:saved.scroll});});return()=>{live=false;};
 },[ready,practiceWorkflow.ready,accountAccess]);
 useLayoutEffect(()=>{
  if(!nativeMode||!onResumeSnapshot||!accountAccess()||pendingNativeResume.current||!ready||!practiceWorkflow.ready)return;
  const excluded=practiceWorkflow.busy||mockOpen||!!speaking||!!recordingPlay||!!practiceLookup||!!practiceSettlementId||recordsBlockResume||!!practiceRestart||!!planRoute||themeOpen||installOpen||checkinOpen||vocabFocus||resourceFocus||discoveryLibraryActive;
  const publish=()=>{if(!accountAccess()||resumeCaptureBlocked.current)return;const id=queue&&practiceWorkflow.session?.status==='active'?practiceWorkflow.session.id:null;onResumeSnapshot(nativeWorkspaceResume(owner,nav,window.scrollY,id,excluded,nav==='vocabulary'?vocabularyPrevious:null,nav==='resources'?discoveryView:null,nav==='train'&&listeningFocused));};
  resumePublish.current=publish;publish();window.addEventListener('scroll',publish,{passive:true});return()=>{window.removeEventListener('scroll',publish);if(resumePublish.current===publish)resumePublish.current=null;};
 },[nativeMode,onResumeSnapshot,owner,nav,queue,practiceWorkflow.session,practiceWorkflow.ready,practiceWorkflow.busy,vocabularyWorkflow.activeSession,vocabularyPrevious,discoveryView,ready,accountAccess,mockOpen,speaking,recordingPlay,practiceLookup,practiceSettlementId,recordsBlockResume,practiceRestart,planRoute,themeOpen,installOpen,checkinOpen,vocabFocus,resourceFocus,discoveryLibraryActive,listeningFocused,resumeRevision]);
 const recordingAbort=useRef<AbortController|null>(null);
 const recordingRequest=useRef(0);const recordingScope=useRef({owner,nav,tab:trainingTab,alive:true});recordingScope.current={owner,nav,tab:trainingTab,alive:true};
 useEffect(()=>{recordingScope.current.alive=true;return()=>{recordingScope.current.alive=false;recordingRequest.current++;recordingAbort.current?.abort();recordingAbort.current=null;};},[]);
 useEffect(()=>{recordingRequest.current++;recordingAbort.current?.abort();recordingAbort.current=null;setRecordingPlay(null);},[owner,nav,trainingTab]);
 const closeRecording=()=>{recordingRequest.current++;recordingAbort.current?.abort();recordingAbort.current=null;setRecordingPlay(null);};
 useWorkspaceDialogHistory(recordingPlay?'recording':checkinOpen?'checkin':themeOpen?'theme':planRoute?'learning-plan':installOpen?'install':null,kind=>{
  if(kind==='recording')closeRecording();
  if(kind==='checkin'){setCheckinOpen(false);setSelectedResource(null);}
  if(kind==='theme')setThemeOpen(false);
  if(kind==='learning-plan')setPlanRoute(null);
  if(kind==='install')setInstallOpen(false);
 },kind=>{if(kind==='learning-plan'){planBackRef.current?.();return false;}return true;});
 useEffect(()=>{const url=recordingPlay?.url;if(!url)return;const request=recordingPlay.request;recordingMediaTrace('url-attached',url,null,request);return()=>{recordingMediaTrace('url-released',url,null,request);if(url.startsWith('blob:'))URL.revokeObjectURL(url);};},[recordingPlay?.url]);
 const {profile,attempts,recordings,checkins}=data;
 // The plan editor saves the entire profile. Only project the theme for display.
 const displayTheme=displayThemeFor(profile.theme);
 const today=dayKey(now,profile.timezone);
 const {week,todayAttempts,todayRecordings,todayMinutes}=useMemo(
  ()=>workspaceActivity({attempts,recordings,checkins},today,profile.timezone),
  [owner,attempts,recordings,checkins,today,profile.timezone]);
 const starts=week.filter(d=>d.started).length;
 const weekMinutes=week.reduce((a,b)=>a+b.minutes,0);
 const first=useMemo(()=>firstAttempts(attempts),[owner,attempts]);
 const attemptedIds=useMemo(()=>attempts.map(a=>a.qid),[owner,attempts]);
 const {schedule,due,unavailableCount}=useMemo(
  ()=>currentPracticeReviews(questionById,attempts,now.getTime()),[owner,attempts,now]);
 const vocabularyDueCount=useMemo(()=>legacyVocabulary.ready&&!legacyVocabulary.error
  ?[...vocabularyStates(legacyVocabulary.events).values()].filter(state=>state.due>0&&state.due<=now.getTime()).length:null,
  [owner,legacyVocabulary.ready,legacyVocabulary.error,legacyVocabulary.events,now]);
 const lrPlan=useLrGoalV2(owner,accountAccess,today,nativeMode?'native':'web');
 // A new workspace starts at today. Account barriers may have unmounted the
 // previous workspace while its profile or workflow entry remained in history.
 // Align only this entry before new navigation can push a child above it.
 useLayoutEffect(()=>{
  const state={...(window.history.state||{})};
  for(const field of ['lanternWorkspaceView','lanternWorkspaceFrom','lanternVocabularyView','lanternPracticeView','lanternPracticeLookup'])delete state[field];
  window.history.replaceState({...state,lanternWorkspaceView:pendingNativeResume.current?.nav??'today'},'');
 },[]);
 useEffect(()=>{const previous=window.history.scrollRestoration;if(previous===undefined)return;window.history.scrollRestoration='manual';return()=>{window.history.scrollRestoration=previous;};},[]);
 useEffect(()=>registerNativeBack(()=>{

 if(practiceSettlementId)return true;
 if(mockOpen)return true; // The exam owns Back and persists interruption before exit.
  if(speaking)return true; // SpeakingRoom owns recording and unsaved-audio protection.
  if(recordingPlay){closeRecording();return true;}
  if(checkinOpen){setCheckinOpen(false);setSelectedResource(null);return true;}
  if(themeOpen){setThemeOpen(false);return true;}
  if(planRoute){planBackRef.current?.();return true;}
  if(installOpen){setInstallOpen(false);return true;}
  if(queue){if(practiceBlocked&&!queue.length)void practiceWorkflow.closeView();return true;} // Practice owns its confirmation at priority 10.
  if(nav==='train'&&listeningFocused){setListeningFocused(false);return true;}
  if(nav==='search'){returnFromSearch();return true;}
  if(nav!=='today'){backWithinWorkspace();return true;}
  return false;
 }),[practiceSettlementId,mockOpen,speaking,recordingPlay,checkinOpen,themeOpen,planRoute,installOpen,queue,practiceBlocked,nav,searchFrom,listeningFocused]);
 // The provisional empty profile is always day, even on a night-mode resume.
 // Wait for this owner's real preference and apply it before the first painted task.
 useLayoutEffect(()=>{
  if(!nativeMode||(ready&&recordsReadable===true&&nativeThemeAccess()))applyDocumentTheme(displayTheme);
 },[nativeMode,ready,recordsReadable,displayTheme,nativeThemeAccess]);
 useEffect(()=>{
  if(!nativeMode||!owner||!ready||recordsReadable!==true||!nativeThemeAccess())return;
  // This device-wide bit only chooses a neutral canvas on the next cold open.
  // It never authorizes a session or identifies the last account or its theme.
  try{
   if(window.top===window&&location.origin==='https://lantern.local'&&location.pathname==='/')
    localStorage.setItem('lantern.launch-tone',UI_THEME_META[displayTheme].colorScheme);
  }catch{/* Launch appearance is optional on devices with restricted storage. */}
  return permitNativeTheme(displayTheme,nativeThemeAccess);
 },[nativeMode,owner,ready,recordsReadable,displayTheme,nativeThemeAccess]);
 useEffect(()=>{const t=setInterval(()=>setNow(new Date()),60000);if(!nativeMode&&'serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});const before=(e:Event)=>{e.preventDefault();setInstallPrompt(e);};window.addEventListener('beforeinstallprompt',before);return()=>{clearInterval(t);window.removeEventListener('beforeinstallprompt',before);};},[]);
 const partStats=useMemo(()=>PARTS.map((name,i)=>{
  const rows=first.filter(a=>questionById.get(a.qid)?.part===i+1);
  const correct=rows.filter(x=>x.correct).length;
  return {part:i+1,name,total:rows.length,correct,rate:rows.length?Math.round(correct/rows.length*100):null};
 }),[first]);
 const journeyInput={today,questions:activeQuestions,attemptedIds,doneTodayIds:todayAttempts.map(a=>a.qid),dueIds:due.map(row=>row.qid),...personalJourneyProgress(todayMinutes,todayAttempts.reduce((sum,a)=>sum+a.seconds,0),todayRecordings.reduce((sum,r)=>sum+r.duration,0),vocabularyWorkflow.projection?.daily.newDone??0,vocabularyWorkflow.projection?.daily.reviewDone??0,pendingPractice,due.map(row=>row.qid)),dueWords:vocabularyWorkflow.projection?.daily.reviewRemaining??0,newWords:vocabularyWorkflow.projection?.plan?vocabularyWorkflow.projection.daily.newRemaining:null,wordPlan:vocabularyWorkflow.projection?.plan?{dailyNew:vocabularyWorkflow.projection.plan.dailyNew,weekdays:vocabularyWorkflow.projection.plan.weekdays,remaining:vocabularyWorkflow.projection.counts.remaining}:undefined,promptIds:prompts.filter(prompt=>!todayRecordings.some(r=>r.promptId===prompt.id)).map(prompt=>prompt.id)};
 // Reuse installed practice eligibility only. This is not public content clearance.
 const lrDueIds=new Set(due.map(row=>row.qid)),lrActiveIds=new Set(pendingPractice.flatMap(session=>session.questionIds)),lrSelectedActiveIds=new Set<string>();
 const lrActiveSessions=pendingPractice.flatMap(session=>{
  const remainingMinutes=Math.max(1,session.steps.filter((step,index)=>step.status!=='applied'||lrDueIds.has(session.questionIds[index])).length*2);
  if(session.integrityError||session.steps.some(step=>step.status==='reference-unverified')||remainingMinutes>240||session.questionIds.some(id=>lrSelectedActiveIds.has(id)))return [];
  session.questionIds.forEach(id=>lrSelectedActiveIds.add(id));return [{id:session.id,questionIds:session.questionIds,remainingMinutes}];
 });
 const lrSpentMinutes:Record<string,number>={};let lrUnassignedSpent=journeyInput.spentMinutes;
 const lrWeekday=new Date(today+'T12:00:00Z').getUTCDay()||7;
 const lrTodaySlots=(lrPlan.value?.goal.slots??[{id:'suggested-'+lrWeekday,weekday:lrWeekday,minutes:240}]).filter(slot=>slot.weekday===lrWeekday);
 for(const slot of lrTodaySlots){const spent=Math.min(slot.minutes,lrUnassignedSpent);lrSpentMinutes[today+':'+slot.id]=spent;lrUnassignedSpent-=spent;}
 const examOwner=nativeMode?(owner?'harmony-'+owner:'harmony-local-device'):owner;
 const lrExamRows=useLrExamDiagnostics(examOwner,accountAccess,planRoute!==null&&ready&&recordsReadable!==false,profile.timezone,today);
 const lrContext:LrContextV2={today,usage:'installed-candidate',installedCatalogIdentity:installedLrCatalog.identity,units:activePlanUnits(installedLrCatalog.units,activeQuestionIds,new Set([...lrDueIds,...lrActiveIds])),evidence:[],calibrations:[],diagnostics:lrExamRows,dueCards:(vocabularyWorkflow.projection?.daily.reviewWordIds??[]).map(id=>({id,minutes:1})),dueUnitIds:installedLrCatalog.units.filter(unit=>unit.questionIds.some(id=>lrDueIds.has(id))).map(unit=>unit.id),activeSessions:lrActiveSessions,completedQuestionIds:[...new Set(practiceWorkflow.sessions.flatMap(session=>session.questionIds.filter((_,index)=>session.steps[index]?.status==='applied')))],attemptedQuestionIds:[...new Set([...attemptedIds,...lrActiveIds])],spentMinutes:lrSpentMinutes,...(vocabularyWorkflow.projection?.plan?{existingWordPlan:{dailyNew:vocabularyWorkflow.projection.plan.dailyNew,weekdays:vocabularyWorkflow.projection.plan.weekdays,todayRemaining:vocabularyWorkflow.projection.daily.newRemaining}}:{})};
 const lrCurrent=useRef({scopeKey:lrPlan.scopeKey,canAccess:accountAccess,context:lrContext,ready:false,practiceScopeKey:practiceWorkflow.scopeKey,attemptedIds});
 lrCurrent.current={scopeKey:lrPlan.scopeKey,canAccess:accountAccess,context:lrContext,ready:ready&&recordsReadable!==false&&vocabularyWorkflow.ready&&!vocabularyWorkflow.error&&practiceWorkflow.ready&&!practiceWorkflow.error,practiceScopeKey:practiceWorkflow.scopeKey,attemptedIds};
 const currentLr=()=>{const current=lrCurrent.current;return {scopeKey:current.scopeKey,canAccess:current.canAccess()&&current.ready,context:current.context};};
 type TaskInput={origin:PracticeTaskOrigin;label:string};
 const practiceOrigin=useRef<{owner:string|null;nav:string;epoch:number;scroll:number;focus:HTMLElement|null}|null>(null);
 const practiceOriginScope=useRef({owner,nav,scope:practiceWorkflow.scopeKey,epoch:0,busy:practiceWorkflow.busy,ready:practiceWorkflow.ready,queue:!!queue,access:accountAccess});
 const priorPracticeScope=practiceOriginScope.current,practiceEpoch=priorPracticeScope.epoch+(priorPracticeScope.owner!==owner||priorPracticeScope.nav!==nav||priorPracticeScope.scope!==practiceWorkflow.scopeKey?1:0);
 practiceOriginScope.current={owner,nav,scope:practiceWorkflow.scopeKey,epoch:practiceEpoch,busy:practiceWorkflow.busy,ready:practiceWorkflow.ready,queue:!!queue,access:accountAccess};
 const returnPracticeFocus=useRef<ReturnType<typeof createPracticeReturnFocus>|null>(null);
 if(!returnPracticeFocus.current)returnPracticeFocus.current=createPracticeReturnFocus({requestFrame:callback=>requestAnimationFrame(callback),cancelFrame:id=>cancelAnimationFrame(id),scroll:top=>window.scrollTo({top,behavior:'auto'})});
 useEffect(()=>{const cancel=()=>returnPracticeFocus.current?.cancel();document.addEventListener('pointerdown',cancel,true);document.addEventListener('keydown',cancel,true);document.addEventListener('wheel',cancel,true);document.addEventListener('touchstart',cancel,true);return()=>{cancel();document.removeEventListener('pointerdown',cancel,true);document.removeEventListener('keydown',cancel,true);document.removeEventListener('wheel',cancel,true);document.removeEventListener('touchstart',cancel,true);};},[]);
 useEffect(()=>{returnPracticeFocus.current?.retry();},[owner,nav,practiceWorkflow.scopeKey,practiceWorkflow.busy,practiceWorkflow.ready,practiceWorkflow.error,queue]);
 const rememberPracticeOrigin=(returnFocus?:HTMLElement|null)=>{returnPracticeFocus.current?.cancel();practiceOrigin.current={owner,nav,epoch:practiceEpoch,scroll:window.scrollY,focus:returnFocus??(document.activeElement instanceof HTMLElement?document.activeElement:null)};};
 const restorePracticeOrigin=(saved=practiceOrigin.current)=>{practiceOrigin.current=null;if(!saved)return;returnPracticeFocus.current?.request({target:saved.focus,scrollTop:saved.scroll,isCurrent:()=>{const current=practiceOriginScope.current;return current.epoch===saved.epoch&&current.owner===saved.owner&&current.nav===saved.nav&&current.access();},canScroll:()=>!practiceOriginScope.current.queue&&!document.querySelector('[role="dialog"][data-state="open"]'),canFocus:()=>{const current=practiceOriginScope.current;return current.ready&&!current.busy&&!current.queue&&!document.querySelector('[role="dialog"][data-state="open"]');}});};
 // MockExam replaces the workspace tree. Resolve the newly mounted button,
 // then use the normal practice scope, frame and input cancellation guards.
 const mockEntry=useRef<HTMLButtonElement>(null);
 const mockOrigin=useRef<{owner:string|null;nav:string;epoch:number;scroll:number}|null>(null);
 const openPracticeExam=()=>{
  returnPracticeFocus.current?.cancel();
  mockOrigin.current={owner,nav,epoch:practiceEpoch,scroll:window.scrollY};
  setMockOpen(true);
 };
 useLayoutEffect(()=>{
  if(mockOpen)return;
  const saved=mockOrigin.current;mockOrigin.current=null;
  if(saved&&mockEntry.current)restorePracticeOrigin({...saved,focus:mockEntry.current});
 },[mockOpen]);
 const launchPractice=(selected:Question[],chainId?:string,task:TaskInput={origin:{kind:'combined',collection:'direct'},label:'综合练习'},mode:'new'|'resume-or-create'='resume-or-create')=>{
  if(!selected.length)return;if(!practiceWorkflow.ready){toast.error(practiceWorkflow.error||'练习会话正在读取，请稍后重试。');return;}
  const authoredUnits=new Map(practiceUnits(questions).map(unit=>[unit.id,unit.questions])),full=practiceUnits(selected).flatMap(unit=>authoredUnits.get(unit.id)||[]);
  if(full.length>200){toast.error('本组超过200题，请按题型选择练习');return;}
  rememberPracticeOrigin();
  const origin=practiceOrigin.current;
  void practiceWorkflow.start(full,{unitIds:practiceUnits(full).map(unit=>unit.id),chainId,initialSeenQids:data.attempts.map(a=>a.qid),task,mode}).then(result=>{
   // A new photograph should not inherit a scrolled material picker. Keep the
   // original offset for returning to the list and never move a restored task.
   const scope=practiceOriginScope.current;
   if(result.status==='started'&&mode==='new'&&task.origin.kind==='material'&&full[0]?.part===1&&full[0].image&&
      origin&&practiceOrigin.current===origin&&origin.epoch===scope.epoch&&scope.access()&&isNativeForeground()){
    window.scrollTo({top:0,behavior:'instant'});
   }
   if(['blocked','conflict','pending','unknown'].includes(result.status)&&'reason'in result)toast.error(result.reason);
  });
 };
 const selectAndStart=(intent:'continue'|'custom'|'wrong'|'review',part?:number,count=5,chainId?:string,task?:TaskInput)=>{try{
  const origin:PracticeTaskOrigin=task?.origin??(intent==='continue'?{kind:'continue',chainId:chainId!,count}:intent==='wrong'?{kind:'wrong',collection:'catalog',...(part?{part}:{}),count}:intent==='review'?{kind:'review',...(part?{part}:{}),count}:{kind:'custom',...(part?{part}:{}),count});
  const excluded=intent==='continue'&&chainId?practiceWorkflow.sessions.filter(s=>s.chainId===chainId).flatMap(s=>s.unitIds):[],selected=selectPractice(practicePoolForIntent(questions,activeQuestions,intent),data.attempts,{intent,part,targetCount:count,excludeUnitIds:excluded});
  if(selected.kind==='exhausted'){toast.message(intent==='continue'?'这条练习链已无未做新题。可以换专项，或明确选择自选复练。':'当前没有匹配的题目。');return false;}
  launchPractice(selected.questions,chainId,task??{origin,label:intent==='continue'?'连续练习':intent==='wrong'?'错题练习':intent==='review'?'到期复习':'自选练习'},'new');return true;
 }catch(error){toast.error(error instanceof Error?error.message:'请检查目标题数。');return false;}};
 const startPart=(part?:number,count=5,task?:TaskInput)=>selectAndStart('custom',part,count,undefined,task);
 const finish=(n:number)=>{setSpeaking(null);setMinutes(String(n));setNote('');setSelectedResource(null);setLoad('刚好');setCheckinError('');setCheckinOpen(true);};
 const openSpeaking=(prompt:Speaking|null)=>{if(recoveryClip?.processing){toast.message('录音正在整理，请稍候恢复。');return;}if(recoveryClip){setSpeaking(recoveryClip.prompt);toast.message('请先处理当前账号尚未保存的录音。');return;}setSpeaking(prompt);};
 const playRecording=async(r:Recording)=>{if(!accountAccess())return;recordingAbort.current?.abort();const controller=new AbortController();recordingAbort.current=controller;const request=++recordingRequest.current;const scope={...recordingScope.current};try{const url=await recordingUrl(r,{signal:controller.signal});recordingMediaTrace('source-ready',url,null,request);const latest=recordingScope.current;if(!accountAccess()||!latest.alive||request!==recordingRequest.current||scope.owner!==latest.owner||latest.nav!=='train'||latest.tab!=='speaking'){recordingMediaTrace('url-discarded',url,null,request);if(url.startsWith('blob:'))URL.revokeObjectURL(url);throw Error('录音回放已取消，请在当前录音列表重试。');}setRecordingPlay({url,title:r.title,recording:r,request});}catch(e){if(recordingScope.current.alive&&request===recordingRequest.current&&scope.owner===recordingScope.current.owner&&recordingScope.current.nav==='train'&&recordingScope.current.tab==='speaking')toast.error(e instanceof Error?e.message:'录音暂时无法读取，请稍后重试');throw e;}};
 const changeTheme=(theme:Theme)=>{if(isThemeOffered(theme)&&theme!==displayTheme)saveTheme(theme);};
 type PersonalDialogOrigin={element:HTMLElement|null;nav:string;owner:string|null};
 const planReturnFocus=useRef<PersonalDialogOrigin|null>(null),installReturnFocus=useRef<PersonalDialogOrigin|null>(null);
 const personalDialogScope=useRef({nav,owner});personalDialogScope.current={nav,owner};
 const personalDialogOrigin=(event?:{currentTarget?:unknown}):PersonalDialogOrigin=>{
  const clicked=event?.currentTarget,active=document.activeElement;
  const element=clicked instanceof HTMLElement&&clicked.matches('button:not([disabled])')?clicked:active instanceof HTMLElement&&active.matches('button:not([disabled])')?active:null;
  return {element,nav,owner};
 };
 const restorePersonalDialogFocus=(event:{preventDefault:()=>void},origin:PersonalDialogOrigin|null)=>{
  event.preventDefault();
  // Radix invokes this after unmount. A later dialog/navigation owns focus now.
  if(!origin||origin.nav!==personalDialogScope.current.nav||origin.owner!==personalDialogScope.current.owner||document.querySelector('[role="dialog"][data-state="open"]'))return;
  const trigger=origin.element;
  const target=trigger?.isConnected&&trigger.matches('button:not([disabled])')&&trigger.getClientRects().length?trigger:document.querySelector<HTMLElement>('#workspace-main h1');
  if(target){if(target.tagName==='H1')target.tabIndex=-1;target.focus({preventScroll:true});}
 };
 const openInstall=(event?:{currentTarget?:unknown})=>{installReturnFocus.current=personalDialogOrigin(event);setInstallOpen(true);};
 const openLearningPlan=(initial:LearningPlanPage='overview',event?:{currentTarget?:unknown})=>{if(!ready||readBlocked){toast.error('学习记录暂时无法读取，请保留当前数据后重试。');return;}planReturnFocus.current=personalDialogOrigin(event);planScroll.current=window.scrollY;setPlanRoute({id:++planId.current,initial});};
 const lrOutcome=(result:Awaited<ReturnType<typeof practiceWorkflow.start>>):Outcome=>['started','restored','replayed'].includes(result.status)?{status:'applied'}:{status:result.status==='pending'||result.status==='unknown'?'pending':'blocked',message:'reason'in result?result.reason:'练习入口尚未确认，原进度保留。'};
 const startLrPractice=async(ids:readonly string[],requestId:string):Promise<Outcome>=>{
  const expectedScope=lrPlan.scopeKey,expectedPracticeScope=practiceWorkflow.scopeKey,current=lrCurrent.current;
  if(current.scopeKey!==expectedScope||current.practiceScopeKey!==expectedPracticeScope||!current.canAccess()||!current.ready||practiceWorkflow.busy)return {status:'blocked',message:'学习分区已变化或仍在读取，未启动练习。'};
  if(!ids.length||ids.length>200||new Set(ids).size!==ids.length)return {status:'blocked',message:'完整题组无法核对，未启动练习。'};
  const selected=ids.map(id=>questionById.get(id));if(selected.some(question=>!question))return {status:'blocked',message:'原题目暂时无法读取，已有记录保留。'};
  const full=selected as Question[],authored=new Map(practiceUnits(questions).map(unit=>[unit.id,unit.questions]));
  const units=practiceUnits(full);
  if(units.some(unit=>JSON.stringify(unit.questions.map(question=>question.id))!==JSON.stringify(authored.get(unit.id)?.map(question=>question.id))))return {status:'blocked',message:'请从完整材料组开始，原题组未拆分。'};
  rememberPracticeOrigin(planReturnFocus.current?.element);
  const result=await practiceWorkflow.start(full,{unitIds:units.map(unit=>unit.id),initialSeenQids:current.attemptedIds,requestId,mode:'new',task:{origin:{kind:'daily',day:current.context.today,collection:'lr-goal-v2'},label:'个人听读计划练习'}});
  if(lrCurrent.current.scopeKey!==expectedScope||lrCurrent.current.practiceScopeKey!==expectedPracticeScope||!lrCurrent.current.canAccess())return {status:'blocked',message:'学习分区已变化，请在原分区核对启动结果。'};
  const outcome=lrOutcome(result);if(outcome.status==='applied')setPlanRoute(null);return outcome;
 };
 const continueLrPractice=async(sessionId:string):Promise<Outcome>=>{
  const expectedScope=lrPlan.scopeKey,expectedPracticeScope=practiceWorkflow.scopeKey,current=lrCurrent.current;
  if(current.scopeKey!==expectedScope||current.practiceScopeKey!==expectedPracticeScope||!current.canAccess()||!current.ready||practiceWorkflow.busy)return {status:'blocked',message:'学习分区已变化或仍在读取，未恢复练习。'};
  if(!practiceWorkflow.sessions.some(session=>session.id===sessionId&&session.status==='active'))return {status:'blocked',message:'原在途题组已变化，请从练习记录核对。'};
  rememberPracticeOrigin(planReturnFocus.current?.element);const result=await practiceWorkflow.resume(sessionId);
  if(lrCurrent.current.scopeKey!==expectedScope||lrCurrent.current.practiceScopeKey!==expectedPracticeScope||!lrCurrent.current.canAccess())return {status:'blocked',message:'学习分区已变化，请在原分区核对恢复结果。'};
  const outcome=lrOutcome(result);if(outcome.status==='applied')setPlanRoute(null);return outcome;
 };
 const lrEntry=<LrGoalPersistentEntry controller={lrPlan} context={lrContext} current={currentLr} legacy={personalPlan.value} onPractice={startLrPractice} onContinue={continueLrPractice} onWords={()=>{if(!currentLr().canAccess)return;setPlanRoute(null);if(vocabularyWorkflow.projection?.plan)navigate('vocabulary');else openVocabularyPlan();}} onReview={()=>{if(!currentLr().canAccess)return;setPlanRoute(null);navigate('review');}}/>;
 const openSettings=(event?:{currentTarget?:unknown})=>openLearningPlan('goals',event);
 const startReview=()=>{const origin:PracticeTaskOrigin={kind:'review',count:5},matches=pendingPractice.filter(s=>s.integrityError!=='catalog-mismatch'&&s.task&&practiceTaskOriginKey(s.task.origin)===practiceTaskOriginKey(origin));if(matches.length===1){rememberPracticeOrigin();void practiceWorkflow.resume(matches[0].id);}else if(matches.length>1)openPracticeRecords(practiceTaskOriginKey(origin));else selectAndStart('review',undefined,5);};
 const downloadStudyBackup=()=>{if(!accountAccess())return;try{saveFile('lantern-my-study-records.json',JSON.stringify(createStudyBackup(data),null,2));toast.success('学习记录备份已生成，请确认文件已保存。');}catch(error){toast.error(error instanceof StudyBackupDateError?error.message:'备份暂时无法生成，当前记录未改。');}};
 const readBlocked=ready&&recordsReadable===false;
 // A failed read may retain the previous projection. Only a verified, readable
 // snapshot can establish an empty plan or supply a file for this owner.
 const planReadError=readBlocked?'学习记录暂时无法读取':legacyVocabulary.error?'词库记录暂时无法读取':vocabularyWorkflow.error?'单词计划暂时无法读取':'';
 const planSnapshot=ready&&!planReadError&&legacyVocabulary.ready&&vocabularyWorkflow.ready?vocabularyWorkflow.projection:null;
 const planPending=!planSnapshot||vocabularyWorkflow.refreshing;
 const dailyNewLabel=planReadError?'暂时无法读取':planSnapshot?.plan?`每天 ${planSnapshot.plan.dailyNew} 词`:planPending?'读取中…':'尚未设定';
 const exportPlan=planPending?null:planSnapshot?.plan;
 const retryPlanRead=()=>{
  if(!accountAccess())return;
  if(readBlocked)window.location.reload();
  else if(legacyVocabulary.error)legacyVocabulary.retry();
  else if(vocabularyWorkflow.error)void vocabularyWorkflow.refresh();
 };
 const downloadPlanText=()=>{
  if(!accountAccess()||!exportPlan)return;
  const plan=exportPlan;
  const book=plan.bookId==='general-base-1.2'?'通用基础':plan.bookId==='combined-with-supplement-1.2'?'托业备考':getWorkflowBook(plan.bookId).name;
  const text=['微光 · 单词计划',`词本：${book}`,`总覆盖目标：${plan.goal}`,`每日新词：${plan.dailyNew}`,`学习日：${plan.weekdays.map(day=>['','周一','周二','周三','周四','周五','周六','周日'][day]).join('、')}`,`时区：${profile.timezone}`,`导出时间：${new Date().toISOString()}`,'','此文件供阅读，不能用于恢复记录。'].join('\n');
  saveFile('lantern-vocabulary-plan.txt',text,'text/plain;charset=utf-8');
 };
 const downloadRecap=()=>{if(!accountAccess())return;
  const {recommendation}=dailyPlan(data,questions,prompts,today);
  const focusEvidence=recommendation.parts.find(item=>item.part===recommendation.focusPart);
  const weakest=focusEvidence?{part:focusEvidence.part,name:PARTS[focusEvidence.part-1],total:focusEvidence.sampleCount,rate:Math.round((focusEvidence.accuracy??0)*100)}:undefined;
  const s=`# 微光英语 · 周复盘\n\n日期：${today}\n近7天启动：${starts}天\n已记录学习：${weekMinutes}分钟\n听读首次作答：${first.length}题\n口语录音：${data.recordings.length}段\n${weakest?`依据今日之前${weakest.total}道该Part首答，建议加强Part ${weakest.part}练习；不是能力判定`:'当前首答证据不足或未达到加强练习条件，先继续探索；不估分'}\n\n## 学习反馈\n${data.checkins.filter(c=>c.date>=dayOffset(today,-6)).map(c=>`- ${c.date} · ${c.minutes}分钟 · ${c.load}：${c.note||'未填写卡点'}`).join('\n')}\n\n漏一天不补两天。练习表现与正式成绩分开记录。`;saveFile('lantern-weekly-review.md',s,'text/markdown');};
 const transfer=practiceTransfer?TRANSFER_SCOPES[practiceTransfer]:undefined;
 const recordDetail=transfer?.detail??(remoteLearningEnabled?'联网后会同步此账号的学习记录。':'本版学习记录保存在此设备。换机前请导出备份。');
 const storageDetail=groupContinuationEnabled?recordDetail+' 普通阅读组保存并返回后，联网会补传组进度。可用同一账号在另一设备的练习记录中继续。':recordDetail;
 const syncLabel=sync==='synced'?'已同步':sync==='loading'?'同步中':sync==='local'?'本机保存':sync==='blocked'?'同步需处理':'等待同步';

 const workspacePositions=useRef(new Map<string,{scroll:number;focus:HTMLElement|null}>());
 const workspaceViewRef=useRef(nav);workspaceViewRef.current=nav;
 const restoreWorkspacePosition=(next:string)=>requestAnimationFrame(()=>{
  if(workspaceViewRef.current!==next)return;
  const saved=workspacePositions.current.get(next);window.scrollTo({top:saved?.scroll??0,behavior:'auto'});
  if(saved?.focus?.isConnected)saved.focus.focus({preventScroll:true});
 });
 const navigate=(next:string)=>{next=availableWorkspaceNav(next);if(queue||speaking||mockOpen||practiceLookup||practiceSettlementId)return;if(next!=='vocabulary')setVocabReviewDirect(null);if(next==='account'){if(!accountAccess())return;if(onAccount)onAccount();else if(!nativeMode)window.location.assign('/account?from=workspace');return;}workspacePositions.current.set(nav,{scroll:window.scrollY,focus:document.activeElement instanceof HTMLElement?document.activeElement:null});setVocabFocus(false);if(next!=='train')setListeningFocused(false);setNav(next);window.scrollTo({top:0});const {lanternVocabularyView,lanternPracticeView,lanternPracticeSubview,lanternSpeakingView,lanternPracticeLookup,...state}=window.history.state||{};window.history.pushState({...state,lanternWorkspaceView:next,lanternWorkspaceFrom:nav},'');};
 function backWithinWorkspace(){
  if(nav==='train'&&listeningFocused){setListeningFocused(false);return;}
  const parent=workspaceParent(nav);
  if(window.history.state?.lanternWorkspaceView===nav&&typeof window.history.state?.lanternWorkspaceFrom==='string'&&window.history.state.lanternWorkspaceFrom!==nav){window.history.back();return;}
  setVocabFocus(false);setNav(parent);window.history.replaceState({...window.history.state,lanternWorkspaceView:parent},'');restoreWorkspacePosition(parent);
 }
 function openPracticeRecords(filter?:string){recordScroll.current=window.scrollY;if(nav!=='train')navigate('train');setTrainingTab('lr');setPracticeRecords({filter});}
 function closePracticeRecords(){setPracticeRecords(null);requestAnimationFrame(()=>window.scrollTo({top:recordScroll.current,behavior:'auto'}));}
 const requestPracticeRestart=(session:PracticeSession)=>{setRestartError('');setPracticeRestart({session,requestId:createId(),scope:practiceWorkflow.scopeKey});};
 const confirmPracticeRestart=()=>{const intent=practiceRestart;if(!intent||intent.scope!==practiceWorkflow.scopeKey||!accountAccess())return;void practiceWorkflow.restart(intent.session.id,{requestId:intent.requestId,expectedRevision:intent.session.revision}).then(result=>{if(latestPracticeScope.current!==intent.scope||!accountAccess())return;if(result.status==='started'||result.status==='restored'){setPracticeHistoryId(null);setPracticeRestart(null);setRestartError('');}else setRestartError('reason'in result?result.reason:'尚未确认，请重新核对后重试。');});};
 const renderPracticeTaskAction=(origin:PracticeTaskOrigin,label:string,onNew:()=>void,startLabel?:string)=><PracticeTaskActions origin={origin} label={label} sessions={practiceWorkflow.sessions} disabled={!practiceWorkflow.ready||practiceWorkflow.busy||!!practiceWorkflow.error} onNew={onNew} onResume={id=>{rememberPracticeOrigin();void practiceWorkflow.resume(id);}} onChoose={openPracticeRecords} onRestart={requestPracticeRestart} startLabel={startLabel}/>;
 const practiceBatchGroups=(origin:PracticeTaskOrigin,items:readonly Question[])=>{
  const plan=practiceWorkflow.batchPlans.find(item=>practiceTaskOriginKey(item.origin)===practiceTaskOriginKey(origin));
  const groups=plan?.groups??partitionPracticeBatch(items);
  const views:GroupView[]=groups.map(group=>{const sessions=plan?sortPracticeSessions(practiceWorkflow.sessions.filter(session=>session.task?.origin.batchId===plan.id&&session.task.origin.batchIndex===group.index)):[];const current=sessions.find(session=>session.status==='active')??sessions.find(session=>session.status==='completed');return {id:String(group.index),index:group.index,count:group.questionIds.length,status:current?.status==='active'?'active':current?.status==='completed'?'completed':'unstarted',saved:current?practiceSavedCount(current):0};});
  return {plan,views,total:groups.reduce((n,group)=>n+group.questionIds.length,0)};
 };
 const openPracticeBatch=(origin:PracticeTaskOrigin,label:string,items:readonly Question[],index:number,remember=true,returnFocus?:HTMLElement|null)=>{
  if(remember)rememberPracticeOrigin(returnFocus);
  void practiceWorkflow.openBatch(origin,label,items,index).then(result=>{if(['blocked','conflict','pending','unknown'].includes(result.status)&&'reason'in result){toast.error(result.reason);if(remember)restorePracticeOrigin();}});
 };
 const renderPracticeBatchAction=(collection:string,items:Question[])=>{
  const origin:PracticeTaskOrigin={kind:'listening',collection},label='听力练习';
  try{const {plan,views,total}=practiceBatchGroups(origin,items);return <PracticeBatchActions groups={views} total={total} label={label} disabled={!practiceWorkflow.ready||practiceWorkflow.busy||!!practiceWorkflow.error} onOpen={(id,returnFocus)=>openPracticeBatch(origin,label,items,Number(id),true,returnFocus)} onHistory={(id,returnFocus)=>{const session=plan&&sortPracticeSessions(practiceWorkflow.sessions.filter(item=>item.task?.origin.batchId===plan.id&&item.task.origin.batchIndex===Number(id)&&item.status==='completed'))[0];if(session){rememberPracticeOrigin(returnFocus);setPracticeHistoryId(session.id);void practiceWorkflow.resume(session.id).then(result=>{if(result.status==='blocked'){setPracticeHistoryId(null);toast.error(result.reason);restorePracticeOrigin();}});}}}/>;}catch{return <p role="alert">分组暂时无法读取，请稍后重试。</p>;}
 };
 const continuePracticeBatch=()=>{
  const origin=practiceWorkflow.session?.task?.origin;if(!origin?.batchId)return false;
  const plan=practiceWorkflow.batchPlans.find(item=>item.id===origin.batchId);if(!plan){toast.error('原分组计划暂时无法读取，已有记录保留。');return true;}
  const {views}=practiceBatchGroups(plan.origin,[]),next=views.find(item=>item.status==='active'&&item.saved>0)??views.find(item=>item.status!=='completed');
  if(next)openPracticeBatch(plan.origin,practiceWorkflow.session?.task?.label??'听力练习',[],next.index,false);else toast.message('全部组已完成。');return true;
 };
 const openVocabularyPlan=()=>openLearningPlan('word');
 const openVocabularyStudy=()=>{setVocabEntryView('study');navigate('vocabulary');};
 const openVocabularyReview=(autoStart:boolean)=>{if(!accountAccess())return;setVocabReviewDirect({owner,token:createId(),autoStart});navigate('vocabulary');};
 const startPlanReview=async()=>{
  if(!accountAccess()||planReviewBusy||!vocabularyWorkflow.ready||vocabularyWorkflow.error)return;
  if(vocabularyWorkflow.activeSession?.status==='active'){openVocabularyStudy();return;}
  const key=vocabularyWorkflow.scopeKey,epoch=practiceOriginScope.current.epoch;setPlanReviewBusy(true);
  const permit=()=>{const current=practiceOriginScope.current;return current.access()&&current.scope===key&&current.epoch===epoch&&current.nav==='review';};
  try{const result=await vocabularyWorkflow.startGroup('review',permit);if(!permit())return;if(result.status==='applied'||result.status==='replayed')openVocabularyStudy();else toast.message('reason'in result?result.reason:'计划复习暂不可用。');}
  catch(error){const current=practiceOriginScope.current;if(current.access()&&current.scope===key&&current.epoch===epoch&&current.nav==='review')toast.error(error instanceof Error?error.message:'计划复习暂不可用。');}
  finally{const current=practiceOriginScope.current;if(current.scope===key&&current.epoch===epoch)setPlanReviewBusy(false);}
 };
 const directVocabularyReview=vocabReviewDirect?.owner===owner?vocabReviewDirect:null;
 const previousFocusNav=useRef(nav);
 useLayoutEffect(()=>{const previous=previousFocusNav.current;previousFocusNav.current=nav;if(!isPersonalPage(nav)&&!(nav==='today'&&isPersonalPage(previous)))return;const title=document.querySelector<HTMLElement>('#workspace-main h1');if(title){title.tabIndex=-1;title.focus({preventScroll:true});}},[nav]);
 const restoreLookupFocus=(focus:HTMLElement|null)=>requestAnimationFrame(()=>{const target=focus?.isConnected&&!focus.hasAttribute?.('disabled')?focus:document.querySelector<HTMLElement>('[data-workflow-origin],#workspace-main');target?.focus({preventScroll:true});});
 const openExampleLookup=(term:string,trigger:HTMLElement|null,origin:'practice'|'vocabulary'='vocabulary')=>{if(lookupRef.current)return;lookupReturnRef.current=null;const lookup={term,token:createId(),focus:trigger,origin,scroll:window.scrollY};window.history.pushState({...window.history.state,lanternPracticeLookup:lookup.token},'');lookupRef.current=lookup;setPracticeLookup(lookup);};
 const openPracticeLookup=(term:string)=>{if(!queue)return;openExampleLookup(term,document.activeElement instanceof HTMLElement?document.activeElement:null,'practice');};
 const closePracticeLookup=()=>{const lookup=lookupRef.current;if(!lookup)return;lookupReturnRef.current=lookup;lookupRef.current=null;setPracticeLookup(null);if(window.history.state?.lanternPracticeLookup===lookup.token){consumedLookupPop.current=true;window.history.back();}window.scrollTo(0,lookup.scroll);restoreLookupFocus(lookup.focus);};
 useEffect(()=>{const pop=(event:PopStateEvent)=>{if(consumedLookupPop.current){consumedLookupPop.current=false;event.stopImmediatePropagation?.();return;}const lookup=lookupRef.current;if(lookup&&event.state?.lanternPracticeLookup!==lookup.token){event.stopImmediatePropagation?.();lookupReturnRef.current=lookup;lookupRef.current=null;setPracticeLookup(null);window.scrollTo(0,lookup.scroll);restoreLookupFocus(lookup.focus);}};window.addEventListener('popstate',pop,true);return()=>window.removeEventListener('popstate',pop,true);},[]);
 const restoreSearchOrigin=(next:string)=>{const saved=searchOrigin.current;if(!saved||next!==saved.nav)return;requestAnimationFrame(()=>{window.scrollTo(0,saved.scroll);const matches=[...document.querySelectorAll<HTMLElement>('button,a,input,select,textarea')].filter(e=>e.tagName===saved.focusTag&&e.getAttribute('aria-label')===saved.focusLabel&&(e.textContent||'')===saved.focusText);const candidate=saved.focus?.isConnected?saved.focus:matches.at(Math.max(0,saved.focusIndex));const visible=(element:HTMLElement|undefined|null)=>!!element&&(typeof element.getClientRects!=='function'||element.getClientRects().length>0);const target=visible(candidate)?candidate:saved.searchTrigger?document.querySelector<HTMLElement>('.workspace-search-entry'):matches.find(visible);target?.focus({preventScroll:true});});};
 const returnFromSearch=()=>{setVocabFocus(false);setNav(searchFrom);if(window.history.state?.lanternWorkspaceView==='search'){consumedSearchPop.current=true;window.history.back();}else window.history.replaceState({...window.history.state,lanternWorkspaceView:searchFrom},'');restoreSearchOrigin(searchFrom);};
 const openSearch=()=>{if(queue||speaking||mockOpen||practiceLookup||practiceSettlementId||vocabFocus||checkinOpen||!!planRoute||themeOpen||installOpen||recordingPlay){toast.message('请先返回学习页面，再查词。');return false;}if(nav==='search'){document.querySelector<HTMLInputElement>('.vocab-redesign input[type=search]')?.focus();return true;}const originFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;searchOrigin.current={nav,scroll:window.scrollY,focus:originFocus,focusTag:originFocus?.tagName||'',focusLabel:originFocus?.getAttribute('aria-label')??null,focusText:originFocus?.textContent||'',searchTrigger:!!originFocus&&(originFocus.classList?.contains('workspace-search-entry')||!!originFocus.closest?.('.workspace-sidebar nav')&&(originFocus.textContent||'').trim()==='查词'),focusIndex:originFocus?Array.from(document.querySelectorAll?.('button,a,input,select,textarea')||[]).filter(e=>e.tagName===originFocus.tagName&&e.getAttribute('aria-label')===originFocus.getAttribute('aria-label')&&(e.textContent||'')===(originFocus.textContent||'')).indexOf(originFocus):-1};setSearchFrom(nav);navigate('search');return true;};
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.isComposing||e.keyCode===229)return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(openSearch())requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.vocab-redesign input[type=search]')?.focus());}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[nav,queue,speaking,mockOpen,vocabFocus,checkinOpen,planRoute,themeOpen,installOpen,recordingPlay]);
 useEffect(()=>{const pop=(e:PopStateEvent)=>{if(consumedSearchPop.current){consumedSearchPop.current=false;restoreSearchOrigin(searchOrigin.current?.nav||'');return;}if(e.state?.lanternVocabularyView)return;if(queue||speaking||mockOpen||practiceSettlementId||vocabFocus)return;const next=typeof e.state?.lanternWorkspaceView==='string'?availableWorkspaceNav(e.state.lanternWorkspaceView):null;if(typeof next==='string'){if(next===nav)return;setNav(next);if(nav==='search')restoreSearchOrigin(next);else restoreWorkspacePosition(next);}else{setNav('today');if(nav==='search')restoreSearchOrigin('today');}};window.addEventListener('popstate',pop);return()=>window.removeEventListener('popstate',pop);},[nav,queue,speaking,mockOpen,practiceSettlementId,vocabFocus]);
 const pageTitles:Record<string,string>={today:'今日学习',train:'练习',review:'复习',progress:'进度',resources:'发现',backups:'数据管理',art:'内容与来源'};
 const progressMetrics=<div className="metrics-grid">{[{label:'近7天学习时间',value:weekMinutes,unit:'分钟',icon:Clock},{label:'近7天启动',value:starts,unit:'天',icon:Flame},{label:'听读首次作答',value:first.length,unit:'题',icon:BookOpen},{label:'口语录音',value:data.recordings.length,unit:'段',icon:Mic}].map(m=><div key={m.label} className="metric panel"><div><span>{m.label}</span><m.icon size={17}/></div><strong>{m.value}<small>{m.unit}</small></strong></div>)}</div>;
 const matchingRemedy=(plan:RemedyPreview)=>sortPracticeSessions(practiceWorkflow.sessions.filter(s=>s.task?.origin.kind==='exam-remedy'&&s.task.origin.exam&&remedyRequestId(s.task.origin.exam)===remedyRequestId(plan.link)))[0];
 if(mockOpen&&!queue&&!practiceSettlementId)return <main className="mock-shell"><MockExam ownerId={examOwner} cloudEnabled={remoteLearningEnabled} onClose={()=>{remedyReturn.current=undefined;setMockOpen(false);}} remedy={owner?{
  from:remedyReturn.current,busy:!practiceWorkflow.ready||practiceWorkflow.busy,
  status:plan=>matchingRemedy(plan)?.status,
  open:async(plan,from)=>{
   if(!accountAccess()||!plan.queue.length)return;
   remedyReturn.current=from;
   const previous=matchingRemedy(plan);
   setPracticeHistoryId(previous&&previous.status!=='active'?previous.id:null);
   const result=previous?await practiceWorkflow.resume(previous.id):await practiceWorkflow.start(plan.queue,{unitIds:[...new Set(plan.queue.map(q=>'group:'+q.part+':'+q.groupId))],requestId:remedyRequestId(plan.link),task:{origin:{kind:'exam-remedy',exam:plan.link},label:'模考阅读补练 · Part 7 · 原卷 v'+plan.link.version}});
   if(!['started','restored','replayed'].includes(result.status))throw Error('补练进度尚未确认，请从原记录重试。');
  },
 }:undefined}/></main>;
 const showIndependentPractice=!!queue&&practiceWorkflow.session?.id!==practiceHistoryId&&(practicePageMode||listeningQuestionOpen);
 if(nativeMode&&!ready)return <NativeStudyWait label="正在读取学习记录…"/>;
 return <><div hidden={showIndependentPractice}><WorkspaceShell discoveryFeedActive={nav==='resources'&&!discoveryLibraryActive} nav={nav} theme={displayTheme} reviewCount={due.length} onNavigate={navigate} onSearch={openSearch} focused={vocabFocus||listeningFocused||nav==='search'||!!queue||!!speaking} onProfile={()=>navigate('profile')} onBack={backWithinWorkspace} backLabel={nav==='profile'?'上一页':workspaceParent(nav)==='today'?'今日学习':workspaceParent(nav)==='about'?'关于微光':'我的'}>
 {nav!=='search'&&nav!=='vocabulary'&&nav!=='today'&&!isPersonalPage(nav)&&nav!=='settings'&&!(nav==='train'&&listeningFocused)&&!(nav==='resources'&&(!discoveryLibraryActive||resourceFocus))&&<WorkspaceHeading title={pageTitles[nav]||'学习'}/>}
 {ready&&['today','train'].includes(nav)&&<>
  {practiceWorkflow.error&&<section className="workspace-save-error" role="alert"><b>练习会话暂时不可用</b><p>{practiceWorkflow.error} 原记录保留，查词与未受影响的功能仍可使用。</p><button className="button secondary" onClick={()=>void practiceWorkflow.refresh()}>重新读取</button></section>}
 </>}
 {vocabularyWorkflow.wordRatingSyncPending&&<section className="workspace-save-error" role="status"><p>词卡评级尚未同步，本机记录已保留。</p><button className="button secondary" onClick={()=>window.dispatchEvent(new CustomEvent('lantern-word-rating-committed',{detail:owner}))}>重新同步</button></section>}
 {issues.length>0&&<section className="sync-issues panel" aria-label="同步问题"><h2>有记录尚未同步</h2><p>本机记录会保留。可以继续学习，稍后处理。</p>{issues.map(issue=><div key={issue.kind+issue.id}><div><b>{issue.kind==='recording'?(data.recordings.find(r=>r.id===issue.id)?.title||'口语录音'):issue.kind==='session'?'账号同步':'学习记录'}</b><p>{issue.reason}</p>{issue.status==='waiting'&&<small>自动尝试 {issue.attempts} / 3 · 稍后继续</small>}</div><button className="text-button" disabled={sync==='loading'} onClick={()=>retryIssue(issue)}>重新尝试<RefreshCw size={14}/></button></div>)}</section>}
 {recoveryClip&&!speaking&&<section className="workspace-save-error" role="status"><b>{recoveryClip.processing?'录音正在整理':'有一段口语录音尚未保存'}</b><p>临时音频仅属于当前记录范围。可恢复回听、重试保存、下载备份或明确放弃；关闭页面会丢失临时音频。</p><button className="button secondary" disabled={recoveryClip.processing} onClick={()=>setSpeaking(recoveryClip.prompt)}>恢复未保存录音</button></section>}
 {!ready?<div className="panel loading-panel" role="status">正在读取学习记录…</div>:readBlocked&&!['search','vocabulary','settings','backups','art','profile','themes','about','account'].includes(nav)?<section className="workspace-save-error" role="alert"><b>学习记录暂时无法读取</b><p>当前记录已停止写入。请保留设备数据与备份，更新应用后重试；不会用空白记录覆盖已有数据。</p><button className="button secondary" onClick={()=>window.location.reload()}>重新读取</button></section>:<>
 {nav==='art'&&PUBLIC_COURSE_EDITION&&<div className="workspace-sources"><section className="panel"><h2>本版课程与素材来源</h2><p>{activeQuestions.length} 道练习题 · {PUBLIC_COURSE_EDITION.wordCount} 个词条</p>{PUBLIC_COURSE_EDITION.attributions.map(source=><p key={source}>{source}</p>)}</section></div>}
 {nav==='art'&&!PUBLIC_COURSE_EDITION&&<div className="workspace-sources"><section className="panel"><h2>原创练习与场景词</h2><p>{QUESTION_CATALOG_STATS.availableQuestions} 道可用练习题、{QUESTION_CATALOG_STATS.availableUnits} 个完整练习单元（含新增AI审阅阅读 {QUESTION_CATALOG_STATS.readingAddedQuestions} 题／{QUESTION_CATALOG_STATS.readingAddedUnits} 单元）；5 类口语任务及 807 个场景词，另有 55 个题内表达。答案依据、中文解析与表达示例用于学习，未经真人教师校审或题目统计标定。原创文本按 CC BY 4.0 分享。</p></section><section className="panel"><h2>通用英汉查词</h2><p>84,979 条按需加载，来自中文维基词典贡献者及 Kaikki 提取，按 CC BY-SA 4.0 保留来源、许可与原词条编辑历史。通用词典不是托业考纲，不保证例句和内置音频。</p><a href="https://kaikki.org/dictionary/Chinese/" target="_blank" rel="noreferrer">查看词典数据来源</a></section><section className="panel"><h2>官方与外站材料</h2><p>资料在原网站使用，保留各自提供者、访问条件与学习步骤。应用不重新发布官方题目或真人音轨；TOEIC 是 ETS 注册商标，本项目为独立学习工具。</p><button className="text-button" onClick={()=>navigate('resources')}>浏览学习资料<ArrowRight size={16}/></button></section><section className="panel"><h2>私人题包</h2><p>仅导入自己有权使用的材料。题包上传与下载按账号隔离；模考记录保存在当前作答设备，上传题包不会同步考试记录。</p></section><section className="panel"><h2>界面主题</h2><p>{PRIVATE_THEME_CREDIT}</p></section></div>}
 {nav==='today'&&<TodayDashboard theme={displayTheme} listeningActive={!showIndependentPractice && !queue && !practiceRecords && !planRoute && !vocabFocus && !speaking && !mockOpen && !recordingPlay && !checkinOpen}
  dateLabel={formatStudyDate(now,profile.timezone,{month:'long',day:'numeric',weekday:'long'})}
  wordTask={<TodayVocabularyTask onPlanOverview={()=>openLearningPlan('overview')} workflow={vocabularyWorkflow} theme={displayTheme} compact onOpen={openVocabularyPlan} onOpenStudy={openVocabularyStudy} disabled={!!practiceLookup}/>}
  wordSummary={vocabularyWorkflow.projection?.plan?`${vocabularyWorkflow.projection.daily.newDone} / ${vocabularyWorkflow.projection.plan.dailyNew} 词 · ${vocabularyWorkflow.projection.daily.newRemaining} 待学`:vocabularyWorkflow.ready?'尚未制定计划':'正在读取计划'}
  reviewSummary={vocabularyWorkflow.error||legacyVocabulary.error?'复习记录暂未读入':vocabularyWorkflow.projection&&vocabularyDueCount!==null?`计划 ${vocabularyWorkflow.projection.daily.reviewRemaining} 词 · 词卡 ${vocabularyDueCount} 词 · ${due.length} 道题待复习`:'正在读取复习安排'}
  onOpenPlan={openVocabularyPlan} practiceSummary={recentPractice?`${practiceTaskLabel(recentPractice)} · ${practiceProgressText(recentPractice)}`:'按专项选择练习'} practiceLabel={recentPractice?(recentPractice.task&&!recentPractice.integrityError?'继续':'查看记录'):'选择题型'} pendingPracticeCount={pendingPractice.length} onPracticeRecords={()=>openPracticeRecords()} onOpenPractice={()=>{if(recentPractice?.task&&!recentPractice.integrityError){rememberPracticeOrigin();void practiceWorkflow.resume(recentPractice.id);}else if(recentPractice)openPracticeRecords();else navigate('train');}} onOpenReview={()=>navigate('review')}
  disabled={readBlocked||!ready} journey={<><section className="panel" aria-label="今日听读计划" style={{marginTop:20}}><h2>个人听读计划</h2>{!lrPlan.ready?(lrPlan.error?null:<p role="status">正在读取本机听读计划</p>):lrPlan.value?<p>目标 {lrPlan.value.goal.target} · 截止 {lrPlan.value.goal.examDate} · 已保存，可重开续用。阶段按计划自动安排，进展仍需独立复测。</p>:<p>填写个人听读目标分和截止日期即可开始，成绩与可学时段可稍后补充。</p>}{lrPlan.error&&<p role="alert">{lrPlan.error} <button type="button" className="text-button" onClick={()=>void lrPlan.refresh()}>重新读取听读计划</button></p>}{lrPlan.value&&pendingPractice.length>lrActiveSessions.length&&<p>其他在途组仍保留在练习记录，可从原断点继续。</p>}<button type="button" className="text-button" disabled={!ready||readBlocked||!lrPlan.ready||lrPlan.busy} onClick={()=>openLearningPlan('lr')}>{lrPlan.value?'查看听读计划':'制定听读计划'}</button></section><PersonalJourney oralOnly={!!lrPlan.value} plan={personalPlan.value} input={journeyInput} ready={personalPlan.ready&&ready&&!readBlocked&&vocabularyWorkflow.ready&&!vocabularyWorkflow.error&&practiceWorkflow.ready&&!practiceWorkflow.error} error={personalPlan.error||practiceWorkflow.error||vocabularyWorkflow.error} onPlan={()=>openLearningPlan('personal')} onWords={()=>{if(!accountAccess())return;if(vocabularyWorkflow.projection?.plan)navigate('vocabulary');else openVocabularyPlan();}} onReview={()=>{if(accountAccess())navigate('review');}} onPractice={(ids,kind)=>{if(!accountAccess()||personalPlan.busy)return;launchPractice(questions.filter(q=>ids.includes(q.id)),undefined,{origin:{kind:'daily',day:today,collection:`personal-${personalPlan.value?.revision}-${kind}`},label:kind==='listening'?'个性化今日听力':'个性化今日阅读'});}} onSpeaking={id=>{if(accountAccess())openSpeaking(prompts.find(prompt=>prompt.id===id)??null);}}/></>}/>}
 {nav==='vocabulary'&&(directVocabularyReview?<VocabularyLibrary key={directVocabularyReview.token} owner={owner} online={remoteLearningEnabled} initialMode='learn' initialFilter='due' autoStartDue={directVocabularyReview.autoStart} backLabel='返回复习' onBack={()=>navigate('review')} onExampleLookup={(term,trigger)=>openExampleLookup(term,trigger)} renderPlanAction={word=><CandidateAction workflow={vocabularyWorkflow} word={word} disabled={!!practiceLookup}/>} onFocusChange={setVocabFocus} overlayBlocked={!!practiceLookup||!!queue||!!speaking||mockOpen||checkinOpen||!!planRoute||themeOpen||installOpen||!!recordingPlay} onQuestion={id=>launchPractice(expandQuestionGroups(questions,new Set([id])))}/>:<section data-workflow-origin tabIndex={-1}>{vocabularyWorkflow.ready&&!vocabularyWorkflow.error&&<ThemeScene theme={displayTheme} scene="vocabularyOverview" className="v041-vocabulary-overview-art"/>}<VocabularyPlan initialPrevious={vocabularyPrevious} onPreviousChange={setVocabularyPrevious} onEditPlan={()=>openLearningPlan('word')} onCancel={backWithinWorkspace} workflow={vocabularyWorkflow} theme={displayTheme} entryView={vocabEntryView} onOpenSearch={openSearch} onExampleLookup={(term,trigger)=>openExampleLookup(term,trigger)} overlayBlocked={!!practiceLookup||!!queue||!!speaking||mockOpen||checkinOpen||!!planRoute||themeOpen||installOpen||!!recordingPlay}/><WordLibraryDetails key={owner||'device'} hidden={!vocabularyWorkflow.error&&(!vocabularyWorkflow.ready||!vocabularyWorkflow.projection)}><VocabularyLibrary online={remoteLearningEnabled} key={(owner||'device')+'-learn'} owner={owner} initialMode='learn' onExampleLookup={(term,trigger)=>openExampleLookup(term,trigger)} renderPlanAction={word=><CandidateAction workflow={vocabularyWorkflow} word={word} disabled={!!practiceLookup}/>} onFocusChange={setVocabFocus} overlayBlocked={!!practiceLookup||!!queue||!!speaking||mockOpen||checkinOpen||!!planRoute||themeOpen||installOpen||!!recordingPlay} onQuestion={id=>launchPractice(expandQuestionGroups(questions,new Set([id])))}/></WordLibraryDetails></section>)}
 {nav==='search'&&<VocabularyLibrary online={remoteLearningEnabled} key={(owner||'device')+'-dictionary'} owner={owner} initialMode='dictionary' onBack={returnFromSearch} onExampleLookup={(term,trigger)=>openExampleLookup(term,trigger)} renderPlanAction={word=><CandidateAction workflow={vocabularyWorkflow} word={word} disabled={!!practiceLookup}/>} onFocusChange={setVocabFocus} overlayBlocked={!!practiceLookup||!!queue||!!speaking||mockOpen||checkinOpen||!!planRoute||themeOpen||installOpen||!!recordingPlay} onQuestion={id=>launchPractice(expandQuestionGroups(questions,new Set([id])))}/>}
 {nav==='train'&&<>{!listeningFocused&&<ThemeScene theme={displayTheme} scene="practiceOverview"/>}<PracticeHome listeningFocused={listeningFocused} onListeningFocusChange={setListeningFocused} practiceSessions={practiceWorkflow.sessions} renderBatchAction={renderPracticeBatchAction} questions={activeQuestions} listening={LISTENING_COLLECTION_QUESTIONS} busy={!practiceWorkflow.ready||practiceWorkflow.busy} speakingMode={speakingMode} tab={trainingTab} onTab={setTrainingTab} renderTaskAction={renderPracticeTaskAction} onRecords={()=>openPracticeRecords()} recordsContent={practiceRecords?<PracticeRecords handoff={groupChannel?<PracticeGroupHandoff key={practiceWorkflow.scopeKey} channel={groupChannel} workflow={practiceWorkflow}/>:undefined} workflow={practiceWorkflow} filter={practiceRecords.filter} onBack={closePracticeRecords} onRestart={requestPracticeRestart} onSettle={setPracticeSettlementId} onView={session=>{rememberPracticeOrigin();setPracticeHistoryId(session.status==='active'?null:session.id);void practiceWorkflow.resume(session.id).then(result=>{if('reason'in result&&accountAccess())toast.message(result.reason);});}}/>:undefined} onStart={(rows,task)=>launchPractice(rows,undefined,task,'new')} onPart={(part,task)=>startPart(part,5,task)} onCustom={(part,count,task)=>startPart(part,count,task)} onWrong={(part,count,task)=>selectAndStart('wrong',part,count,undefined,task)} onListeningWrong={task=>{const selected=selectPractice(listeningReviewQuestions,data.attempts,{intent:'wrong',targetCount:Math.min(200,listeningReviewQuestions.length)});if(selected.kind==='queue')launchPractice(selected.questions,undefined,task,'new');else toast.message('本集合暂无待练错题。');}} mockEntryRef={mockEntry} onMock={openPracticeExam}><SpeakingTaskCatalog prompts={prompts} onOpen={openSpeaking}/><SpeakingRecordingHistory key={owner||'device'} recordings={data.recordings} timezone={profile.timezone} nativeMode={nativeMode} onPlay={playRecording} onRestore={restoreRecordingFile}/></PracticeHome></>}
 {nav==='review'&&<><div className="kimi-review-lead"><VocabularyReviewSummary online={remoteLearningEnabled} owner={owner} onOpen={openVocabularyReview}/><ThemeScene theme={displayTheme} scene="reviewOverview"/></div><section className="review-plan panel" aria-label="计划复习"><h2>计划复习</h2>{vocabularyWorkflow.error?<div role="alert"><p>{vocabularyWorkflow.error}</p><button type="button" className="text-button" onClick={()=>void vocabularyWorkflow.refresh()}>重新读取计划</button></div>:!vocabularyWorkflow.ready?<p role="status">正在读取计划复习…</p>:<><p>{vocabularyWorkflow.projection?.plan?`${vocabularyWorkflow.projection.daily.reviewRemaining} 个计划词待复习`:'尚未设置单词计划'}</p>{vocabularyWorkflow.activeSession?.status==='active'?<><p>已有进行中的词组，请先继续或完成该组。</p><button type="button" className="button secondary" disabled={planReviewBusy} onClick={startPlanReview}>继续当前词组</button></>:vocabularyWorkflow.projection?.plan&&vocabularyWorkflow.projection.daily.reviewRemaining>0?<button type="button" className="button secondary" disabled={planReviewBusy} onClick={()=>void startPlanReview()}>{planReviewBusy?'正在准备…':'开始计划复习'}</button>:<button type="button" className="text-button" onClick={openVocabularyPlan}>查看单词计划</button>}</>}</section><div className="review-banner panel"><div className="review-symbol"><RotateCcw size={31}/></div><div><h2>{due.length?`${due.length} 道题待复习`:'暂无到期题目'}</h2>{unavailableCount>0?<p>本版未收录 {unavailableCount} 道历史题的原题，作答记录已保留。</p>:!schedule.length&&<p>完成练习后建立复习安排。</p>}</div>{due.length>0&&<button className="button primary" onClick={startReview}>开始复习<ArrowRight size={17}/></button>}</div>{schedule.length?<div className="review-list">{schedule.map(s=>{const q=questionById.get(s.qid)!;return <button key={q.id} className="review-row" onClick={()=>launchPractice(expandQuestionGroups(questions,new Set([q.id])))}><div className={'review-state '+(s.wrong?'needs-work':'')}><BookOpen size={19}/></div><div><small>PART {q.part} · {q.skill}</small><h3>{q.title}</h3><p>{s.wrong?'上次作答有误，先找出判断依据':`连续答对 ${s.streak} 次 · 下次 ${dayKey(new Date(s.due),profile.timezone)}`}</p></div><span className="pill">{s.wrong?'待巩固':s.needsConfirmation?'待确认':s.isDue?'今日复习':'已安排'}</span><ChevronRight size={17}/></button>})}</div>:unavailableCount===0&&<div className="empty-state"><BookOpen size={36}/><h3>暂无题目复习记录</h3><p>完成一组练习，就会自动建立复习记录。</p><button className="button secondary" onClick={()=>startPart(5,3)}>从 3 道阅读题开始</button></div>}</>}
 {nav==='progress'&&<><div className="v041-progress-overview"><ThemeScene theme={displayTheme} scene="progressOverview" className="v041-progress-overview-art"/>{progressMetrics}</div><div className="progress-columns"><section className="panel"><div className="section-heading"><h2>学习时间</h2><span>近 7 天</span></div><div className="bar-chart" role="img" aria-label={'近7天学习分钟：'+week.map(x=>x.date+' '+x.minutes+'分钟，'+(x.started?'已启动':'未启动')).join('，')}>{week.map(d=><div key={d.date} className="chart-column"><span>{d.minutes||'—'}</span><div className="bar-track"><i style={{height:Math.max(2,d.minutes/Math.max(30,...week.map(x=>x.minutes))*100)+'%'}} className={d.started?'active':''}/></div><small>{d.date.slice(5).replace('-','/')}</small></div>)}</div></section><section className="panel"><div className="section-heading"><h2>首次正确率</h2><span>仅首次作答</span></div><div className="part-progress">{partStats.map(p=><div key={p.part}><div><span>Part {p.part} · {p.name}</span><small>{p.rate===null?'待测':`${p.correct}/${p.total} · ${p.rate}%`}</small></div><Progress value={p.rate||0}/></div>)}</div><p className="small muted">练习正确率不等同正式成绩；完整模考基线仍需单独测量。</p></section></div><section className="panel recap-panel"><div className="section-heading"><h2>周复盘</h2></div><p>{weekMinutes===0?'暂无学习记录。':`近7天启动 ${starts} 天，实际记录 ${weekMinutes} 分钟。${data.checkins.filter(c=>c.date>=dayOffset(today,-6)&&c.load==='重').length>=2?'你有多次反馈负荷重，建议下周减少每日任务。':'保持当前节奏，先把一个高频卡点练熟。'}`}</p><div className="journal">{data.checkins.length?data.checkins.slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,7).map(c=><article key={c.id}><span>{c.date.slice(5).replace('-','/')}</span><div><b>{c.minutes} 分钟 <small>· 负荷{c.load}</small></b><p>{c.note||'完成一次练习，继续前行。'}</p></div></article>):<p className="muted">还没有学习手记。完成练习后写下一个卡点即可。</p>}</div></section></>}
 {HAS_DISCOVERY_CONTENT&&(nav==='resources'||nav==='search'&&searchFrom==='resources')&&<section hidden={nav!=='resources'} className={'workspace-resource-stage'+(resourceFocus?' resource-detail-active':'')}>{discoveryLibraryActive&&<ThemeScene theme={displayTheme} scene="resourceLibrary"/>}<DiscoveryView initialNativeView={discoveryView} onNativeViewChange={setDiscoveryView} owner={owner} canAccess={accountAccess} active={nav==='resources'} libraryFocused={resourceFocus} onLibraryActiveChange={setDiscoveryLibraryActive} initialReturn={discoveryReturn} initialReturnToken={discoveryReturnToken} onReturnConsumed={consumeDiscoveryReturn} library={<><div className="workspace-resource-prelude"><details className="v041-secondary-tools"><summary>题包与模考</summary><div className="button-row"><button className="button secondary" onClick={()=>setMockOpen(true)}>本机题包与模考</button><button className="text-button" onClick={()=>saveFile('lantern-original-starter.json',JSON.stringify({version:'0.2.0',license:'CC-BY-4.0',attribution:'LANTERN 微光托业原创起步包',questions:activeQuestions,prompts},null,2))}>下载原创题包</button></div><ExamCollection checkins={data.checkins} onRecord={r=>{setMinutes(String(r.minutes));setSelectedResource({id:r.id,title:r.title});setNote('');setLoad('刚好');setCheckinError('');setCheckinOpen(true);}}/></details></div><ResourceLibrary initialReturn={discoveryReturn?.library} onBeforeExternal={state=>{if(!accountAccess())return false;const saved=rememberDiscoveryReturn(owner,{category:'library',query:'',savedOnly:false,scroll:state.scroll,entryId:null,library:state});if(!saved)toast.error('未保存返回位置，请稍后重试。');return saved;}} onDetailChange={setResourceFocus} checkins={data.checkins} checkinOpen={nav!=='resources'||!discoveryLibraryActive||checkinOpen||!!planRoute||themeOpen||installOpen||!!recordingPlay} recordsReady={ready&&!readBlocked} onRecord={r=>{setMinutes(String(r.minutes));setSelectedResource({id:r.id,title:r.title});setNote('');setLoad('刚好');setCheckinError('');setCheckinOpen(true);}}/></>}/></section>}
 </>}

 {nav==='profile'&&<PersonalSettings onAssistant={ONLINE_LEARNING_ASSISTANT_ENABLED&&nativeMode&&owner?()=>setAssistantSettingsRequest(value=>value+1):undefined}
  name={ready&&!readBlocked?profile.name:ready?'记录暂不可读':'正在读取记录'}
  scope={transfer?'当前微光账号':nativeMode?(owner?'鸿蒙账号 · 当前本机分区':'此设备 · 鸿蒙访客记录'):owner?'已登录 · 本机账号记录':'访客模式 · 此设备'}
  theme={displayTheme} dailyNewLabel={dailyNewLabel}
  accountLabel={owner?'已登录':'访客'} syncLabel={groupContinuationEnabled&&transfer?transfer.label+' · 阅读续做':transfer?.label??syncLabel}
  onPlan={()=>openLearningPlan('overview')} onThemes={()=>navigate('themes')} onAccount={()=>navigate('account')}
  onBackups={()=>navigate('backups')} onPreferences={openSettings}
  onRecordings={speakingMode==='none'?undefined:()=>{setTrainingTab('speaking');navigate('train');}} onAbout={()=>navigate('about')}
  onSync={transfer?()=>navigate('backups'):()=>void syncNow()} disabled={!ready||readBlocked} syncDisabled={!transfer&&(nativeMode||!owner||sync==='loading')}/>}
 {(nav==='themes'||nav==='settings')&&<ThemeSettings theme={displayTheme} onChange={changeTheme} disabled={!ready||readBlocked}/>}
 {nav==='about'&&<AboutSettings version={nativeMode?buildIdentity.versionName:release.version} buildId={nativeMode?buildIdentity.buildId:undefined} versionCode={nativeMode?buildIdentity.versionCode:undefined} nativeMode={nativeMode} onSources={()=>navigate('art')} onInstall={openInstall}/>}

 {nav==='backups'&&<div className="workspace-backups v041-data-management"><h1>数据管理</h1><p>{storageDetail}</p>
  <section className="panel"><h2>计划文本</h2>
   <p className="small muted" role={planReadError?'alert':'status'}>{planReadError||(planPending?'正在读取单词计划…':exportPlan?'可阅读，不用于恢复。':'暂无计划')}</p>
   <button className="button secondary" disabled={!exportPlan} onClick={downloadPlanText}>导出计划文本</button>
   {planReadError&&<button type="button" className="text-button" onClick={retryPlanRead}>重新读取计划</button>}
  </section>
  <section className="panel"><h2>学习记录</h2><p className="small muted">目标、作答、手记及录音元数据，不含音频文件。要保存录音原文件，请在录音历史中逐条另存。</p><div className="button-row"><button className="button secondary" disabled={!ready||readBlocked} onClick={downloadStudyBackup}><Download size={16}/>导出学习记录</button><button className="text-button" disabled={!ready||readBlocked} onClick={downloadRecap}>导出周复盘</button></div><StudyBackupRestore owner={owner} disabled={!ready||readBlocked} restore={restoreBackup}/></section><VocabularyRecordData key={(owner||'device')+'-data'} owner={owner} online={remoteLearningEnabled} wordRatingTransfer={practiceTransfer==='practiceWithWords'||practiceTransfer==='readWithWords'}/>
  <VocabularyWorkflowData workflow={vocabularyWorkflow} sourceUnavailable={readBlocked||!!legacyVocabulary.error}/>
  <MockExam ownerId={examOwner} cloudEnabled={remoteLearningEnabled} managementOnly onClose={()=>navigate('profile')}/></div>}
  {ONLINE_LEARNING_ASSISTANT_ENABLED&&nativeMode&&owner&&nav==='today'&&<div aria-hidden="true" style={{height:100}}/>}
  {ONLINE_LEARNING_ASSISTANT_ENABLED&&nativeMode&&owner&&<LearningAssistant key={owner} owner={owner} access={nativeThemeAccess} settingsRequest={assistantSettingsRequest} visible={ready&&nav==='today'&&!readBlocked&&!showIndependentPractice&&!queue&&!practiceRecords&&!planRoute&&!vocabFocus&&!speaking&&!mockOpen&&!recordingPlay&&!checkinOpen&&!themeOpen&&!installOpen}/> }
  </WorkspaceShell></div>
 {queue&&queue.length>0&&practiceWorkflow.session&&practiceWorkflow.session.id===practiceHistoryId&&<PracticeHistory session={practiceWorkflow.session} onClose={()=>void practiceWorkflow.closeView(practiceWorkflow.session!.id).then(result=>{if(result.status==='closed'){setPracticeHistoryId(null);restorePracticeOrigin();}})}/>}
 {queue&&queue.length>0&&practiceWorkflow.session&&practiceWorkflow.session.id!==practiceHistoryId&&<Practice mediaScope={JSON.stringify([owner,practiceWorkflow.scopeKey,practiceEpoch,practiceWorkflow.session.id])} onResumePractice={()=>{if(accountAccess()&&isNativeForeground()&&document.visibilityState!=='hidden'){resumeCaptureBlocked.current=false;resumePublish.current?.();}}} onPageModeChange={setPracticePageMode} key={JSON.stringify([owner,practiceWorkflow.scopeKey,practiceWorkflow.session.id])} queue={queue} attempts={data.attempts} onAttempt={addAttempt} onLookup={openPracticeLookup} lookupActive={!!practiceLookup} renderExample={text=><InteractiveExample text={text} disabled={!!practiceLookup} onLookup={(term,trigger)=>openExampleLookup(term,trigger,'practice')}/>} durable={{readError:practiceWorkflow.error||(!practiceWorkflow.ready?'正在重新读取记录…':undefined),retryRead:()=>void practiceWorkflow.refresh(),revision:practiceWorkflow.session.revision,training:practiceWorkflow.session.training,steps:practiceWorkflow.session.steps,updateTraining:practiceWorkflow.updateTraining,blocked:practiceBlocked?'旧学习记录引用缺失或内容不一致，请恢复相应学习记录备份后重新核对。':undefined,cursor:practiceWorkflow.session.cursor,choice:practiceWorkflow.session.steps[practiceWorkflow.session.cursor]?.choice??null,submitted:practiceWorkflow.session.steps[practiceWorkflow.session.cursor]?.status==='applied',finished:!practiceBlocked&&practiceWorkflow.session.status==='completed'&&practiceWorkflow.session.steps.every(step=>step.status==='applied'),correct:practiceWorkflow.session.steps.filter(step=>step.status==='applied'&&step.attempt?.correct).length,busy:practiceWorkflow.busy,submit:async(choice,seconds,permit,confidence)=>{const result=await practiceWorkflow.submit(choice,seconds,practiceWorkflow.session!.cursor,permit,confidence);return result.status==='applied'||result.status==='replayed';},next:async()=>{const result=await practiceWorkflow.next(practiceWorkflow.session!.cursor);return result.status==='applied'||result.status==='replayed'||result.status==='updated';}}} onClose={()=>{void practiceWorkflow.closeView().then(result=>{if(result.status==='closed')restorePracticeOrigin();});}} onSavedClose={()=>{void saveAndClosePractice();}} onFinish={()=>{setPracticeSettlementId(practiceWorkflow.session!.id);void practiceWorkflow.closeView();}} onContinue={mockOpen?undefined:()=>{if(!continuePracticeBatch())selectAndStart('continue',undefined,5,practiceWorkflow.session!.chainId);}} onSpecialty={mockOpen?undefined:()=>{void practiceWorkflow.closeView();setNav('train');}} onWrong={mockOpen?undefined:()=>selectAndStart('wrong',undefined,5)} onCustom={mockOpen?undefined:()=>{void practiceWorkflow.closeView();setNav('train');}}/>}
 <Dialog open={!!practiceLookup} onOpenChange={open=>{if(!open)closePracticeLookup();}}><DialogContent className="practice-lookup-dialog" showCloseButton={false} onCloseAutoFocus={event=>{event.preventDefault();if(lookupRef.current)return;const lookup=lookupReturnRef.current;lookupReturnRef.current=null;if(lookup){window.scrollTo(0,lookup.scroll);restoreLookupFocus(lookup.focus);}}} onEscapeKeyDown={event=>event.preventDefault()} onPointerDownOutside={event=>event.preventDefault()}><DialogHeader><DialogTitle>{practiceLookup?.origin==='practice'?'本题解析 · 查词':'例句 · 就地查词'}</DialogTitle><DialogDescription>关闭后返回原句，当前选择、反馈和滚动位置保持。查看和发音不会计作学习。</DialogDescription></DialogHeader>{practiceLookup&&<VocabularyLibrary online={remoteLearningEnabled} owner={owner} initialMode="dictionary" initialQuery={practiceLookup.term} lookupOnly navigationBoundary="lookup" renderPlanAction={word=><CandidateAction workflow={vocabularyWorkflow} word={word}/>} backLabel={practiceLookup.origin==='practice'?'返回题目':'返回原句'} onQuestion={()=>{}} onBack={closePracticeLookup}/>}</DialogContent></Dialog>
 {queue&&practiceBlocked&&!queue.length&&<Dialog open onOpenChange={open=>{if(!open)void practiceWorkflow.closeView();}}><DialogContent className="settings-dialog"><DialogHeader><DialogTitle>这组记录还需要核对</DialogTitle><DialogDescription>旧学习记录中的引用缺失或内容不一致。保留当前组与原操作，不显示已完成或补写学习；请先恢复相应学习记录备份，再重新核对。</DialogDescription></DialogHeader><button className="button secondary" onClick={()=>void practiceWorkflow.refresh()}>重新核对</button><button className="button secondary" onClick={()=>void practiceWorkflow.closeView()}>保留此组并返回</button></DialogContent></Dialog>}
 <PracticeRestartDialog session={practiceRestart?.scope===practiceWorkflow.scopeKey?practiceRestart.session:null} busy={practiceWorkflow.busy} error={restartError} onCancel={()=>{setPracticeRestart(null);setRestartError('');}} onConfirm={confirmPracticeRestart}/>
 {practiceSettlementId&&practiceWorkflow.sessions.find(session=>session.id===practiceSettlementId)&&<PracticeSettlement key={practiceSettlementId} session={practiceWorkflow.sessions.find(session=>session.id===practiceSettlementId)!} updateDraft={practiceWorkflow.updateSettlementDraft} settle={practiceWorkflow.settle} onClose={()=>setPracticeSettlementId(null)}/>}
 {speaking&&<SpeakingRoom feedbackScope={{ownerKey:JSON.stringify([nativeMode?"native":"web",owner||"device"]),ownerGeneration:feedbackOwnerGeneration,offlineJobSupported:!nativeMode&&typeof navigator!=="undefined"&&/Windows NT/.test(navigator.userAgent),modelVersion:localAsrProfile.modelVersion,audioMimeTypes:localAsrProfile.audioMimeTypes}} timezone={profile.timezone} nativeMode={nativeMode} key={speaking.id} prompt={speaking} recovery={recoveryClip?.prompt.id===speaking.id?recoveryClip:undefined} onRetain={clip=>retainSpeakingRecovery(recoveryScope,clip)} onRelease={id=>releaseSpeakingRecovery(recoveryScope,id)} onClose={()=>setSpeaking(null)} onSave={addRecording} onFinish={finish}/>}
 <Dialog open={checkinOpen} onOpenChange={o=>{setCheckinOpen(o);if(!o)setSelectedResource(null);}}><DialogContent className="settings-dialog"><DialogHeader><DialogTitle>留下一点今天的收获</DialogTitle><DialogDescription>如实记录实际用时，5 分钟也算一次启动。</DialogDescription></DialogHeader><form onSubmit={e=>{e.preventDefault();const m=Number(minutes);if(!Number.isInteger(m)||m<1||m>240)return;setCheckinError('');if(!addCheckin({id:createId(),date:today,minutes:m,load,note:selectedResource?`[资源:${selectedResource.id}] ${selectedResource.title}\n${note}`.slice(0,1000):note,createdAt:new Date().toISOString()})){setCheckinError('记录未保存，当前用时与手记已保留。请重试。');return;}setCheckinOpen(false);setSelectedResource(null);toast.success('今天的微光，记下了');}}>{selectedResource&&<p className="selected-resource-label">学习材料：{selectedResource.title}</p>}<label className="field">实际学习分钟<input required type="number" min="1" max="240" value={minutes} onChange={e=>setMinutes(e.target.value)}/></label><label className="field">今天的负荷</label><RadioGroup value={load} onValueChange={v=>setLoad(v as typeof load)} className="load-options">{['轻','刚好','重'].map(v=><label key={v}><RadioGroupItem value={v}/>{v}</label>)}</RadioGroup><label className="field">一个收获或卡点<textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={1000} placeholder="例如：时间表达容易听错；今天终于听清了 revised。"/></label><div className="workspace-save-error" role="alert" hidden={!checkinError}><b>学习记录未保存</b>{checkinError}</div><button className="button primary full-width" type="submit"><Check size={17}/>保存今天的记录</button></form></DialogContent></Dialog>
 {planRoute&&<LearningPlanDialog key={recoveryScope+':'+planRoute.id} initial={planRoute.initial} lrEntry={lrEntry} lrPlan={lrPlan} personal={personalPlan} today={today} workflow={vocabularyWorkflow} profile={profile} readable={ready&&!readBlocked} savingScope={nativeMode?'本机保存':owner?`学习记录 · ${syncLabel}`:'本机保存'} saveProfile={saveProfile} backRef={planBackRef} onClose={()=>setPlanRoute(null)} onRestoreFocus={event=>{const origin=planReturnFocus.current;restorePersonalDialogFocus(event,origin);requestAnimationFrame(()=>{if(origin?.nav===personalDialogScope.current.nav&&origin.owner===personalDialogScope.current.owner&&!document.querySelector('[role="dialog"][data-state="open"]'))window.scrollTo({top:planScroll.current,behavior:'auto'});});}}/>}

 <Dialog open={themeOpen} onOpenChange={setThemeOpen}><DialogContent className="theme-dialog"><DialogHeader><DialogTitle>界面主题</DialogTitle><DialogDescription>不同外观，共享同一份学习记录。</DialogDescription></DialogHeader><ThemeChooser theme={displayTheme} onChange={changeTheme} disabled={!ready||readBlocked}/><p role="status" className="small muted">当前主题：{UI_THEME_META[displayTheme].name}</p><button className="button primary" onClick={()=>setThemeOpen(false)}>完成<Check size={16}/></button></DialogContent></Dialog>
 <Dialog open={installOpen} onOpenChange={setInstallOpen}><DialogContent className="settings-dialog" onCloseAutoFocus={event=>restorePersonalDialogFocus(event,installReturnFocus.current)}>
  <DialogHeader><DialogTitle>{nativeMode?'鸿蒙应用与网页版':'把微光英语放到鸿蒙桌面'}</DialogTitle><DialogDescription>{storageDetail}</DialogDescription></DialogHeader>
  {nativeMode?<a className="button primary full-width" href={ONLINE_SITE_URL} target="_blank" rel="noopener noreferrer">打开网页版<ExternalLink size={17}/></a>:installPrompt?<button className="button primary full-width" onClick={async()=>{await installPrompt.prompt();setInstallPrompt(null);}}>安装微光英语<Download size={17}/></button>:<div className="install-instructions"><p><b>HarmonyOS / 鸿蒙</b><br/>用系统浏览器打开本页，在浏览器菜单中选择“添加至桌面”或“安装应用”。</p></div>}
 </DialogContent></Dialog>
 <Dialog open={!!recordingPlay} onOpenChange={o=>{if(!o)closeRecording();}}><DialogContent className="settings-dialog"><DialogHeader><DialogTitle>{recordingPlay?.title}</DialogTitle><DialogDescription>回听自己的表达，找一个地方改进。</DialogDescription></DialogHeader>{recordingPlay&&<RecordingPlayer key={recordingPlay.request} autoPlay src={recordingPlay.url} className="recording-player" downloadName={recordingDownloadName(recordingPlay.recording)} onRetry={()=>playRecording(recordingPlay.recording)}/>}</DialogContent></Dialog><Toaster position="top-center" theme={UI_THEME_META[displayTheme].colorScheme}/>
 </>
}

export default StudyWorkspace;
