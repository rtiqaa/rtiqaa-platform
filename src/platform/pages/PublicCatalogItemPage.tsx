import React, { useEffect, useState } from 'react';
import { platformApi } from '../services/api.ts';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import type { CatalogItemDetail, PublicLearningActivity } from '../types.ts';
import { BookOpen, Clock, ArrowRight, ShieldCheck, Globe, CheckCircle2 } from 'lucide-react';
import { usePlatformRouter } from '../router/usePlatformRouter.ts';
import { setIntendedDestination } from '../router/platformRouter.ts';

const InteractivePracticeSection: React.FC<{
  versionId: string;
  activity: PublicLearningActivity;
  isAuthenticated: boolean;
  onCompleted: () => void;
}> = ({ versionId, activity, isAuthenticated, onCompleted }) => {
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ correct: boolean; feedback: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOption || submitting || !isAuthenticated) return;
    setSubmitting(true);
    setError(null);
    try {
      const eventId = `evt_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const res = await platformApi.submitLearningPractice(versionId, {
        eventId,
        answerId: selectedOption,
      });
      setResult(res.data);
      if (res.data.correct) {
        onCompleted();
      }
    } catch {
      setError('تعذر إرسال الإجابة. تحقق من اتصالك وحاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-6 space-y-4" aria-label="تدريب ذاتي">
      <div className="flex items-center gap-2 text-emerald-400 font-bold text-lg">
        <CheckCircle2 className="w-5 h-5" />
        <h3>تدريب ذاتي واختبار فهم</h3>
      </div>
      <p className="text-sm text-slate-300">أجب عن السؤال التالي لتأكيد استيعابك لمحتوى الدرس وإتمام تقدمك التعليمي.</p>

      <form onSubmit={handleSubmit} className="space-y-4">
        <fieldset disabled={submitting} className="space-y-3">
          <legend className="text-base font-semibold text-slate-100 mb-2">{activity.prompt}</legend>
          {activity.options.map(option => (
            <label
              key={option.id}
              className={`flex items-start gap-3 p-3 rounded-xl border text-sm cursor-pointer transition-colors ${
                selectedOption === option.id
                  ? 'border-emerald-500 bg-emerald-900/30 text-white'
                  : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
              }`}
            >
              <input
                type="radio"
                name={`practice-${versionId}`}
                value={option.id}
                checked={selectedOption === option.id}
                onChange={() => { setSelectedOption(option.id); setResult(null); }}
                className="mt-1 accent-emerald-500"
                disabled={!isAuthenticated || submitting}
              />
              <span>{option.text}</span>
            </label>
          ))}
        </fieldset>

        {!isAuthenticated ? (
          <div className="rounded-xl border border-slate-700/60 bg-slate-900/80 p-4 space-y-2 text-sm text-slate-300">
            <p>سجّل الدخول للإجابة عن هذا التدريب وحفظ تقدمك تلقائيًا عند الإجابة الصحيحة.</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <a
                href="/platform?mode=login"
                onClick={() => setIntendedDestination(`/platform/catalog-item/${encodeURIComponent(versionId)}`)}
                className="inline-flex min-h-10 items-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                تسجيل الدخول
              </a>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <button
              type="submit"
              disabled={!selectedOption || submitting}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-6 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'جارٍ التحقق...' : 'إرسال الإجابة'}
            </button>

            {error && (
              <p role="alert" className="text-sm text-rose-300">{error}</p>
            )}

            {result && (
              <div
                role="status"
                className={`p-4 rounded-xl border space-y-1 ${
                  result.correct
                    ? 'border-emerald-500/50 bg-emerald-900/30 text-emerald-200'
                    : 'border-rose-500/50 bg-rose-900/30 text-rose-200'
                }`}
              >
                <p className="font-bold">
                  {result.correct ? 'إجابة صحيحة! أحسنت.' : 'إجابة غير صحيحة، حاول مجددًا.'}
                </p>
                {result.feedback && <p className="text-sm leading-relaxed">{result.feedback}</p>}
              </div>
            )}
          </div>
        )}
      </form>
    </section>
  );
};

const CatalogItemHeader: React.FC<{ item: CatalogItemDetail }> = ({ item }) => {
  const publishedDate = new Date(item.publishedAt).toLocaleDateString('ar');
  const kindLabel = item.kind === 'COURSE' ? 'دورة' : item.kind === 'LESSON' ? 'درس' : item.kind;

  return (
    <header className="p-8 border-b border-slate-800 space-y-4 bg-slate-900/50">
      <div className="flex flex-wrap items-center gap-3">
        <span className="px-3 py-1 bg-indigo-500/20 text-indigo-300 rounded-lg text-sm font-medium">
          {kindLabel}
        </span>
        <span className="flex items-center gap-1.5 text-slate-400 text-sm">
          <Clock className="w-4 h-4" />
          تم النشر: {publishedDate}
        </span>
        <span className="flex items-center gap-1.5 text-slate-400 text-sm">
          <ShieldCheck className="w-4 h-4" />
          ترخيص: {item.licenseType}
        </span>
      </div>

      <h1 className="text-3xl md:text-4xl font-bold leading-tight">{item.title}</h1>

      {item.summary ? (
        <p className="text-lg text-slate-300 leading-relaxed max-w-3xl">{item.summary}</p>
      ) : null}

      {item.attribution ? (
        <div className="inline-flex items-center gap-2 text-sm text-slate-400 bg-slate-800/50 px-4 py-2 rounded-lg mt-4">
          المصدر المعتمد: <span className="text-slate-200">{item.attribution}</span>
        </div>
      ) : null}

      {item.allowedMarkets.length > 0 ? (
        <div className="flex items-center gap-2 text-sm text-slate-500 mt-2">
          <Globe className="w-4 h-4" />
          متاح في: {item.allowedMarkets.join('، ')}
        </div>
      ) : null}
    </header>
  );
};

export const PublicCatalogItemPage: React.FC<{ id: string }> = ({ id }) => {
  const { navigate } = usePlatformRouter();
  const { isAuthenticated, user } = usePlatformAuth();
  const [progress, setProgress] = useState<'IN_PROGRESS' | 'COMPLETED' | null>(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressSaving, setProgressSaving] = useState(false);
  const [progressRefresh, setProgressRefresh] = useState(0);
  const progressSaveInFlight = React.useRef(false);
  const progressIdentityRef = React.useRef(`${user?.id ?? ''}:${id}`);
  const nextProgressIdentity = `${user?.id ?? ''}:${id}`;
  if (progressIdentityRef.current !== nextProgressIdentity) {
    progressIdentityRef.current = nextProgressIdentity;
    progressSaveInFlight.current = false;
  }
  const progressRequestSequence = React.useRef(0);
  const [progressError, setProgressError] = useState<string | null>(null);
  const [item, setItem] = useState<CatalogItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    // A prior account's pending save must not disable the new account's controls.
    setProgressSaving(false);
  }, [nextProgressIdentity]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setItem(null);
    setError(null);
    platformApi.getPublicCatalogItemById(id)
      .then((res) => { if (active) setItem(res.data); })
      .catch((failure: unknown) => {
        if (!active) return;
        const unavailable = failure instanceof Error && failure.message === 'CATALOG_ITEM_NOT_FOUND';
        setError(unavailable
          ? 'هذا المحتوى غير موجود أو لم يعد متاحًا للنشر العام.'
          : 'تعذر الاتصال بخدمة المحتوى حاليًا. أعد المحاولة بعد قليل.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, retryCount]);

  useEffect(() => {
    let active = true;
    const requestId = ++progressRequestSequence.current;
    setProgress(null);
    setProgressError(null);
    if (!isAuthenticated || !user?.id || !id) {
      setProgressLoading(false);
      return () => { active = false; progressRequestSequence.current++; };
    }
    setProgressLoading(true);
    platformApi.getMyLearningProgressItem(id)
      .then(response => { if (active && requestId === progressRequestSequence.current) setProgress(response.data?.status ?? null); })
      .catch(() => { if (active && requestId === progressRequestSequence.current) setProgressError('تعذر تحميل تقدمك التعليمي.'); })
      .finally(() => { if (active && requestId === progressRequestSequence.current) setProgressLoading(false); });
    return () => { active = false; progressRequestSequence.current++; };
  }, [id, isAuthenticated, user?.id, progressRefresh]);

  const saveProgress = async (status: 'IN_PROGRESS' | 'COMPLETED') => {
    if (progressSaveInFlight.current) return;
    progressSaveInFlight.current = true;
    const requestId = ++progressRequestSequence.current;
    const progressIdentity = progressIdentityRef.current;
    setProgressLoading(false);
    setProgressSaving(true);
    setProgressError(null);
    try {
      const response = await platformApi.updateMyLearningProgress(id, status);
      if (requestId === progressRequestSequence.current && progressIdentity === progressIdentityRef.current) setProgress(response.data.status);
    } catch {
      if (requestId === progressRequestSequence.current && progressIdentity === progressIdentityRef.current) setProgressError('لم يتم حفظ التقدم. تحقق من الاتصال وأعد المحاولة.');
    } finally {
      if (progressIdentity === progressIdentityRef.current) {
        progressSaveInFlight.current = false;
        setProgressSaving(false);
      }
    }
  };

  if (loading) {
    return (
      <main dir="rtl" className="min-h-screen bg-slate-950 flex justify-center items-center">
        <div className="animate-spin w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full" />
      </main>
    );
  }

  if (error || !item) {
    return (
      <main dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 p-6 flex flex-col items-center justify-center">
        <div className="text-center space-y-4 max-w-md">
          <BookOpen className="w-16 h-16 text-rose-500/50 mx-auto" />
          <h1 className="text-2xl font-bold">المحتوى غير متاح</h1>
          <p role="alert" className="text-slate-400">{error || 'لم نتمكن من تحميل المحتوى المطلوب.'}</p>
          <button
            type="button"
            onClick={() => setRetryCount(count => count + 1)}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-indigo-400/50 px-6 py-2 text-indigo-200 hover:bg-indigo-500/10"
          >
            إعادة المحاولة
          </button>
          <button
            onClick={() => navigate('catalog')}
            className="mt-6 inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-2 rounded-xl transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            تصفح الفهرس العام
          </button>
        </div>
      </main>
    );
  }

  return (
    <main dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <button
          onClick={() => navigate('catalog')}
          className="text-slate-400 hover:text-white flex items-center gap-2 text-sm mb-6"
        >
          <ArrowRight className="w-4 h-4" />
          العودة إلى الفهرس
        </button>

        <section className="rounded-2xl border border-indigo-500/30 bg-slate-900 p-5 space-y-3" aria-label="تقدمي في التعلم">
          <h2 className="text-lg font-bold">تقدمي في هذا الدرس</h2>
          {!isAuthenticated ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">يمكنك قراءة الدرس دون حساب. لتسجيل تقدمك وحفظه، أنشئ حسابًا أو سجّل الدخول.</p>
              <div className="flex flex-wrap gap-3">
                <a href="/platform?mode=register" onClick={() => setIntendedDestination(`/platform/catalog-item/${encodeURIComponent(id)}`)} className="inline-flex min-h-11 items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500">إنشاء حساب</a>
                <a href="/platform?mode=login" onClick={() => setIntendedDestination(`/platform/catalog-item/${encodeURIComponent(id)}`)} className="inline-flex min-h-11 items-center rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-100 hover:bg-slate-800">تسجيل الدخول</a>
              </div>
            </div>
          ) : (
            <>
              <p className="text-sm text-slate-300" role="status">
                {progressLoading ? 'جاري تحميل تقدمك...' : progress === 'COMPLETED' ? 'أكملت هذا الدرس' : progress === 'IN_PROGRESS' ? 'الدرس قيد التعلم' : 'لم تبدأ تسجيل التقدم بعد'}
              </p>
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={progressLoading || progressSaving || progress === 'IN_PROGRESS' || progress === 'COMPLETED'} onClick={() => { saveProgress('IN_PROGRESS'); }} className="min-h-11 rounded-lg border border-indigo-400/50 px-4 py-2 text-indigo-100 disabled:opacity-50">قيد التعلم</button>
                <button type="button" disabled={progressLoading || progressSaving || progress === 'COMPLETED'} onClick={() => { saveProgress('COMPLETED'); }} className="min-h-11 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">أكملت الدرس</button>
              </div>
              {progressError && (
                <div className="space-y-2">
                  <p role="alert" className="text-sm text-rose-300">{progressError}</p>
                  <button type="button" onClick={() => setProgressRefresh(value => value + 1)} disabled={progressSaving} className="min-h-11 rounded-lg border border-rose-400/40 px-4 py-2 text-sm text-rose-200">تحديث حالة التقدم</button>
                </div>
              )}
            </>
          )}
        </section>

        <article className="bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden">
          <CatalogItemHeader item={item} />
          <div className="p-8 text-slate-200 whitespace-pre-wrap leading-relaxed font-sans text-base">
            {item.body}
          </div>
        </article>

        {item.activity && (
          <InteractivePracticeSection
            versionId={id}
            activity={item.activity}
            isAuthenticated={isAuthenticated}
            onCompleted={() => setProgress('COMPLETED')}
          />
        )}
      </div>
    </main>
  );
};
