import React, { useState, useEffect, lazy, Suspense } from 'react';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { Navbar } from './components/layout/Navbar';
import { Footer } from './components/layout/Footer';
import { Hero } from './components/sections/Hero';
import { ProblemSection } from './components/sections/ProblemSection';
import { SolutionsSection } from './components/sections/SolutionsSection';
import { PlatformOverview } from './components/sections/PlatformOverview';
import { OfflineFirstSection } from './components/sections/OfflineFirstSection';
import { AiPedagogySection } from './components/sections/AiPedagogySection';
import { BeneficiariesSection } from './components/sections/BeneficiariesSection';
import { IndependentLearnersSection } from './components/sections/IndependentLearnersSection';
import { InstitutionsSection } from './components/sections/InstitutionsSection';
import { WhyRtiqa } from './components/sections/WhyRtiqa';
import { PartnershipsSection } from './components/sections/PartnershipsSection';
import { FaqSection } from './components/sections/FaqSection';
import { ContactSection } from './components/sections/ContactSection';
import { NotFound } from './pages/NotFound';
import { parsePlatformRoute } from './platform/router/platformRouter';

const DemoModal = lazy(() => import('./components/modals/DemoModal').then(module => ({ default: module.DemoModal })));
const LegalModal = lazy(() => import('./components/modals/LegalModal').then(module => ({ default: module.LegalModal })));

const AppPlatform = lazy(() =>
  import('./platform/AppPlatform').then(module => ({
    default: module.AppPlatform
  }))
);

const PlatformLoadingFallback: React.FC = () => {
  const isAr = typeof document !== 'undefined' && document.documentElement.lang === 'ar';
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-screen bg-[#030712] text-slate-100 flex flex-col items-center justify-center p-6 space-y-4 font-sans select-none"
    >
      <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center animate-pulse">
        <span className="text-xl font-black text-emerald-400">R</span>
      </div>
      <p className="text-xs font-semibold text-slate-400">
        {isAr ? 'جارٍ تحميل المنصة...' : 'Loading platform...'}
      </p>
    </div>
  );
};

interface MainContentProps {
  initialLegalTab: 'privacy' | 'terms' | null;
  onNavigate: (path: string) => void;
  onNavigateToPlatform: () => void;
}

const MainContent: React.FC<MainContentProps> = ({ initialLegalTab, onNavigate, onNavigateToPlatform }) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);
  const [legalModalState, setLegalModalState] = useState<{
    isOpen: boolean;
    tab: 'privacy' | 'terms';
  }>({
    isOpen: Boolean(initialLegalTab),
    tab: initialLegalTab || 'privacy'
  });

  // Keep modal state in sync with URL changes (e.g. browser Back / Forward)
  useEffect(() => {
    if (initialLegalTab) {
      setLegalModalState({ isOpen: true, tab: initialLegalTab });
    } else {
      setLegalModalState(prev => ({ ...prev, isOpen: false }));
    }
  }, [initialLegalTab]);

  const handleOpenDemo = () => setIsDemoModalOpen(true);
  const handleCloseDemo = () => setIsDemoModalOpen(false);

  const handleOpenPrivacy = () => {
    onNavigate('/privacy');
    setLegalModalState({ isOpen: true, tab: 'privacy' });
  };

  const handleOpenTerms = () => {
    onNavigate('/terms');
    setLegalModalState({ isOpen: true, tab: 'terms' });
  };

  const handleCloseLegal = () => {
    setLegalModalState(prev => ({ ...prev, isOpen: false }));
    if (window.location.pathname === '/privacy' || window.location.pathname === '/terms') {
      onNavigate('/');
    }
  };

  const handleLegalTabChange = (tab: 'privacy' | 'terms') => {
    onNavigate('/' + tab);
    setLegalModalState({ isOpen: true, tab });
  };

  return (
    <div className="min-h-screen bg-[#030712] text-slate-100 flex flex-col font-sans selection:bg-emerald-500 selection:text-black">
      {/* Keyboard Accessible Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:start-4 focus:z-50 px-4 py-2.5 rounded-xl bg-emerald-500 text-black font-bold text-sm shadow-2xl focus:outline-none focus:ring-2 focus:ring-white transition-all"
      >
        {isAr ? 'تخطي إلى المحتوى الرئيسي' : 'Skip to main content'}
      </a>

      {/* Top Navigation */}
      <Navbar onOpenDemo={handleOpenDemo} onNavigateToPlatform={onNavigateToPlatform} />

      {/* Main Corporate Sections */}
      <main id="main-content" className="flex-1">
        <Hero onOpenDemo={handleOpenDemo} />
        <div className="website-deferred-section"><ProblemSection /></div>
        <div className="website-deferred-section"><WhyRtiqa /></div>
        <div className="website-deferred-section"><SolutionsSection onOpenDemo={handleOpenDemo} /></div>
        <div className="website-deferred-section"><PlatformOverview onOpenDemo={handleOpenDemo} /></div>
        <div className="website-deferred-section"><OfflineFirstSection /></div>
        <div className="website-deferred-section"><AiPedagogySection /></div>
        <div className="website-deferred-section"><IndependentLearnersSection /></div>
        <div className="website-deferred-section"><InstitutionsSection onOpenDemo={handleOpenDemo} /></div>
        <div className="website-deferred-section"><BeneficiariesSection /></div>
        <div className="website-deferred-section"><PartnershipsSection onOpenDemo={handleOpenDemo} /></div>
        <div className="website-deferred-section"><FaqSection /></div>
        <div className="website-deferred-section"><ContactSection /></div>
      </main>

      {/* Corporate Footer */}
      <Footer
        onOpenPrivacy={handleOpenPrivacy}
        onOpenTerms={handleOpenTerms}
        onNavigateToPlatform={onNavigateToPlatform}
      />

      {/* Global Modals */}
      <Suspense fallback={null}>
        {isDemoModalOpen && <DemoModal isOpen={isDemoModalOpen} onClose={handleCloseDemo} />}
        {legalModalState.isOpen && <LegalModal
          isOpen={legalModalState.isOpen}
          initialTab={legalModalState.tab}
          onClose={handleCloseLegal}
          onTabChange={handleLegalTabChange}
        />}
      </Suspense>
    </div>
  );
};

export const App: React.FC = () => {
  const readLocation = () => typeof window === 'undefined'
    ? { pathname: '/', search: '', hash: '' }
    : { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash };
  const [currentLocation, setCurrentLocation] = useState(readLocation);
  const currentPath = currentLocation.pathname;

  useEffect(() => {
    const handlePopState = () => {
      setCurrentLocation(readLocation());
    };

    const handleCustomRoute = () => {
      setCurrentLocation(readLocation());
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);
    window.addEventListener('rtiqa-platform-route-change', handleCustomRoute);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
      window.removeEventListener('rtiqa-platform-route-change', handleCustomRoute);
    };
  }, []);

  const handleNavigate = (path: string) => {
    window.history.pushState({}, '', path);
    setCurrentLocation(readLocation());
  };

  const handleNavigateToPlatform = () => {
    handleNavigate('/platform');
  };

  const handleExitPlatform = () => {
    handleNavigate('/');
  };

  // Determine destination type
  const isPlatform = parsePlatformRoute(currentLocation).isPlatform;

  const isPrivacy = currentPath === '/privacy';
  const isTerms = currentPath === '/terms';
  const isHome = currentPath === '/' || currentPath === '' || isPrivacy || isTerms;

  if (isPlatform) {
    return (
      <Suspense fallback={<PlatformLoadingFallback />}>
        <AppPlatform onExitPlatform={handleExitPlatform} />
      </Suspense>
    );
  }

  const initialLegalTab: 'privacy' | 'terms' | null = isPrivacy
    ? 'privacy'
    : isTerms
    ? 'terms'
    : null;

  return (
    <LanguageProvider>
      {isHome ? (
        <MainContent
          initialLegalTab={initialLegalTab}
          onNavigate={handleNavigate}
          onNavigateToPlatform={handleNavigateToPlatform}
        />
      ) : (
        <NotFound
          onGoHome={() => {
            handleNavigate('/');
          }}
        />
      )}
    </LanguageProvider>
  );
};

export default App;
