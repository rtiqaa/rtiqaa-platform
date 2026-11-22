import React, { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const installCopy = {
  ar: {
    dir: 'rtl' as const,
    label: 'تثبيت رتقاء',
    description: 'ثبّت رتقاء للوصول السريع، أو تابع استخدامها من المتصفح.',
    dismiss: 'لاحقًا',
    closeHelp: 'إغلاق الإرشادات',
    openApp: 'فتح المنصة',
    iosHelp: 'على iPhone أو iPad افتح قائمة المشاركة في Safari ثم اختر «إضافة إلى الشاشة الرئيسية».',
    help: 'استخدم قائمة المتصفح ⋮ ثم «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية»، ثم أكّد التثبيت.',
  },
  en: {
    dir: 'ltr' as const,
    label: 'Install Rtiqa',
    description: 'Install Rtiqa for quick access, or keep using your browser.',
    dismiss: 'Not now',
    closeHelp: 'Close instructions',
    openApp: 'Open Platform',
    iosHelp: 'On iPhone or iPad, open Safari Share and choose Add to Home Screen.',
    help: 'Use your browser menu → Install app or Add to Home Screen, then confirm installation.',
  },
};

const readDismissed = (): boolean => {
  try { if (localStorage.getItem('rtiqa-install-dismissed') === '1') return true; }
  catch { /* Storage may be blocked. */ }
  try { return sessionStorage.getItem('rtiqa-install-dismissed') === '1'; }
  catch { return false; }
};

const rememberDismissed = (): void => {
  try { localStorage.setItem('rtiqa-install-dismissed', '1'); }
  catch {
    try { sessionStorage.setItem('rtiqa-install-dismissed', '1'); }
    catch { /* Manual installation remains available. */ }
  }
};

const getInstallCopy = (language: string) => {
  const isAr = /^ar(?:-|$)/i.test(language);
  return installCopy[isAr ? 'ar' : 'en'];
};

const getInstallHelp = (copy: ReturnType<typeof getInstallCopy>): string => {
  const isIOS = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/i.test(navigator.userAgent ?? '');
  return isIOS ? copy.iosHelp : copy.help;
};

export const InstallRtiqa = ({ language }: { language: string }) => {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [help, setHelp] = useState(false);
  const [ready, setReady] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const [noticeBlocked, setNoticeBlocked] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [noticeSeen, setNoticeSeen] = useState(false);
  const [manualInstallVisible, setManualInstallVisible] = useState(true);
  const [visiblePage, setVisiblePage] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const copy = getInstallCopy(language);
  const helpText = getInstallHelp(copy);

  useEffect(() => {
    const standalone = (window.matchMedia?.('(display-mode: standalone)').matches ?? false) ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIsMobile(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent ?? ''));
    setReducedMotion(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    setReady(true);
    const alreadyDismissed = readDismissed();
    setDismissed(alreadyDismissed);
    setNoticeSeen(alreadyDismissed);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setShowNotice(false);
      setPromptEvent(null);
      setHelp(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const updateBlock = () => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const editing = document.activeElement?.matches('input, textarea, select, [contenteditable="true"]');
      setNoticeBlocked(Boolean(dialog || editing));
    };
    updateBlock();
    document.addEventListener('focusin', updateBlock);
    document.addEventListener('focusout', updateBlock);
    const onVisibilityChange = () => setVisiblePage(document.visibilityState !== 'hidden');
    setVisiblePage(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibilityChange);
    const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(updateBlock) : null;
    if (document.body) observer?.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('focusin', updateBlock);
      document.removeEventListener('focusout', updateBlock);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // Do not overlay the automatic invitation while the manual control is visible.
  // Without IntersectionObserver the manual control remains the only entry point.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const target = document.querySelector('[data-rtiqa-manual-install]');
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => {
      setManualInstallVisible(entry.isIntersecting);
      if (entry.isIntersecting) setShowNotice(false);
    }, { threshold: 0 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [ready]);

  useEffect(() => {
    if (!ready || installed || dismissed || noticeSeen || manualInstallVisible || !isMobile || !visiblePage || noticeBlocked || reducedMotion) return;
    const timer = setTimeout(() => { setShowNotice(true); setNoticeSeen(true); }, 5000);
    return () => clearTimeout(timer);
  }, [ready, installed, dismissed, noticeSeen, manualInstallVisible, isMobile, visiblePage, noticeBlocked, reducedMotion]);

  if (!ready) return null;
  if (installed) return <a href="/platform" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-400 px-4 text-sm font-bold text-slate-950">{copy.openApp}</a>;

  const dismissInvitation = () => {
    setDismissed(true);
    setShowNotice(false);
    setHelp(false);
    rememberDismissed();
  };

  const install = async () => {
    setShowNotice(false);
    setNoticeSeen(true);
    if (!promptEvent) { setHelp(true); return; }
    const event = promptEvent;
    setPromptEvent(null);
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === 'dismissed') {
        setShowNotice(false);
        setDismissed(true);
        rememberDismissed();
      } else {
        // The browser may delay or omit appinstalled until the install completes.
        // Do not show a second automatic invitation after acceptance.
        setNoticeSeen(true);
        rememberDismissed();
      }
    } catch {
      setHelp(true);
    }
  };

  return (
    <>
    {showNotice && !installed && !dismissed && !manualInstallVisible && !noticeBlocked && visiblePage && !reducedMotion && isMobile && <div role="region" aria-label={copy.label} dir={copy.dir} className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-sm rounded-2xl border border-emerald-500/40 bg-slate-900 p-4 text-white shadow-2xl shadow-black/50">
      <p className="mb-3 text-sm leading-relaxed">{copy.description}</p>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => { setShowNotice(false); void install(); }} className="min-h-11 flex-1 rounded-xl bg-emerald-400 px-3 text-sm font-bold text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">{copy.label}</button>
        <button type="button" onClick={dismissInvitation} className="min-h-11 rounded-xl px-3 text-sm text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">{copy.dismiss}</button>
      </div>
    </div>}
    <aside data-rtiqa-manual-install dir={copy.dir} aria-label={copy.label} className="w-full rounded-xl border border-emerald-500/30 bg-slate-900 p-3 text-white">
      {!dismissed && <div className="mb-2 flex items-start justify-between gap-3">
        <p className="max-w-64 text-sm leading-relaxed">{copy.description}</p>
        <button type="button" onClick={dismissInvitation} className="min-h-11 shrink-0 rounded-lg px-2 text-sm text-slate-300 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400" aria-label={copy.dismiss}>{copy.dismiss}</button>
      </div>}
      <button type="button" onClick={install} className="inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></svg>
        {copy.label}
      </button>
      {help && <div className="mt-3 max-w-80 border-t border-white/10 pt-2">
        <p role="status" className="text-sm leading-relaxed text-slate-200">{helpText}</p>
        <button type="button" onClick={() => setHelp(false)} className="mt-1 min-h-11 rounded-lg px-2 text-sm text-emerald-300 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">{copy.closeHelp}</button>
      </div>}
    </aside>
    </>
  );
};
