import React from 'react';
import { Activity, Clock3, Compass } from 'lucide-react';
import { FEATURE_CATEGORIES, FEATURE_REGISTRY, type FeatureDefinition } from '../registry/FeatureRegistry.ts';
import { usePlatformLocale, type PlatformLocale } from './usePlatformLocale.ts';

const ROADMAP_COPY = {
  ar: {
    title: 'خريطة طريق خدمات رتقاء',
    introduction: 'هذا عرض شفاف لحالة الواجهات والخدمات وفق سجل المنتج. لا يعني وجود واجهة جاهزية الخدمة، ولم تُعتمد مواعيد إطلاق شهرية.',
    schedule: 'الجدول الشهري: لم تُحدد أشهر إطلاق معتمدة بعد. ستظهر المواعيد هنا بعد اعتمادها رسميًا.',
    back: 'العودة إلى دليل الخدمات',
  },
  en: {
    title: 'Rtiqa Service Roadmap',
    introduction: 'A transparent view of the product registry. An interface does not prove service readiness; monthly launch dates have not been approved.',
    schedule: 'Monthly schedule: no launch months have been confirmed. Dates will appear after formal approval.',
    back: 'Back to service directory',
  },
} as const;

const roadmapGroups = () => {
  const existing = FEATURE_REGISTRY.filter((item) => item.status === 'LIVE' && !item.requiresId);
  const inPreview = FEATURE_REGISTRY.filter((item) => item.status === 'PREVIEW');
  const planned = FEATURE_REGISTRY.filter((item) => item.status === 'PLANNED');
  return [
    { id: 'existing', ar: 'واجهات موجودة', en: 'Existing interfaces', items: existing, icon: Activity },
    { id: 'preview', ar: 'معاينات محدودة', en: 'Limited previews', items: inPreview, icon: Compass },
    { id: 'planned', ar: 'قيد التخطيط والتطوير', en: 'Planned or in development', items: planned, icon: Clock3 },
  ].filter((group) => group.items.length > 0);
};

const RoadmapFeature: React.FC<{ feature: FeatureDefinition; locale: PlatformLocale }> = ({ feature, locale }) => {
  const Icon = feature.icon;
  return (
    <article className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
      <Icon className="h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
      <div className="min-w-0">
        <strong className="block text-sm">{feature.label[locale]}</strong>
        <span className="block text-xs text-slate-400">{FEATURE_CATEGORIES[feature.category].label[locale]}</span>
      </div>
    </article>
  );
};

export const PlatformRoadmapView: React.FC = () => {
  const { locale } = usePlatformLocale();
  const groups = roadmapGroups();
  const copy = ROADMAP_COPY[locale];
  return (
    <main dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}
      className="mx-auto max-w-6xl space-y-6 bg-slate-950 p-4 text-slate-100 sm:p-8">
      <header className="space-y-3">
        <p className="text-xs font-bold tracking-wide text-emerald-400">RTIQA ROADMAP</p>
        <h1 className="text-2xl font-extrabold sm:text-3xl">{copy.title}</h1>
        <p className="max-w-3xl text-sm leading-7 text-slate-300">
          {copy.introduction}
        </p>
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 text-sm text-amber-100">
          {copy.schedule}
        </div>
      </header>
      <div className="space-y-7">
        {groups.map((group) => {
          const Icon = group.icon;
          return (
            <section key={group.id} aria-label={group[locale]} className="space-y-3">
              <h2 className="flex items-center gap-3 text-lg font-bold">
                <Icon className="h-5 w-5 text-emerald-400" aria-hidden="true" />
                {group[locale]}
                <span className="rounded-full bg-slate-800 px-2 py-1 text-xs text-slate-300">{group.items.length}</span>
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((feature) => <RoadmapFeature key={feature.id} feature={feature} locale={locale} />)}
              </div>
            </section>
          );
        })}
      </div>
      <a href="/platform/service-directory" className="inline-flex min-h-11 items-center rounded-xl border border-emerald-500/40 px-4 text-sm text-emerald-300">
        {copy.back}
      </a>
    </main>
  );
};
