/// <reference types="@rsbuild/core/types" />

/**
 * Development-only Web Vitals diagnostics.
 * No network requests, cookies, or browser storage.
 */
export const registerWebsitePerformanceDiagnostics = (): void => {
  if (!import.meta.env.DEV || typeof PerformanceObserver === 'undefined') return;
  const report = (metric: string, value: number, unit = 'ms') => {
    console.info('[Rtiqa performance]', metric, Math.round(value * 100) / 100, unit);
  };

  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navigation) report('TTFB', navigation.responseStart - navigation.requestStart);

  const observe = (type: string, callback: PerformanceObserverCallback) => {
    try {
      if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
      const observer = new PerformanceObserver(callback);
      observer.observe({ type, buffered: true });
      window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
    } catch {
      // An unsupported metric must not prevent collection of other metrics.
    }
  };

  let lastLcp = 0;
  observe('largest-contentful-paint', list => {
    const entries = list.getEntries();
    const last = entries[entries.length - 1];
    if (last) lastLcp = last.startTime;
  });
  let cls = 0;
  observe('layout-shift', list => {
    for (const entry of list.getEntries()) {
      const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
      if (!shift.hadRecentInput) cls += shift.value ?? 0;
    }
  });
  window.addEventListener('pagehide', () => {
    if (lastLcp) report('LCP', lastLcp);
    report('CLS', cls, 'score');
  }, { once: true });
};
