import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { personalLearningClient, PersonalLearningError } from '../services/personalLearning';
import type { PersonalLearningState, PersonalLearningSubmission, PersonalLearningAttempt } from '../../../server/platform/learning/personalLearningTypes';

const copy = {
  en: { title: 'Practice', loading: 'Loading practice…', submit: 'Submit answer', saving: 'Saving…', unsaved: 'Not saved. Retry the same answer.', retry: 'Retry', failed: 'Practice could not be loaded.', unavailable: 'Practice is unavailable.', complete: 'Practice completed', incomplete: 'Practice not completed', attempts: 'Saved attempts', correct: 'Correct', incorrect: 'Try again', refresh: 'Refresh practice' },
  ar: { title: 'تدريب', loading: 'جارٍ تحميل التدريب…', submit: 'إرسال الإجابة', saving: 'جارٍ الحفظ…', unsaved: 'لم يتم الحفظ. أعد محاولة الإجابة نفسها.', retry: 'إعادة المحاولة', failed: 'تعذر تحميل التدريب.', unavailable: 'التدريب غير متاح.', complete: 'اكتمل التدريب', incomplete: 'لم يكتمل التدريب', attempts: 'المحاولات المحفوظة', correct: 'إجابة صحيحة', incorrect: 'حاول مرة أخرى', refresh: 'تحديث التدريب' },
};
type Labels = typeof copy.en;
const actionStyle = 'rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 disabled:opacity-40';
const secondaryStyle = 'rounded-xl border border-slate-600 px-4 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 disabled:opacity-40';
type Phase = 'loading' | 'ready' | 'saving' | 'unsaved' | 'failed' | 'unavailable';
interface View { data: PersonalLearningState | null; answer: string; phase: Phase }
const emptyView = (): View => ({ data: null, answer: '', phase: 'loading' });
const unavailable = (error: unknown) => error instanceof PersonalLearningError && error.status === 404;
const savedView = (data: PersonalLearningState): View => ({ data, answer: data.progress?.lastAttempt.answerId ?? '', phase: 'ready' });

const Feedback = ({ attempt, labels }: { attempt: PersonalLearningAttempt; labels: Labels }) => {
  return <div role="status"><p>{attempt.correct ? labels.correct : labels.incorrect}</p><p>{attempt.feedback}</p></div>;
};
const SavedProgress = ({ data, labels }: { data: PersonalLearningState; labels: Labels }) => {
  const progress = data.progress;
  if (!progress) return null;
  return <div><p>{progress.completed ? labels.complete : labels.incomplete}</p><p>{labels.attempts}: {progress.attempts}</p><Feedback attempt={progress.lastAttempt} labels={labels} /></div>;
};
const PhaseMessage = ({ phase, labels }: { phase: Phase; labels: Labels }) => {
  if (phase === 'loading') return <p role="status">{labels.loading}</p>;
  if (phase === 'saving') return <p role="status">{labels.saving}</p>;
  if (phase === 'unsaved') return <p role="alert">{labels.unsaved}</p>;
  return null;
};
const ActionLabel = ({ phase, labels }: {phase: Phase; labels: Labels}) => {
  if (phase === 'saving') return labels.saving;
  return phase === 'unsaved' ? labels.retry : labels.submit;
};
const Question = ({ view, labels, select, submit }: {view: View; labels: Labels; select: (answer: string) => void; submit: () => void}) => {
  const activity = view.data?.activity;
  if (!activity) return null;
  return <form className="space-y-4" onSubmit={event => {event.preventDefault(); submit();}}>
    <fieldset className="space-y-3" disabled={view.phase === 'saving'}><legend className="mb-3 font-semibold">{activity.prompt}</legend>
      {activity.options.map(option => <label key={option.id} className="flex items-start gap-3 rounded-xl border border-slate-700 p-3 text-sm"><input className="mt-1 accent-emerald-500" type="radio" name="practice-answer" value={option.id} checked={view.answer === option.id} onChange={() => select(option.id)} /> {option.text}</label>)}
    </fieldset>
    <button type="submit" className={actionStyle} disabled={!view.answer || view.phase === 'saving'}><ActionLabel phase={view.phase} labels={labels} /></button>
  </form>;
};

const LoadFailure = ({phase, labels, retry}: {phase: Phase; labels: Labels; retry: () => void}) => {
  if (phase === 'unavailable') return <p role="alert">{labels.unavailable}</p>;
  if (phase !== 'failed') return null;
  return <div role="alert"><p>{labels.failed}</p><button type="button" className={secondaryStyle} onClick={retry}>{labels.retry}</button></div>;
};

const hideActivity = (view: View): boolean => view.phase === 'ready' && !view.data?.activity;
const SavedSection = ({view, labels, refresh}: {view: View; labels: Labels; refresh: () => void}) => {
  if (!view.data) return null;
  return <div>
    {view.phase === 'ready' && <SavedProgress data={view.data} labels={labels} />}
    <button type="button" className={secondaryStyle} disabled={view.phase === 'saving'} onClick={refresh}>{labels.refresh}</button>
  </div>;
};

export const PersonalLearningActivity = ({ versionId }: {versionId: string}) => {
  const { language } = useLanguage();
  const labels = copy[language];
  const [view, setView] = useState<View>(emptyView);
  const [refresh, setRefresh] = useState(0);
  const current = useRef<AbortController | null>(null);
  const pending = useRef<PersonalLearningSubmission | null>(null);
  const writing = useRef(false);
  useEffect(() => {
    const controller = new AbortController(); current.current = controller;
    pending.current = null; writing.current = false; setView(emptyView());
    personalLearningClient.get(versionId, controller.signal).then(data => {
      if (!controller.signal.aborted) setView(savedView(data));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setView({data:null,answer:'',phase:unavailable(error) ? 'unavailable' : 'failed'});
    });
    return () => { controller.abort(); };
  }, [versionId, refresh]);
  const select = (answer: string) => {
    if (writing.current) return;
    if (pending.current?.answerId !== answer) pending.current = null;
    setView(previous => ({...previous,answer,phase:'ready'}));
  };
  const submit = () => {
    if (writing.current || !view.answer) return;
    const controller = current.current;
    if (!controller) return;
    const submission = pending.current ?? {eventId:crypto.randomUUID(),answerId:view.answer};
    pending.current = submission; writing.current = true;
    setView(previous => ({...previous,phase:'saving'}));
    personalLearningClient.submit(versionId, submission, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      pending.current = null; setView(savedView(data));
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (unavailable(error)) {setView({data:null,answer:'',phase:'unavailable'}); return;}
      setView(previous => ({...previous,phase:'unsaved'}));
    }).finally(() => {if (!controller.signal.aborted) writing.current = false;});
  };
  if (hideActivity(view)) return null;
  return <section aria-label={labels.title} lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'} className="mt-6 space-y-4 rounded-2xl border border-emerald-700/50 bg-emerald-950/20 p-5">
    <h3 className="text-lg font-bold text-emerald-300">{labels.title}</h3><PhaseMessage phase={view.phase} labels={labels} />
    <LoadFailure phase={view.phase} labels={labels} retry={() => setRefresh(value => value + 1)} />
    <Question view={view} labels={labels} select={select} submit={submit} />
    <SavedSection view={view} labels={labels} refresh={() => setRefresh(value => value + 1)} />
  </section>;
};
