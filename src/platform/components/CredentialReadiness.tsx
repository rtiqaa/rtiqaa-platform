import React from 'react';
import type { CredentialStatus } from '../types';
import type { PlatformLocale } from './usePlatformLocale.ts';

export const CredentialReadiness: React.FC<{
  status?: CredentialStatus;
  locale?: PlatformLocale;
  busy?: boolean;
  onResend: () => void;
}> = ({ status, locale = 'ar', busy = false, onResend }) => (
  <div className="mt-2 space-y-2 text-xs">
    <p className={status === 'READY' ? 'text-emerald-400' : 'text-amber-400'}>
      {status === 'READY' ? (locale === 'en' ? 'Sign-in ready' : 'جاهز لتسجيل الدخول') : status === 'SETUP_REQUIRED' ? (locale === 'en' ? 'Sign-in setup required' : 'يتطلب إعداد الدخول') : (locale === 'en' ? 'Sign-in status unavailable' : 'جاهزية الدخول غير متاحة')}
    </p>
    {status === 'SETUP_REQUIRED' && (
      <button type="button" disabled={busy} onClick={onResend} className="text-emerald-400 underline disabled:opacity-50">
        {busy ? (locale === 'en' ? 'Sending...' : 'جاري الإرسال...') : (locale === 'en' ? 'Resend account setup link' : 'إعادة إرسال رابط إعداد الدخول')}
      </button>
    )}
  </div>
);
