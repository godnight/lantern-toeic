'use client';

import {useContext, type ReactNode} from 'react';
import {ArrowRight,CalendarDays,Headphones,RotateCcw} from 'lucide-react';
import type {Theme} from '@/lib/study-model';
import {ThemeScene} from './ui-theme';
import {TodayListeningSlot} from './today-listening-slot';
import './kimi-pages.css';

export type TodayDashboardProps = {
  theme?: Theme;
  /** Already formatted in the profile's learning timezone. */
  dateLabel: string;
  /** Existing TodayVocabularyTask, with its real start/resume/error handling. */
  wordTask: ReactNode;
  wordSummary: string;
  reviewSummary: string;
  practiceSummary?: string;
  practiceLabel?: string;
  pendingPracticeCount?: number;
  onPracticeRecords?: () => void;
  onOpenPlan: () => void;
  onOpenPractice: () => void;
  onOpenReview: () => void;
  disabled?: boolean;
  listeningActive?: boolean;
  notices?: ReactNode;
  journey?: ReactNode;
};

/** Presentation only. The parent supplies projections and the existing workflow action. */
export function TodayDashboard({theme='paper',dateLabel,wordTask,wordSummary,reviewSummary,
  practiceSummary='按专项选择练习',practiceLabel='选择题型',pendingPracticeCount=0,onPracticeRecords,onOpenPlan,onOpenPractice,onOpenReview,
  disabled=false,listeningActive=true,notices,journey}:TodayDashboardProps) {
  const Listening = useContext(TodayListeningSlot);
  const tasks=[
    {key:'practice',icon:Headphones,title:'听读练习',summary:practiceSummary,label:practiceLabel,onClick:onOpenPractice},
    {key:'review',icon:RotateCcw,title:'到期复习',summary:reviewSummary,label:'查看复习',onClick:onOpenReview},
    {key:'plan',icon:CalendarDays,title:'学习计划',summary:'单词安排与备考目标',label:'查看计划',onClick:onOpenPlan},
  ];
  return <div className="v040-page v040-today" data-v040-page="today">
    <div className="v041-today-scene"><div className="v040-page-heading"><p className="v040-date">{dateLabel}</p><h1>今日</h1></div></div>
    {notices}
    <div className="v040-today-lead">
      <div className="v040-word-action">{wordTask}</div>
      {Listening && listeningActive && !disabled ? <Listening theme={theme}/> :
        <ThemeScene theme={theme} scene="todayRest" className="v041-today-calm"/>}
    </div>
    <section aria-labelledby="v040-tasks-title">
      <div className="v040-section-heading"><h2 id="v040-tasks-title">今日安排</h2></div>
      <div className="v040-task-list v045-today-tasks">{tasks.map(task=><div className="v040-task-row v045-today-task" key={task.key}>
        <span className="v040-task-icon" aria-hidden="true"><task.icon size={22}/></span>
        <div className={'v040-task-copy'+(task.key==='practice'?' practice-today-copy':'')}><strong>{task.title}</strong><small>{task.summary}</small>{task.key==='practice'&&<div className="practice-today-record-slot">{pendingPracticeCount>1&&<button type="button" className="text-button" disabled={disabled} onClick={onPracticeRecords}>全部 {pendingPracticeCount} 组</button>}</div>}</div>
        <button type="button" className="v040-row-action v045-today-action" disabled={disabled} onClick={task.onClick}>
          <span>{task.label}</span><ArrowRight size={16} aria-hidden="true"/>
        </button>
      </div>)}</div>
    </section>
    {journey}
  </div>;
}
