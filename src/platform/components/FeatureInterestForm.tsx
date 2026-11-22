import React, { useState } from 'react';
import type { PlatformLocale } from './usePlatformLocale.ts';
import type { FeatureDefinition } from '../registry/FeatureRegistry.ts';

interface FeatureInterestFormProps {
  feature: FeatureDefinition;
  locale: PlatformLocale;
}

type SubmissionState = 'idle' | 'sending' | 'saved' | 'unavailable';

const INTEREST_COPY = {
  ar: {
    title: 'قائمة المهتمين بهذه الخدمة',
    explanation: 'يمكنك تسجيل اهتمامك ببريدك الشخصي أو بريد ولي أمرك. لا تتوفر رسائل إطلاق تلقائية بعد؛ هذه قائمة اهتمام فقط، وليست وعدًا بإرسال إشعار.',
    email: 'البريد الإلكتروني',
    consent: 'أوافق على حفظ هذا البريد لغرض متابعة الاهتمام بالخدمة. أنا بالغ أو ولي أمر مخوّل بإرسال هذا البريد.',
    sending: 'جارٍ الحفظ', register: 'سجل اهتمامي',
    saved: 'تم حفظ اهتمامك. لم يتم تفعيل إشعارات الإطلاق الآلية بعد.',
    unavailable: 'تعذر تسجيل الاهتمام؛ لا توجد بيانات محفوظة مؤكدة. حاول لاحقًا.',
  },
  en: {
    title: 'Feature interest list',
    explanation: 'You may register interest using your email or a guardian email. Automated launch emails are not enabled; this is an interest list, not a delivery promise.',
    email: 'Email address',
    consent: 'I consent to storing this email for feature interest follow-up. I am an adult or an authorized guardian.',
    sending: 'Saving', register: 'Register interest',
    saved: 'Interest saved. Automated launch email is not yet available.',
    unavailable: 'Registration unavailable; no saved record confirmed. Please retry later.',
  },
} as const;

const persistInterest = async (featureId: string, email: string): Promise<boolean> => {
  const response = await fetch('/api/v1/feature-interest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ featureId, email, consent: true }),
  });
  if (!response.ok) return false;
  const data: { success?: boolean } = await response.json();
  return data?.success === true;
};

export const FeatureInterestForm: React.FC<FeatureInterestFormProps> = ({ feature, locale }) => {
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<SubmissionState>('idle');
  const copy = INTEREST_COPY[locale];

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!consent || status === 'sending') return;
    setStatus('sending');
    try {
      if (!await persistInterest(feature.id, email)) {
        setStatus('unavailable');
        return;
      }
      setStatus('saved');
      setEmail('');
      setConsent(false);
    } catch {
      setStatus('unavailable');
    }
  };
  return (
    <section className="space-y-3 rounded-2xl border border-emerald-500/20 bg-slate-900/70 p-4">
      <h2 className="font-bold">{copy.title}</h2>
      <p className="text-xs leading-6 text-slate-300">{copy.explanation}</p>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm" htmlFor={`interest-${feature.id}`}>{copy.email}</label>
        <input id={`interest-${feature.id}`} type="email" required maxLength={254} value={email}
          onChange={(event) => { setEmail(event.target.value); setStatus('idle'); }}
          className="min-h-11 w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100"
          placeholder="you@example.com" autoComplete="email" />
        <label className="flex items-start gap-2 text-xs leading-6 text-slate-300">
          <input type="checkbox" checked={consent} required
            onChange={(event) => setConsent(event.target.checked)} className="mt-1.5" />
          <span>{copy.consent}</span>
        </label>
        <button type="submit" disabled={!consent || status === 'sending' || status === 'saved'}
          className="min-h-11 rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-50">
          {status === 'sending' ? copy.sending : copy.register}
        </button>
      </form>
      {status === 'saved' && <p role="status" className="text-xs text-emerald-300">
        {copy.saved}
      </p>}
      {status === 'unavailable' && <p role="alert" className="text-xs text-rose-300">
        {copy.unavailable}
      </p>}
    </section>
  );
};
