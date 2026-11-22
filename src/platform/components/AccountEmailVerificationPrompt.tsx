import React, { useEffect, useRef, useState } from 'react';

interface AccountEmailVerificationPromptProps {
  accountId?: string;
  emailVerified?: boolean;
  onRequest: () => Promise<{ alreadyVerified?: boolean }>;
}

type DeliveryStatus = 'idle' | 'sending' | 'sent' | 'already' | 'error';

/** Personal accounts can verify email without joining or administering a school. */
export const AccountEmailVerificationPrompt: React.FC<AccountEmailVerificationPromptProps> = ({ accountId, emailVerified, onRequest }) => {
  const [status, setStatus] = useState<DeliveryStatus>('idle');
  const activeAccount = useRef(accountId);
  activeAccount.current = accountId;

  useEffect(() => {
    setStatus('idle');
  }, [accountId]);

  if (!accountId || emailVerified) return null;

  const send = async () => {
    if (status === 'sending') return;
    setStatus('sending');
    try {
      const response = await onRequest();
      if (activeAccount.current === accountId) setStatus(response.alreadyVerified ? 'already' : 'sent');
    } catch {
      if (activeAccount.current === accountId) setStatus('error');
    }
  };

  return (
    <section aria-label="تأكيد البريد الإلكتروني" className="my-3 space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <p className="text-sm text-amber-200">بريدك غير موثّق. أرسل رابط التأكيد إلى عنوان البريد المسجّل، ثم افتحه واضغط «تأكيد».</p>
      <button type="button" disabled={status === 'sending'} onClick={() => { void send(); }}
        className="min-h-11 rounded-xl border border-emerald-500/50 px-4 py-2 text-sm font-semibold text-emerald-300 disabled:opacity-50">
        {status === 'sending' ? 'جارٍ إرسال التأكيد...' : 'إرسال رابط تأكيد البريد'}
      </button>
      {status === 'sent' && <p role="status" className="text-sm text-emerald-300">قبلت خدمة البريد الرسالة. تحقق من بريدك ومن مجلد الرسائل غير المرغوب فيها.</p>}
      {status === 'already' && <p role="status" className="text-sm text-emerald-300">البريد موثّق بالفعل. سجّل الدخول مجددًا لتحديث البيانات.</p>}
      {status === 'error' && <p role="alert" className="text-sm text-rose-300">تعذر إرسال رسالة التأكيد. حاول لاحقًا، أو تواصل مع الدعم إذا استمرت المشكلة.</p>}
    </section>
  );
};
