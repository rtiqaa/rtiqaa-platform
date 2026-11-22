import React from 'react';
import { BookOpen, House, Trophy, UserRound } from 'lucide-react';
import type { PlatformPage } from '../types.ts';
import { usePlatformLocale } from './usePlatformLocale.ts';

interface MobileTabsProps {
  authenticated: boolean;
  currentPage: PlatformPage;
  section?: string;
  category?: string;
  isEntry?: boolean;
}

const activeTab = ({ currentPage, section, category, isEntry }: MobileTabsProps): string => {
  if (currentPage === 'personal' && section === 'account') return 'account';
  if (currentPage === 'catalog' || currentPage === 'catalog-item') return 'learn';
  if (currentPage === 'service-directory' && category === 'GAMES') return 'challenges';
  return isEntry || currentPage === 'personal' ? 'home' : '';
};

export const MobileLearningTabs: React.FC<MobileTabsProps> = (props) => {
  const { locale } = usePlatformLocale();
  const { authenticated } = props;
  const selectedTab = activeTab(props);
  const items = [
    { id: 'home', href: '/platform', ar: 'الرئيسية', en: 'Home', icon: House },
    { id: 'learn', href: '/platform/catalog', ar: 'التعلم', en: 'Learn', icon: BookOpen },
    { id: 'challenges', href: '/platform/service-directory?category=GAMES', ar: 'التحديات', en: 'Challenges', icon: Trophy },
    { id: 'account', href: authenticated ? '/platform/personal?section=account' : '/platform?mode=login', ar: 'حسابي', en: 'Account', icon: UserRound },
  ];
  return (
    <nav lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} aria-label={locale === 'ar' ? 'التنقل السريع' : 'Quick navigation'}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-700 bg-slate-950/95 px-2 pt-2 text-slate-100 shadow-2xl backdrop-blur-md md:hidden"
      style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
      <div className="mx-auto grid max-w-xl grid-cols-4 gap-1">
        {items.map((item) => {
          const Icon = item.icon;
          const selected = item.id === selectedTab;
          return (
            <a key={item.id} href={item.href} aria-current={selected ? 'page' : undefined}
              className={`${selected ? 'text-emerald-300' : 'text-slate-400'} flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400`}>
              <Icon className="size-5" aria-hidden="true" />
              <span>{locale === 'ar' ? item.ar : item.en}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
};
