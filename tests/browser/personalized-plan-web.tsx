// Source-runtime test entry: real Web StudyApp, session controller, workspace,
// CSS and IDB. Only the server-supplied owner/session HTTP are synthetic seams.
import React from 'react';
import {createRoot} from 'react-dom/client';
import StudyApp from '@/app/study-app';
import {PublicInfoBoundary} from '@/app/learn/legal-pages';
import '@/app/style-entry';
const owner=(window as unknown as {__planQAOwner:{id:string}}).__planQAOwner;
createRoot(document.getElementById('root')!).render(<React.StrictMode><PublicInfoBoundary><StudyApp owner={owner.id} nativeMode={false} remoteLearningEnabled={false}/></PublicInfoBoundary></React.StrictMode>);
