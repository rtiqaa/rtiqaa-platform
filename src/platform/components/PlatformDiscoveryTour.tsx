import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, HelpCircle, X } from 'lucide-react';
import { usePlatformLocale } from './usePlatformLocale.ts';

type TourAudience = 'visitor' | 'learner' | 'institution';
interface PlatformDiscoveryTourProps {
  audience: TourAudience;
}
const TOUR_PREFIX = 'rtiqa-discovery-tour-v1-';
const COPY = {
  ar: {
    start: 'جولة تعريفية', welcome: 'تعرّف على رتقاء', next: 'التالي', previous: 'السابق',
    finish: 'إنهاء الجولة', skip: 'تخطي', step: 'الخطوة',
    visitor: ['ابدأ من الفهرس العام لتصفح الدروس المنشورة دون تسجيل الدخول.', 'استخدم الأقسام ودليل الخدمات لاكتشاف المتاح والمخطط.', 'الأقسام قيد التطوير تعريفية؛ لا تعني وجود خدمة تعمل.'],
    learner: ['تابع التعلم من الفهرس العام والمساحة الشخصية.', 'افتح «حسابي» لعرض التقدم والدعوات والمؤسسات.', 'استكشف دليل الخدمات، وميّز بين الواجهة الموجودة والخدمة المخططة.'],
    institution: ['استخدم القائمة الجانبية للوصول إلى وحدات المؤسسة وفق دورك.', 'يمكنك العودة إلى مساحتك الشخصية من خيار «مساحتي الشخصية».', 'تشير شارات «قيد التطوير» إلى خدمات غير متاحة بعد.'],
  },
  en: {
    start: 'Take a tour', welcome: 'Explore Rtiqa', next: 'Next', previous: 'Previous',
    finish: 'Finish tour', skip: 'Skip', step: 'Step',
    visitor: ['Browse published public lessons without creating an account.', 'Explore the service directory to see existing and planned features.', 'Under-development features are descriptions, not working services.'],
    learner: ['Continue learning in the public catalog and personal workspace.', 'Open Account for progress, invitations, and institutions.', 'Explore the directory and check each feature status.'],
    institution: ['Use the sidebar to navigate permitted institutional functions.', 'Return to your personal workspace from the Personal Space action.', 'Under-development labels do not indicate an available service.'],
  },
} as const;

export const PlatformDiscoveryTour: React.FC<PlatformDiscoveryTourProps> = ({ audience }) => {
  const { locale } = usePlatformLocale();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const key = TOUR_PREFIX + audience;
  useEffect(() => {
    try {
      if (window.localStorage.getItem(key) !== 'done') setOpen(true);
    } catch { /* Tour remains manually available when storage is blocked. */ }
  }, [key]);
  const close = () => {
    setOpen(false);
    try { window.localStorage.setItem(key, 'done'); } catch { /* Optional local preference. */ }
  };
  const copy = COPY[locale];
  const steps = copy[audience];
  return (
    <>
      <button type="button" onClick={() => { setStep(0); setOpen(true); }}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-200">
        <HelpCircle className="h-4 w-4" aria-hidden="true" />{copy.start}
      </button>
      {open && <section role="dialog" aria-label={copy.welcome} aria-modal="false"
        className="fixed inset-x-3 bottom-[calc(6rem_+_env(safe-area-inset-bottom))] z-[60] mx-auto max-h-[calc(100dvh_-_8rem_-_env(safe-area-inset-bottom))] max-w-md space-y-4 overflow-y-auto rounded-2xl border border-emerald-500/40 bg-slate-950 p-5 text-slate-100 shadow-2xl md:bottom-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-bold">{copy.welcome}</h2>
          <button type="button" aria-label={copy.skip} onClick={close} className="rounded-lg p-2 hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </div>
        <p className="text-sm leading-7 text-slate-200">{steps[step]}</p>
        <p className="text-xs text-slate-400">{copy.step} {step + 1} / {steps.length}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={close} className="min-h-11 rounded-lg px-3 text-xs text-slate-300">{copy.skip}</button>
          <div className="flex gap-2">
            {step > 0 && <button type="button" onClick={() => setStep(step - 1)} className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-700 px-3 text-xs">
              <ArrowRight className="h-4 w-4" />{copy.previous}
            </button>}
            <button type="button" onClick={() => step + 1 < steps.length ? setStep(step + 1) : close()}
              className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-emerald-500 px-3 text-xs font-bold text-slate-950">
              {step + 1 === steps.length ? copy.finish : copy.next}<ArrowLeft className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>}
    </>
  );
};
