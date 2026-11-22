import React, { useEffect, useRef, useState } from 'react';
import { platformApi } from '../services/api';

interface EmailVerificationPageProps {
  token: string;
  onLogin: () => void;
}

type VerificationState = 'ready' | 'missing' | 'submitting' | 'verified' | 'error';

/**
 * This is a GET-only landing page; the one-time ownership token is consumed
 * only by a deliberate button click, not by mail-provider link scanners.
 */
export const EmailVerificationPage: React.FC<EmailVerificationPageProps> = ({ token, onLogin }) => {
  const [state, setState] = useState<VerificationState>(token ? 'ready' : 'missing');
  const inFlightToken = useRef<string | null>(null);
  const currentToken = useRef(token);
  currentToken.current = token;

  useEffect(() => {
    setState(token ? 'ready' : 'missing');
  }, [token]);

  useEffect(() => {
    if (!token || typeof window === 'undefined') return;
    // Keep the one-time secret out of browser history even before confirmation.
    // A replaceState does not change the currently mounted React route.
    try {
      window.history.replaceState(window.history.state, '', '/platform/verify-email');
    } catch {
      // Restricted webviews may disallow history changes.
    }
  }, [token]);

  const confirm = async () => {
    // A stale request for a previous link must not block confirmation of
    // the newly opened link. Duplicate clicks on the same token stay blocked.
    if (!token || inFlightToken.current === token || state === 'verified') return;
    inFlightToken.current = token;
    setState('submitting');
    try {
      await platformApi.confirmEmailVerification(token);
      // Confirmation updates authVersion on the server: log in again for
      // a fresh session, even when the visitor was already signed in.
      if (currentToken.current === token) setState('verified');
    } catch {
      // Do not expose one-time tokens or provider response details.
      if (currentToken.current === token) setState('error');
    } finally {
      if (inFlightToken.current === token) inFlightToken.current = null;
    }
  };

  return (
    <main dir="rtl" className="min-h-screen bg-[#060b18] text-slate-100 flex items-center justify-center p-5">
      <section aria-labelledby="verify-email-title" className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-5">
        <div className="text-emerald-400 font-bold">رتقاء — Rtiqa</div>
        <h1 id="verify-email-title" className="text-xl font-bold">تأكيد ملكية البريد الإلكتروني</h1>
        {state === 'missing' && (
          <p role="alert" className="text-sm text-amber-300">الرابط غير مكتمل. افتح رابط التأكيد من رسالة البريد، أو اطلب رسالة جديدة من ملفك الشخصي.</p>
        )}
        {state === 'verified' && (
          <p role="status" className="text-sm text-emerald-300">تم توثيق البريد الإلكتروني بنجاح. سجّل الدخول مجددًا لتحديث صلاحيات الجلسة.</p>
        )}
        {(state === 'ready' || state === 'submitting' || state === 'error') && (
          <div className="space-y-4">
            <p className="text-sm text-slate-400">اضغط لتأكيد أنك تملك البريد المرتبط بحساب رتقاء. لن يؤكد مجرد فتح الرابط ملكية البريد.</p>
            {state === 'error' && <p role="alert" className="text-sm text-rose-400">تعذر التأكيد. قد يكون الرابط منتهي الصلاحية أو مستخدمًا؛ اطلب رابطًا جديدًا من ملفك الشخصي.</p>}
            <button type="button" disabled={state === 'submitting'} onClick={() => { void confirm(); }}
              className="min-h-11 w-full rounded-xl bg-emerald-500 text-slate-950 font-bold px-4 py-3 disabled:opacity-50">
              {state === 'submitting' ? 'جارٍ تأكيد البريد...' : 'تأكيد بريدي الإلكتروني'}
            </button>
          </div>
        )}
        <button type="button" onClick={onLogin} className="min-h-11 text-sm text-emerald-400 underline">
          العودة لتسجيل الدخول / Back to sign in
        </button>
      </section>
    </main>
  );
};
