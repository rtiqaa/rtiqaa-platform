import React, { useState } from 'react';
import { Award, BookOpen, BrainCircuit, Building2, Gamepad2, GraduationCap, Search, Trophy } from 'lucide-react';
import { FEATURE_REGISTRY, FEATURE_CATEGORIES, type FeatureCategory } from '../registry/FeatureRegistry.ts';
import { usePlatformLocale, type PlatformLocale } from './usePlatformLocale.ts';
import { NetworkConnectionStatus } from './NetworkConnectionStatus.tsx';

interface HomeProps {
  authenticated: boolean;
  onExplore: (category?: FeatureCategory, query?: string) => void;
}

const COPY = {
  ar: {
    home: 'الرئيسية في رتقاء', greeting: 'مرحبًا بك في رتقاء', switchLanguage: 'Switch to English',
    searchLabel: 'البحث في خدمات رتقاء', searchPlaceholder: 'ابحث عن خدمة أو قسم', search: 'بحث',
    journey: 'رحلتك التعليمية', resumeTitle: 'تابع تعلّمك', startTitle: 'ابدأ رحلتك مع رتقاء',
    resumeDescription: 'تصفح المحتوى المنشور أو افتح حسابك لاستئناف الدروس المحفوظة.',
    startDescription: 'ابدأ التعلم واستكشف الدروس المتاحة دون حساب. يمكنك إنشاء حساب لحفظ تقدمك.',
    catalog: 'استكشف الدروس المنشورة', progress: 'دروسي وحسابي', register: 'إنشاء حساب', login: 'تسجيل الدخول',
    services: 'استكشف الخدمات', viewAll: 'عرض الكل', available: 'خدمات موجودة', mixed: 'خدمات موجودة وأخرى قيد التطوير', planned: 'خدمات قيد التطوير',
    institutional: 'خدمات المدارس والمؤسسات تتطلب تسجيل الدخول والعضوية المناسبة.',
    language: 'English',
  },
  en: {
    home: 'Rtiqa home', greeting: 'Welcome to Rtiqa', switchLanguage: 'التبديل إلى العربية',
    searchLabel: 'Search Rtiqa services', searchPlaceholder: 'Search services or categories', search: 'Search',
    journey: 'Your learning journey', resumeTitle: 'Continue learning', startTitle: 'Start learning with Rtiqa',
    resumeDescription: 'Explore published content or open your account to resume saved lessons.',
    startDescription: 'Explore lessons without an account. Sign up when you want to save progress.',
    catalog: 'Explore published lessons', progress: 'My learning & account', register: 'Sign up', login: 'Sign in',
    services: 'Explore services', viewAll: 'View all', available: 'Existing services', mixed: 'Existing and planned services', planned: 'Services in development',
    institutional: 'Institutional services require sign-in and an appropriate membership.',
    language: 'العربية',
  },
} as const;

const shortcuts: Array<{ category: FeatureCategory; ar: string; en: string; icon: React.ComponentType<{ className?: string }> }> = [
  { category: 'LEARNING', ar: 'التعلم والدروس', en: 'Learning & Lessons', icon: BookOpen },
  { category: 'GAMES', ar: 'الألعاب والتحديات', en: 'Games & Challenges', icon: Gamepad2 },
  { category: 'AI', ar: 'الذكاء الاصطناعي', en: 'AI & Tutoring', icon: BrainCircuit },
  { category: 'COMPETITIONS', ar: 'المسابقات', en: 'Competitions', icon: Trophy },
  { category: 'CERTIFICATES', ar: 'الشهادات والمهارات', en: 'Certificates & Skills', icon: Award },
  { category: 'INSTITUTIONS', ar: 'المؤسسات التعليمية', en: 'Institutions', icon: Building2 },
];

// Preserve familiar learner shortcuts while exposing every registry category
// on the global home page, including platform administration as an
// informational category. Access to protected actions is decided by routes.
const homeShortcuts = (Object.keys(FEATURE_CATEGORIES) as FeatureCategory[])
  .sort((a, b) => FEATURE_CATEGORIES[a].order - FEATURE_CATEGORIES[b].order)
  .map((category) => shortcuts.find((item) => item.category === category) || ({
    category,
    ar: FEATURE_CATEGORIES[category].label.ar,
    en: FEATURE_CATEGORIES[category].label.en,
    icon: FEATURE_CATEGORIES[category].icon,
  }));

/** Status comes from the registry: categories may contain both implemented and planned services. */
const categoryReadiness = (category: FeatureCategory): 'available' | 'mixed' | 'planned' => {
  const services = FEATURE_REGISTRY.filter((feature) => feature.category === category);
  if (!services.some((feature) => feature.status === 'LIVE')) return 'planned';
  return services.some((feature) => feature.status !== 'LIVE') ? 'mixed' : 'available';
};

const HomeHeader: React.FC<{ locale: PlatformLocale; onSwitch: () => void }> = ({ locale, onSwitch }) => (
  <header className="flex items-center justify-between gap-3">
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-xl font-black text-slate-950" aria-hidden="true">R</span>
      <div className="min-w-0">
        <p className="text-xs font-bold tracking-wide text-emerald-400">RTIQA EDUCATION</p>
        <h1 className="truncate text-xl font-extrabold sm:text-2xl">{COPY[locale].greeting}</h1>
      </div>
    </div>
    <button type="button" onClick={onSwitch} className="min-h-11 shrink-0 rounded-xl border border-slate-700 px-3 text-sm font-semibold" aria-label={COPY[locale].switchLanguage}>{COPY[locale].language}</button>
  </header>
);

const ServiceSearch: React.FC<{ locale: PlatformLocale; onExplore: HomeProps['onExplore'] }> = ({ locale, onExplore }) => {
  const [search, setSearch] = useState('');
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onExplore(undefined, search.trim());
  };
  return <form role="search" onSubmit={submit} className="flex gap-2 rounded-2xl border border-slate-700 bg-slate-900 p-2">
    <label htmlFor="rtiqa-home-search" className="sr-only">{COPY[locale].searchLabel}</label>
    <Search className="mx-2 my-auto size-5 shrink-0 text-slate-400" aria-hidden="true" />
    <input id="rtiqa-home-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={COPY[locale].searchPlaceholder} className="min-w-0 flex-1 bg-transparent px-1 py-2 text-sm text-white placeholder:text-slate-400 outline-none" />
    <button type="submit" className="min-h-11 rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-slate-950">{COPY[locale].search}</button>
  </form>;
};

const LearningHero: React.FC<{ locale: PlatformLocale; authenticated: boolean }> = ({ locale, authenticated }) => {
  const copy = COPY[locale];
  return <div className="rounded-3xl border border-emerald-500/20 bg-gradient-to-br from-slate-900 to-emerald-950/40 p-5 sm:p-7">
    <div className="mb-3 flex items-center gap-2 text-emerald-300"><GraduationCap className="size-6" aria-hidden="true" /><span className="text-sm font-bold">{copy.journey}</span></div>
    <h2 className="text-2xl font-extrabold">{authenticated ? copy.resumeTitle : copy.startTitle}</h2>
    <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-300">{authenticated ? copy.resumeDescription : copy.startDescription}</p>
    <div className="mt-5 flex flex-wrap gap-2">
      <a href="/platform/catalog" className="inline-flex min-h-11 items-center rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950">{copy.catalog}</a>
      {authenticated ? (
        <a href="/platform/personal?section=account" className="inline-flex min-h-11 items-center rounded-xl border border-emerald-400/40 px-4 text-sm font-semibold text-emerald-200">{copy.progress}</a>
      ) : (
        <>
          <a href="/platform?mode=register" className="inline-flex min-h-11 items-center rounded-xl border border-emerald-400/40 px-4 text-sm font-semibold text-emerald-200">{copy.register}</a>
          <a href="/platform?mode=login" className="inline-flex min-h-11 items-center rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-300">{copy.login}</a>
        </>
      )}
    </div>
  </div>;
};

const HomeShortcuts: React.FC<{ locale: PlatformLocale; onExplore: HomeProps['onExplore'] }> = ({ locale, onExplore }) => (
  <>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-xl font-extrabold">{COPY[locale].services}</h2>
      <a href="/platform/service-directory" className="inline-flex min-h-11 items-center text-sm font-semibold text-emerald-300 underline underline-offset-4">{COPY[locale].viewAll}</a>
    </div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {homeShortcuts.map((shortcut) => {
        const Icon = shortcut.icon;
        return <button key={shortcut.category} type="button" data-feature-category={shortcut.category} onClick={() => onExplore(shortcut.category)} className="min-h-32 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-center transition hover:border-emerald-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">
          <Icon className="mx-auto mb-3 size-7 text-emerald-400" aria-hidden="true" />
          <span className="block text-sm font-bold">{shortcut[locale]}</span>
          <span className="mt-2 block text-xs text-slate-400">{COPY[locale][categoryReadiness(shortcut.category)]}</span>
        </button>;
      })}
    </div>
  </>
);

export const GlobalAppHome: React.FC<HomeProps> = ({ authenticated, onExplore }) => {
  const { locale, setLocale } = usePlatformLocale();
  return (
    <section lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} className="mx-auto w-full max-w-5xl space-y-6 text-slate-100" aria-label={COPY[locale].home}>
      <HomeHeader locale={locale} onSwitch={() => setLocale(locale === 'ar' ? 'en' : 'ar')} />
      <NetworkConnectionStatus />
      <ServiceSearch locale={locale} onExplore={onExplore} />
      <LearningHero locale={locale} authenticated={authenticated} />
      <HomeShortcuts locale={locale} onExplore={onExplore} />
      <a href="/platform/roadmap" className="inline-flex min-h-11 items-center rounded-xl border border-emerald-500/30 px-4 text-sm font-semibold text-emerald-300">
        {locale === 'ar' ? 'خريطة طريق الخدمات' : 'Service roadmap'}
      </a>
      {!authenticated && <p className="text-center text-xs text-slate-400">{COPY[locale].institutional}</p>}
    </section>
  );
};
