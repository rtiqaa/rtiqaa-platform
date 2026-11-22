import React, { useEffect, useState } from 'react';
import { platformApi } from '../services/api';

interface PasswordSetupPageProps {
  mode: 'setup' | 'reset';
  token: string;
  onLogin: () => void;
}

export const PasswordSetupPage: React.FC<PasswordSetupPageProps> = ({ mode, token, onLogin }) => {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  useEffect(() => {
    setPassword(''); setConfirmation(''); setError(''); setIsComplete(false);
  }, [token, mode]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;
    setError('');
    if (password !== confirmation) { setError('كلمتا المرور غير متطابقتين'); return; }
    setIsSubmitting(true);
    try {
      await platformApi.resetPassword(token, password);
      setPassword(''); setConfirmation(''); setIsComplete(true);
      // Remove the consumed secret from the browser's current history entry.
      if (typeof window !== 'undefined') window.history.replaceState(null, '', `/platform/${mode === 'setup' ? 'setup-account' : 'reset-password'}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'تعذر تعيين كلمة المرور. حاول مجددًا، أو اطلب رابطًا جديدًا إذا انتهت صلاحيته.');
    } finally { setIsSubmitting(false); }
  };

  return (
    <main dir="rtl" className="min-h-screen bg-[#060b18] text-slate-100 flex items-center justify-center p-5">
      <section aria-labelledby="password-setup-title" className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-5">
        <div className="text-emerald-400 font-bold">رتقاء</div>
        <h1 id="password-setup-title" className="text-xl font-bold">{mode === 'setup' ? 'إعداد كلمة المرور' : 'إعادة تعيين كلمة المرور'}</h1>
        {isComplete ? (
          <p role="status">تم تعيين كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول.</p>
        ) : !token ? (
          <p role="alert">رابط إعداد الدخول غير مكتمل. افتح الرابط الكامل من بريدك، أو اطلب رابطًا جديدًا من إدارة المدرسة أو من خيار نسيت كلمة المرور.</p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm text-slate-400">اختر كلمة مرور خاصة بك من 8 أحرف على الأقل.</p>
            <div>
              <label htmlFor="setup-password" className="block mb-2 text-sm">كلمة المرور الجديدة</label>
              <input id="setup-password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2" />
            </div>
            <div>
              <label htmlFor="setup-confirmation" className="block mb-2 text-sm">تأكيد كلمة المرور</label>
              <input id="setup-confirmation" type="password" autoComplete="new-password" required minLength={8} value={confirmation} onChange={e => setConfirmation(e.target.value)} className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2" />
            </div>
            {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
            <button type="submit" disabled={isSubmitting} className="w-full rounded-xl bg-emerald-500 text-slate-950 font-bold px-4 py-3 disabled:opacity-50">{isSubmitting ? 'جاري الحفظ...' : 'حفظ كلمة المرور'}</button>
          </form>
        )}
        <button type="button" onClick={onLogin} className="text-sm text-emerald-400 underline">العودة إلى تسجيل الدخول</button>
      </section>
    </main>
  );
};
