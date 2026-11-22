import React, { useEffect, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { usePlatformLocale } from './usePlatformLocale.ts';

const NETWORK_COPY = {
  ar: {
    checking: 'جارٍ فحص الاتصال',
    connected: 'متصل بالشبكة',
    disconnected: 'غير متصل — البيانات تحتاج اتصالًا',
    title: 'حالة اتصال الجهاز، لا تعني اكتمال المزامنة',
  },
  en: {
    checking: 'Checking connection',
    connected: 'Network connected',
    disconnected: 'Offline — data access may be unavailable',
    title: 'Device connectivity only, not synchronization status',
  },
} as const;

const networkState = (online: boolean | null): 'checking' | 'connected' | 'disconnected' => {
  if (online === null) return 'checking';
  return online ? 'connected' : 'disconnected';
};

/** Reports browser network presence, not successful server sync or offline data availability. */
export const NetworkConnectionStatus: React.FC = () => {
  const { locale } = usePlatformLocale();
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  const copy = NETWORK_COPY[locale];
  const NetworkIcon = online === false ? WifiOff : Wifi;
  return (
    <span role="status" aria-live="polite" title={copy.title}
      className="inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-700 px-2 py-1.5 text-xs text-slate-300">
      <NetworkIcon className={online === false ? 'h-4 w-4 shrink-0 text-amber-400' : 'h-4 w-4 shrink-0 text-emerald-400'} aria-hidden="true" />
      <span>{copy[networkState(online)]}</span>
    </span>
  );
};
