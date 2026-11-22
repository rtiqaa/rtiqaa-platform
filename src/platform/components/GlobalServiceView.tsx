import React from 'react';
import type { PlatformPage } from '../types.ts';
import {
  FEATURE_REGISTRY, FEATURE_CATEGORIES,
  type FeatureDefinition, type FeatureStatus, type ServiceCapability,
} from '../registry/FeatureRegistry.ts';
import { BookOpen, ArrowRight } from 'lucide-react';
import { usePlatformLocale } from './usePlatformLocale.ts';
import { FeatureConceptPreview } from './FeatureConceptPreview.tsx';
import { FeatureInterestForm } from './FeatureInterestForm.tsx';

type Locale = 'ar' | 'en';
interface GlobalServiceViewProps {
  page: PlatformPage;
  onNavigate: (page: PlatformPage) => void;
  lang?: Locale;
}
const statusLabels: Record<FeatureStatus, { ar: string; en: string }> = {
  LIVE: { ar: 'واجهة موجودة', en: 'Existing interface' },
  PREVIEW: { ar: 'نسخة تجريبية محدودة', en: 'Limited preview' },
  PLANNED: { ar: 'قيد التطوير — صفحة تعريفية', en: 'Planned — information only' },
  MAINTENANCE: { ar: 'غير متاح بسبب عطل أو صيانة', en: 'Unavailable — issue or maintenance' },
};

const CapabilityCard: React.FC<{ capability: ServiceCapability; locale: Locale }> = ({ capability, locale }) => (
  <article className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-2">
    <h3 className="font-bold">{capability.title[locale]}</h3>
    <p className="text-sm text-slate-300">{capability.description[locale]}</p>
    <span className="text-xs text-amber-300">{statusLabels[capability.status][locale]}</span>
  </article>
);

const ServiceCapabilities: React.FC<{ feature: FeatureDefinition; locale: Locale }> = ({ feature, locale }) => {
  if (!feature.capabilities?.length) return null;
  return (
    <section aria-label={locale === 'ar' ? 'القدرات المعروفة' : 'Known capabilities'} className="space-y-4">
      <h2 className="text-lg font-semibold">{locale === 'ar' ? 'القدرات المعروفة لهذه الخدمة' : 'Known service capabilities'}</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {feature.capabilities.map((capability) => <CapabilityCard key={capability.title.en} capability={capability} locale={locale} />)}
      </div>
    </section>
  );
};

const ServiceActions: React.FC<{ locale: Locale; onNavigate: (page: PlatformPage) => void }> = ({ locale, onNavigate }) => (
  <div className="flex flex-wrap gap-3">
    <button type="button" onClick={() => onNavigate('catalog')} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-500">
      <BookOpen className="h-4 w-4" />{locale === 'ar' ? 'تصفح الكتالوج المتاح' : 'Explore the catalog'}
    </button>
    <button type="button" onClick={() => onNavigate('service-directory')} className="inline-flex items-center gap-2 rounded-xl border border-slate-600 px-5 py-3 text-sm text-slate-100 hover:bg-slate-800">
      <ArrowRight className="h-4 w-4" />{locale === 'ar' ? 'جميع الخدمات' : 'All services'}
    </button>
  </div>
);

const ServiceInformation: React.FC<{ feature: FeatureDefinition; locale: Locale; onNavigate: (page: PlatformPage) => void }> = ({
  feature, locale, onNavigate,
}) => {
  const Icon = feature.icon;
  return (
    <main className="min-h-[70vh] text-slate-100 p-4 sm:p-8 space-y-6" dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
      <nav aria-label={locale === 'ar' ? 'مسار التنقل' : 'Breadcrumb'} className="flex flex-wrap gap-2 items-center text-sm text-slate-400">
        <button type="button" onClick={() => onNavigate('service-directory')} className="hover:text-emerald-300 underline underline-offset-4">
          {locale === 'ar' ? 'دليل الخدمات' : 'Service directory'}
        </button>
        <span aria-hidden="true">/</span>
        <span>{FEATURE_CATEGORIES[feature.category].label[locale]}</span>
      </nav>
      <header className="grid grid-cols-[auto_minmax(0,1fr)] gap-4 rounded-3xl border border-slate-800 bg-slate-900/80 p-6 sm:p-10">
        <Icon className="h-10 w-10 text-emerald-400 shrink-0" />
        <div className="space-y-3 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold">{feature.label[locale]}</h1>
          <p className="text-slate-300 leading-relaxed">{feature.summary[locale]}</p>
          <p className="inline-flex items-center rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1 text-sm text-amber-200">
            {statusLabels[feature.status][locale]}
          </p>
        </div>
        <p className="col-span-2 text-sm text-slate-400">
          {locale === 'ar'
            ? 'هذه الصفحة تعرض تعريف الخدمة فقط، ولا تؤكد تشغيلها أو نشرها، ولا تنفذ أي معاملة.'
            : 'This page describes the service only. It does not prove availability or deployment and does not submit transactions.'}
        </p>
      </header>
      <ServiceCapabilities feature={feature} locale={locale} />
      {feature.status === 'PLANNED' && (
        <>
          <FeatureConceptPreview feature={feature} locale={locale} />
          <FeatureInterestForm key={feature.id} feature={feature} locale={locale} />
        </>
      )}
      <ServiceActions locale={locale} onNavigate={onNavigate} />
    </main>
  );
};

export const GlobalServiceView: React.FC<GlobalServiceViewProps> = ({ page, onNavigate, lang }) => {
  const { locale: preferredLocale } = usePlatformLocale();
  const locale = lang ?? preferredLocale;
  const feature = FEATURE_REGISTRY.find((item) => item.id === page);
  if (!feature) return <main role="alert" className="p-8 text-center text-slate-200">{locale === 'ar' ? 'الخدمة غير موجودة' : 'Service not found'}</main>;
  return <ServiceInformation feature={feature} locale={locale} onNavigate={onNavigate} />;
};
