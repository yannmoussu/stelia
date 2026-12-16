import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Consultation } from '@stelia/contracts';
import { TranscriptDraft } from '../domain/TranscriptDraft';
import { consultationService } from '../services/consultationService';

export function useConsultationDraft(initial: Consultation, userId: string, locked: boolean) {
  const [draft] = useState(() => new TranscriptDraft(initial,
    (id, input, signal) => consultationService.saveTranscript(id, input, userId, signal)));
  const lifecycleRef = useRef({ version: 0 });
  useEffect(() => {
    const lifecycle = lifecycleRef.current;
    const version = ++lifecycle.version;
    return () => { queueMicrotask(() => { if (lifecycle.version === version) draft.dispose(); }); };
  }, [draft]);
  const state = useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot);
  useEffect(() => {
    if (locked || !state.dirty || state.status !== 'idle') return;
    const timer = window.setTimeout(() => { void draft.save().catch(() => undefined); }, 600);
    return () => window.clearTimeout(timer);
  }, [draft, locked, state.dirty, state.status, state.text]);
  // Bound the lag for continuous dictation, where edits may never pause for 600 ms.
  useEffect(() => {
    if (locked || !state.dirty || state.status !== 'idle') return;
    const save = () => { void draft.save().catch(() => undefined); };
    const hide = () => { if (document.hidden) save(); };
    const timer = window.setTimeout(save, 2200);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [draft, locked, state.dirty, state.status]);
  // Retry only failed network writes, always with the original expected
  // revision. Conflicts, login failures and invalid input need a user action.
  useEffect(() => {
    if (locked || !state.dirty || state.status !== 'error' || state.failureStatus !== 0) return;
    const tryAgain = () => {
      if (!document.hidden && navigator.onLine !== false) void draft.save().catch(() => undefined);
    };
    const timer = window.setTimeout(tryAgain, 8000);
    window.addEventListener('online', tryAgain);
    document.addEventListener('visibilitychange', tryAgain);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', tryAgain);
      document.removeEventListener('visibilitychange', tryAgain);
    };
  }, [draft, locked, state.dirty, state.status, state.failureStatus]);
  return { ...state, draft };
}
