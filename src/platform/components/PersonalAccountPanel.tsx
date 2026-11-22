import React, { useEffect, useState } from 'react';
import { usePlatformLocale } from './usePlatformLocale.ts';

interface PersonalAccountPanelProps {
  expandFromLink: boolean;
  children?: React.ReactNode;
}

/** Keep account requests dormant until explicitly opened; preserve direct account links. */
export const PersonalAccountPanel: React.FC<PersonalAccountPanelProps> = ({ expandFromLink, children }) => {
  const [expanded, setExpanded] = useState(expandFromLink);
  const { locale } = usePlatformLocale();
  useEffect(() => {
    if (expandFromLink) setExpanded(true);
  }, [expandFromLink]);
  return (
    <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="rounded-2xl border border-slate-700 bg-slate-900/60 p-4">
      <summary className="cursor-pointer py-2 text-lg font-bold text-emerald-300">
        {locale === 'ar' ? 'حسابي ودروسي المحفوظة والمؤسسات' : 'My account, saved learning & institutions'}
      </summary>
      {expanded ? children : null}
    </details>
  );
};
