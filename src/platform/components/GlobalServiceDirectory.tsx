import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import type { PlatformPage } from '../types.ts';
import { FEATURE_REGISTRY, FEATURE_CATEGORIES, type FeatureCategory, type FeatureDefinition, type FeatureStatus } from '../registry/FeatureRegistry.ts';
import { usePlatformLocale, type PlatformLocale } from './usePlatformLocale.ts';
import { FeatureConceptPreview } from './FeatureConceptPreview.tsx';
import { FeatureInterestForm } from './FeatureInterestForm.tsx';

interface DirectoryProps {
  onNavigate: (page: PlatformPage) => void;
  canOpen: (page: PlatformPage) => boolean;
  initialCategory?: string;
  initialQuery?: string;
}
type CardProps = DirectoryProps & { feature: FeatureDefinition; locale: PlatformLocale };
const DIRECTORY_COPY = {
  ar: {
    title: 'خريطة خدمات رتقاء التعليمية',
    introduction: 'ابحث أو اختر قسمًا. وجود واجهة لا يعني نشر الخدمة؛ الخدمات قيد التطوير تعريفية فقط.',
    searchLabel: 'البحث في الخدمات',
    searchPlaceholder: 'ابحث باسم الخدمة أو وصفها',
    filters: 'تصفية الأقسام',
    all: 'كل الأقسام',
    empty: 'لا توجد خدمات مطابقة. جرّب عبارة أخرى.',
    language: 'English',
  },
  en: {
    title: 'Rtiqa Education Services',
    introduction: 'Search or choose a category. Existing interfaces do not guarantee deployment; planned features are informational only.',
    searchLabel: 'Search services',
    searchPlaceholder: 'Search by name or description',
    filters: 'Filter categories',
    all: 'All',
    empty: 'No matching services. Try another query.',
    language: 'العربية',
  },
} as const;

const statusLabels: Record<FeatureStatus, { ar: string; en: string }> = {
  LIVE: { ar: 'واجهة موجودة', en: 'Existing interface' },
  PREVIEW: { ar: 'نسخة تجريبية', en: 'Limited preview' },
  PLANNED: { ar: 'قيد التطوير', en: 'In development' },
  MAINTENANCE: { ar: 'غير متاح', en: 'Unavailable' },
};

const ServiceCardAction: React.FC<{
  feature: FeatureDefinition;
  locale: PlatformLocale;
  canOpen: DirectoryProps['canOpen'];
  onNavigate: DirectoryProps['onNavigate'];
  expanded: boolean;
  onToggle: () => void;
}> = ({ feature, locale, canOpen, onNavigate, expanded, onToggle }) => {
  const existing = feature.status === 'LIVE';
  const navigable = existing && canOpen(feature.id) && !feature.requiresId && feature.id !== 'service-directory';
  if (navigable) {
    return <button type="button" onClick={() => onNavigate(feature.id)} className="min-h-11 rounded-xl border border-emerald-500/40 px-3 text-sm text-emerald-200">
      {locale === 'ar' ? 'فتح الخدمة' : 'Open service'}
    </button>;
  }
  // A contextual detail needs a real identifier. Open its permitted parent module
  // instead of sending users to a broken detail route with no selected record.
  if (existing && feature.requiresId) {
    const parent = feature.dependencies[0];
    if (parent && canOpen(parent)) {
      return <button type="button" onClick={() => onNavigate(parent)} className="min-h-11 rounded-xl border border-emerald-500/40 px-3 text-sm text-emerald-200">
        {locale === 'ar' ? 'فتح القسم المرتبط' : 'Open related module'}
      </button>;
    }
  }
  if (feature.status === 'MAINTENANCE') {
    return <span role="status" className="text-xs text-slate-400">
      {locale === 'ar' ? 'الخدمة غير متاحة حاليًا بسبب صيانة أو عطل' : 'Service temporarily unavailable due to maintenance or an issue'}
    </span>;
  }
  if (feature.status === 'PLANNED' || feature.status === 'PREVIEW') {
    return <button type="button" onClick={onToggle} aria-expanded={expanded} className="min-h-11 rounded-xl border border-slate-600 px-3 text-sm text-slate-200">
      {locale === 'ar' ? 'التعرف على الخدمة' : 'About this service'}
    </button>;
  }
  const reason = feature.id === 'service-directory' ? (locale === 'ar' ? 'هذه الصفحة' : 'This page')
    : feature.requiresId ? (locale === 'ar' ? 'افتح من المقرر أو الاختبار' : 'Open from its parent module')
      : feature.id === 'personal' || feature.id === 'onboarding'
        ? (locale === 'ar' ? 'يتطلب تسجيل الدخول' : 'Sign-in required')
        : (locale === 'ar' ? 'يتطلب صلاحية مناسبة' : 'Appropriate access required');
  return <span className="text-xs text-slate-400">{reason}</span>;
};

const ServiceCard: React.FC<CardProps> = ({ feature, locale, canOpen, onNavigate }) => {
  const [expanded, setExpanded] = useState(false);
  const Icon = feature.icon;
  return (
    <article className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
      <div className="flex items-start gap-3">
        <Icon className="mt-1 size-5 shrink-0 text-emerald-400" aria-hidden="true" />
        <div className="min-w-0">
          <h3 className="font-bold">{feature.label[locale]}</h3>
          <p className="mt-1 text-sm leading-6 text-slate-300">{feature.summary[locale]}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-amber-300">{statusLabels[feature.status][locale]}</span>
        <ServiceCardAction feature={feature} locale={locale} canOpen={canOpen} onNavigate={onNavigate}
          expanded={expanded} onToggle={() => setExpanded((value) => !value)} />
      </div>
      {expanded && <div className="space-y-2 border-t border-slate-700 pt-3 text-sm text-slate-300">
        <p>{locale === 'ar' ? 'هذه خدمة مخططة أو قيد التطوير، وليست متاحة للاستخدام بعد.' : 'This service is planned or under development, not yet available to use.'}</p>
        {feature.capabilities?.map((capability) => <p key={capability.title.en}>{capability.title[locale]} — {statusLabels[capability.status][locale]}</p>)}
        <FeatureConceptPreview feature={feature} locale={locale} />
        {feature.status === 'PLANNED' && <FeatureInterestForm feature={feature} locale={locale} />}
      </div>}
    </article>
  );
};
const matchesService = (feature: FeatureDefinition, query: string): boolean => {
  const labels = [feature.label.ar, feature.label.en, feature.summary.ar, feature.summary.en,
    FEATURE_CATEGORIES[feature.category].label.ar, FEATURE_CATEGORIES[feature.category].label.en];
  return labels.join(' ').toLocaleLowerCase().includes(query);
};

const visibleServiceGroups = (categories: FeatureCategory[], query: string, selected: FeatureCategory | 'ALL') =>
  categories.map((category) => ({
    category,
    items: FEATURE_REGISTRY.filter((feature) => feature.category === category && matchesService(feature, query)),
  })).filter((group) => group.items.length > 0 && (selected === 'ALL' || group.category === selected));

const toggledCollapsedCategory = (current: FeatureCategory[], category: FeatureCategory): FeatureCategory[] =>
  current.includes(category) ? current.filter((item) => item !== category) : [...current, category];

const CategorySection: React.FC<DirectoryProps & { category: FeatureCategory; items: FeatureDefinition[]; locale: PlatformLocale; expanded: boolean; onToggle: () => void }> = ({
  category, items, locale, expanded, onToggle, onNavigate, canOpen,
}) => {
  const Icon = FEATURE_CATEGORIES[category].icon;
  return (
    <section aria-label={FEATURE_CATEGORIES[category].label[locale]} className="rounded-2xl border border-slate-800 bg-slate-900/40">
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex min-h-16 w-full items-center justify-between gap-3 p-4 text-start">
        <span className="flex items-center gap-3"><Icon className="size-6 shrink-0 text-emerald-400" aria-hidden="true" /><span className="text-base font-bold sm:text-lg">{FEATURE_CATEGORIES[category].label[locale]}</span></span>
        <span className="flex shrink-0 items-center gap-2 text-xs text-slate-400">{items.length}{expanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</span>
      </button>
      {expanded && <div className="grid grid-cols-1 gap-3 p-3 pt-0 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((feature) => <ServiceCard key={feature.id} feature={feature} locale={locale} canOpen={canOpen} onNavigate={onNavigate} />)}
      </div>}
    </section>
  );
};

export const GlobalServiceDirectory: React.FC<DirectoryProps> = ({
  onNavigate, canOpen, initialCategory, initialQuery = '',
}) => {
  const { locale, setLocale } = usePlatformLocale();
  const ar = locale === 'ar';
  const copy = DIRECTORY_COPY[locale];
  const categories = (Object.keys(FEATURE_CATEGORIES) as FeatureCategory[])
    .sort((a, b) => FEATURE_CATEGORIES[a].order - FEATURE_CATEGORIES[b].order);
  const initial = categories.find((category) => category === initialCategory);
  const [selected, setSelected] = useState<FeatureCategory | 'ALL'>(initial ?? 'ALL');
  // Every category is discoverable by default, including planned services.
  // Collapsing one group must never hide another group's cards.
  const [collapsedCategories, setCollapsedCategories] = useState<FeatureCategory[]>([]);
  const [query, setQuery] = useState(initialQuery);
  const normalized = query.trim().toLocaleLowerCase();
  const visible = visibleServiceGroups(categories, normalized, selected);
  const selectCategory = (category: FeatureCategory | 'ALL') => {
    setSelected(category);
    setCollapsedCategories([]);
  };
  const toggleCategory = (category: FeatureCategory) => {
    setCollapsedCategories((current) => toggledCollapsedCategory(current, category));
  };
  return (
    <main lang={locale} dir={ar ? 'rtl' : 'ltr'} className="mx-auto min-h-screen w-full max-w-6xl space-y-6 bg-slate-950 p-4 text-slate-100 sm:p-8">
      <header className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="mb-1 text-xs font-bold text-emerald-400">RTIQA EDUCATION</p>
            <h1 className="text-2xl font-extrabold sm:text-3xl">{copy.title}</h1>
          </div>
          <button type="button" onClick={() => setLocale(ar ? 'en' : 'ar')} className="min-h-11 shrink-0 rounded-xl border border-slate-700 px-3 text-sm">{copy.language}</button>
        </div>
        <p className="text-sm leading-6 text-slate-300">{copy.introduction}</p>
        <div className="flex items-center gap-2 rounded-2xl border border-slate-700 bg-slate-900 p-2">
          <Search className="mx-2 size-5 shrink-0 text-slate-400" aria-hidden="true" />
          <label htmlFor="rtiqa-directory-search" className="sr-only">{copy.searchLabel}</label>
          <input id="rtiqa-directory-search" type="search" value={query} onChange={(event) => {
            setQuery(event.target.value);
            setCollapsedCategories([]);
          }} placeholder={copy.searchPlaceholder} className="min-h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400" />
        </div>
      </header>
      <div aria-label={copy.filters} className="flex gap-2 overflow-x-auto pb-2">
        <button type="button" onClick={() => selectCategory('ALL')} aria-pressed={selected === 'ALL'} className={`${selected === 'ALL' ? 'border-emerald-500 text-emerald-300' : 'border-slate-700 text-slate-300'} min-h-11 shrink-0 rounded-xl border px-4 text-sm`}>{copy.all}</button>
        {categories.map((category) => <button key={category} type="button" onClick={() => selectCategory(category)} aria-pressed={selected === category} className={`${selected === category ? 'border-emerald-500 text-emerald-300' : 'border-slate-700 text-slate-300'} min-h-11 shrink-0 rounded-xl border px-4 text-sm`}>{FEATURE_CATEGORIES[category].label[locale]}</button>)}
      </div>
      <a href="/platform/roadmap" className="inline-flex min-h-11 items-center rounded-xl border border-emerald-500/40 px-4 text-sm font-semibold text-emerald-300">
        {ar ? 'خريطة الطريق وحالة الخدمات' : 'Service roadmap & status'}
      </a>
      {visible.length === 0 && <p role="status" className="rounded-xl border border-slate-700 p-5 text-sm text-slate-300">{copy.empty}</p>}
      <div className="space-y-3">
        {visible.map(({ category, items }) => <CategorySection key={category} category={category} items={items} locale={locale}
          expanded={!collapsedCategories.includes(category)}
          onToggle={() => toggleCategory(category)} onNavigate={onNavigate} canOpen={canOpen} />)}
      </div>
    </main>
  );
};
