import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { navItems } from '../../data/translations';
import { Globe, Menu, X, Sparkles, LogIn } from 'lucide-react';

interface NavbarProps {
  onOpenDemo: () => void;
  onNavigateToPlatform?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ onOpenDemo, onNavigateToPlatform }) => {
  const { language, toggleLanguage } = useLanguage();
  const isAr = language === 'ar';
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Close mobile drawer on Escape key
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const handleLogoClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (window.location.pathname !== '/') {
      window.location.assign('/');
      return;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (window.location.hash) {
      window.history.pushState('', document.title, window.location.pathname);
    }
  };

  return (
    <header
      role="banner"
      className={`fixed top-0 left-0 right-0 z-40 transition-all duration-300 ${
        isScrolled
          ? 'bg-[#030712]/90 backdrop-blur-md border-b border-slate-800/80 py-3 shadow-xl'
          : 'bg-transparent py-5'
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between">
          {/* Logo & Brand Identity */}
          <a
            href="/"
            onClick={handleLogoClick}
            className="flex items-center gap-3 group focus:outline-none focus:ring-2 focus:ring-emerald-500 rounded-xl p-1"
            aria-label={isAr ? 'الصفحة الرئيسية لشركة رتقاء' : 'Rtiqa Home Portal'}
          >
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-500 p-0.5 shadow-md shadow-emerald-500/20 group-hover:shadow-emerald-500/40 transition-all duration-300">
              <div className="w-full h-full bg-[#030712] rounded-[10px] flex items-center justify-center">
                <span className="font-black text-xl text-emerald-400 font-sans tracking-tight">R</span>
              </div>
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-xl tracking-tight text-white group-hover:text-emerald-400 transition-colors">
                  Rtiqa
                </span>
                <span className="text-emerald-400 font-bold text-base">رتقاء</span>
              </div>
              <span className="text-[10px] font-medium text-slate-400 tracking-wider uppercase">
                {isAr ? 'تعليم وتقنية بلا حدود' : 'Learning Without Borders'}
              </span>
            </div>
          </a>

          {/* Desktop Navigation Links */}
          <nav aria-label={isAr ? 'التنقل الرئيسي' : 'Main Navigation'} className="hidden lg:flex items-center gap-1 xl:gap-2">
            {navItems.map(item => (
              <a
                key={item.id}
                href={item.href}
                className="px-2.5 py-1.5 xl:px-3.5 xl:py-2 text-xs xl:text-sm font-medium text-slate-300 hover:text-emerald-400 transition-colors rounded-lg hover:bg-slate-800/50 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                {isAr ? item.labelAr : item.labelEn}
              </a>
            ))}
          </nav>

          {/* Right Action Items */}
          <div className="hidden lg:flex items-center gap-2.5">
            {/* Language Switcher */}
            <button
              onClick={toggleLanguage}
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-300 bg-slate-900 border border-slate-700/70 hover:border-emerald-500/50 hover:text-white rounded-xl transition-all shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
              title={isAr ? 'Switch to English' : 'التحويل إلى العربية'}
              aria-label={isAr ? 'التحويل إلى اللغة الإنجليزية' : 'Switch to Arabic'}
            >
              <Globe className="w-3.5 h-3.5 text-emerald-400" />
              <span>{isAr ? 'English' : 'العربية'}</span>
            </button>

            {/* Platform Portal Access */}
            <a
              href="/platform"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0 && onNavigateToPlatform) {
                  e.preventDefault();
                  onNavigateToPlatform();
                }
              }}
              className="flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-200 hover:text-white bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 hover:border-emerald-500/50 rounded-xl transition-all shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              title={isAr ? 'تسجيل الدخول إلى منصة رتقاء التعليمية' : 'Log In to Rtiqa Educational Platform'}
            >
              <LogIn className="w-3.5 h-3.5 text-emerald-400" />
              <span>{isAr ? 'تسجيل الدخول' : 'Log In'}</span>
            </a>

            {/* Request Demo / Join Pilot CTA */}
            <button
              onClick={onOpenDemo}
              className="flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-bold text-black bg-gradient-to-r from-emerald-400 to-emerald-500 hover:from-emerald-300 hover:to-emerald-400 rounded-xl shadow-lg shadow-emerald-500/20 hover:shadow-emerald-500/30 transition-all transform hover:-translate-y-0.5 active:translate-y-0 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isAr ? 'طلب عرض توضيحي' : 'Request a Demo'}</span>
            </button>
          </div>

          {/* Mobile Controls */}
          <div className="flex lg:hidden items-center gap-2">
            <button
              onClick={toggleLanguage}
              className="px-2.5 py-1.5 text-slate-300 bg-slate-900 border border-slate-700 rounded-lg text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
              aria-label={isAr ? 'التحويل إلى اللغة الإنجليزية' : 'Switch to Arabic'}
            >
              {isAr ? 'English' : 'العربية'}
            </button>
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 text-slate-300 hover:text-white bg-slate-900 border border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
              aria-label={mobileMenuOpen ? (isAr ? 'إغلاق القائمة' : 'Close menu') : (isAr ? 'فتح القائمة' : 'Open menu')}
              aria-expanded={mobileMenuOpen}
              aria-controls="rtiqa-mobile-navigation"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Keep the mobile menu mounted for stable keyboard navigation. */}
      <div className={mobileMenuOpen ? "" : "hidden"} aria-hidden={!mobileMenuOpen}>
        <div
          id="rtiqa-mobile-navigation"
          className="lg:hidden bg-[#0B132B]/98 border-b border-slate-800 px-4 py-3 mt-3 shadow-2xl max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain"
          role="navigation"
          aria-label={isAr ? 'قائمة الهاتف' : 'Mobile Navigation'}
        >
          <div className="grid grid-cols-2 gap-1.5">
            {navItems.map(item => (
              <a
                key={item.id}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-medium text-slate-200 bg-slate-900/35 hover:bg-slate-800 hover:text-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
              >
                {isAr ? item.labelAr : item.labelEn}
              </a>
            ))}
          </div>
          <div className="pt-3 mt-3 border-t border-slate-800 grid grid-cols-1 gap-2">
            <a
              href="/platform"
              onClick={(e) => {
                setMobileMenuOpen(false);
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0 && onNavigateToPlatform) {
                  e.preventDefault();
                  onNavigateToPlatform();
                }
              }}
              className="flex items-center justify-center gap-2 w-full py-2.5 text-sm font-semibold text-center text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl shadow-sm transition-colors"
            >
              <LogIn className="w-4 h-4 text-emerald-400" />
              <span>{isAr ? 'تسجيل الدخول' : 'Log In'}</span>
            </a>
            <button
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenDemo();
              }}
              className="w-full py-2.5 text-sm font-bold text-center text-black bg-emerald-400 hover:bg-emerald-300 rounded-xl shadow-md transition-colors"
            >
              {isAr ? 'طلب عرض توضيحي' : 'Request a Demo'}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
