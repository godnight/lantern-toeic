'use client';
import {useContext, useEffect, useRef, useState} from 'react';
import {LearningAccessContext} from './learning-access';
import {readStoredExamAttempts} from './exam-storage';
import {lrExamDiagnostics, type LrDiagnostics} from './lr-exam-diagnostics';

export function useLrExamDiagnostics(owner: string | null, access: () => boolean, active: boolean, timezone: string, today: string): LrDiagnostics {
  const proof = useContext(LearningAccessContext);
  const epoch = proof?.epoch, signal = proof?.sessionSignal;
  const allow = useRef(access);
  allow.current = access;
  const [view, setView] = useState<{owner: string; epoch?: number; signal?: AbortSignal; timezone: string; day: string; rows: LrDiagnostics} | null>(null);
  useEffect(() => {
    let request = 0;
    const clear = () => { ++request; setView(null); };
    const refresh = () => {
      clear();
      if (!owner || !active || signal?.aborted || !allow.current() || (typeof document !== 'undefined' && document.hidden)) return;
      const current = request;
      void readStoredExamAttempts(owner).then(records => {
        if (current === request && !signal?.aborted && allow.current()) {
          setView({owner, epoch, signal, timezone, day: today, rows: lrExamDiagnostics(records, owner, timezone)});
        }
      }).catch(() => { if (current === request) setView(null); });
    };
    refresh();
    if (active && owner) {
      signal?.addEventListener('abort', clear);
      if (typeof window !== 'undefined') window.addEventListener('focus', refresh);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', refresh);
    }
    return () => {
      ++request;
      signal?.removeEventListener('abort', clear);
      if (typeof window !== 'undefined') window.removeEventListener('focus', refresh);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner, epoch, signal, active, timezone, today]);
  if (!active || !view || view.owner !== owner || view.epoch !== epoch || view.signal !== signal ||
      signal?.aborted || !access() || view.timezone !== timezone || view.day !== today) return [];
  return view.rows;
}
