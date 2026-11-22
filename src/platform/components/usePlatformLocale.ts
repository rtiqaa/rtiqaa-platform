import { useCallback, useEffect, useState } from 'react';

export type PlatformLocale = 'ar' | 'en';
const STORAGE_KEY = 'rtiqa_platform_locale';
const EVENT_NAME = 'rtiqa-platform-locale-change';

export const readPlatformLocale = (): PlatformLocale => {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === 'ar' || stored === 'en') return stored;
    } catch { /* Browsers can disable storage. */ }
  }
  return typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'ar';
};

export const applyDocumentLocale = (next: PlatformLocale): void => {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = next;
  document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
};

export const usePlatformLocale = () => {
  const [locale, updateLocale] = useState<PlatformLocale>(readPlatformLocale);
  useEffect(() => {
    const sync = () => {
      const storedLocale = readPlatformLocale();
      applyDocumentLocale(storedLocale);
      updateLocale(storedLocale);
    };
    sync();
    window.addEventListener(EVENT_NAME, sync);
    return () => window.removeEventListener(EVENT_NAME, sync);
  }, []);
  const setLocale = useCallback((next: PlatformLocale) => {
    applyDocumentLocale(next);
    if (typeof window !== 'undefined') {
      try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* Storage is optional. */ }
      window.dispatchEvent(new Event(EVENT_NAME));
    }
    updateLocale(next);
  }, []);
  return { locale, setLocale };
};
