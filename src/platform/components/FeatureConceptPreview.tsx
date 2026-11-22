import React from 'react';
import { CalendarDays, CheckCircle2, Compass, Layers3, LockKeyhole } from 'lucide-react';
import type { FeatureDefinition } from '../registry/FeatureRegistry.ts';
import type { PlatformLocale } from './usePlatformLocale.ts';

interface FeatureConceptPreviewProps {
  feature: FeatureDefinition;
  locale: PlatformLocale;
}

const CONCEPT_COPY = {
  ar: {
    label: 'تصور بصري مبدئي',
    headline: 'تصميم تصوري — غير تفاعلي',
    status: 'غير متاح بعد',
    explanation: 'نموذج توضيحي للشكل المحتمل',
    footer: 'هذا النموذج لا يعرض بيانات حقيقية ولا يمثل وظيفة جاهزة.',
  },
  en: {
    label: 'Conceptual feature preview',
    headline: 'Concept mockup — not interactive',
    status: 'Not available yet',
    explanation: 'Illustrative layout only',
    footer: 'This preview shows no real data or working functionality.',
  },
} as const;

/** Concept-only illustration: no invented scores, users, availability or screenshots. */
export const FeatureConceptPreview: React.FC<FeatureConceptPreviewProps> = ({ feature, locale }) => {
  const Icon = feature.icon;
  const copy = CONCEPT_COPY[locale];
  return (
    <section aria-label={copy.label}
      className="rounded-2xl border border-dashed border-indigo-500/40 bg-slate-900/80 p-4 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-indigo-300">{copy.headline}</span>
        <span className="rounded-lg border border-slate-700 px-2 py-1 text-slate-300">{copy.status}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-4">
          <div className="flex items-center gap-2 text-emerald-300">
            <Icon className="h-6 w-6" aria-hidden="true" />
            <strong className="text-sm">{feature.label[locale]}</strong>
          </div>
          <div className="space-y-2" aria-hidden="true">
            <div className="h-3 w-4/5 rounded bg-slate-700/80" />
            <div className="h-3 w-2/3 rounded bg-slate-700/60" />
            <div className="h-3 w-3/5 rounded bg-slate-700/40" />
          </div>
          <p className="text-xs text-slate-400">{copy.explanation}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { Icon: Compass, ar: 'الاستكشاف', en: 'Explore' },
            { Icon: Layers3, ar: 'المحتوى', en: 'Content' },
            { Icon: CheckCircle2, ar: 'التقدم', en: 'Progress' },
            { Icon: CalendarDays, ar: 'المراحل', en: 'Stages' },
          ].map(({ Icon: CardIcon, ar, en }) => (
            <div key={en} className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-950/70 p-3 text-center">
              <CardIcon className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              <span className="text-xs text-slate-300">{({ ar, en })[locale]}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="flex items-center gap-2 text-xs text-slate-400">
        <LockKeyhole className="h-4 w-4 shrink-0" aria-hidden="true" />
        {copy.footer}
      </p>
    </section>
  );
};
