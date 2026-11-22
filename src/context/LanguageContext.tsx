import React, { createContext, useContext, useState, useEffect } from 'react';
import { Language } from '../types';

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  isRtl: boolean;
  dir: 'rtl' | 'ltr';
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    // Explicit locale links from the crawlable language pages take precedence.
    // Keep the choice for subsequent visits to the interactive website.
    if (typeof window !== 'undefined') {
      const requested = new URLSearchParams(window.location.search).get('lang');
      if (requested === 'ar' || requested === 'en') return requested;
    }
    try {
      const saved = localStorage.getItem('rtiqa_lang');
      if (saved === 'ar' || saved === 'en') return saved;
    } catch {
      // Local storage unavailable
    }
    // Global default: honor the visitor's preferred language where supported.
    // Keep Arabic for Arabic locales; use English for other locales until
    // additional translations are available.
    if (typeof navigator !== 'undefined') {
      const preferred = navigator.languages?.[0] || navigator.language;
      if (preferred) return /^ar(?:-|$)/i.test(preferred) ? 'ar' : 'en';
    }
    return 'en';
  });

  const isRtl = language === 'ar';
  const dir = isRtl ? 'rtl' : 'ltr';

  useEffect(() => {
    try {
      localStorage.setItem('rtiqa_lang', language);
    } catch {
      // ignore
    }
    document.documentElement.lang = language;
    document.documentElement.dir = dir;
    const title = language === 'ar'
      ? 'رتقاء | منصة تعليمية عالمية للأفراد والمؤسسات'
      : 'Rtiqa | Global Learning for Individuals & Institutions';
    const description = language === 'ar'
      ? 'رتقاء منصة تعليمية عالمية للتعلم المستقل والمعلمين والمدارس والجامعات والمؤسسات.'
      : 'Rtiqa is a global education platform for independent learners, educators, schools, universities and institutions.';
    document.title = title;
    document.querySelector('meta[name="title"]')?.setAttribute('content', title);
    document.querySelector('meta[name="description"]')?.setAttribute('content', description);
  }, [language, dir]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
  };

  const toggleLanguage = () => {
    setLanguageState(prev => (prev === 'ar' ? 'en' : 'ar'));
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, toggleLanguage, isRtl, dir }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = (): LanguageContextType => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
