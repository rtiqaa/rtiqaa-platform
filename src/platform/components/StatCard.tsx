import React from 'react';
import { LucideIcon } from 'lucide-react';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  trend?: string;
  color?: 'emerald' | 'blue' | 'purple' | 'amber' | 'rose' | 'cyan';
  id?: string;
  compact?: boolean;
}

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  trend,
  color = 'emerald',
  id,
  compact = false,
}) => {
  const colorMap = {
    cyan: { bg: 'bg-cyan-500/10', text: 'text-cyan-400', border: 'border-cyan-500/20', glow: 'group-hover:border-cyan-500/40' },
    emerald: { bg: 'bg-emerald-500/10', text: 'text-emerald-400', border: 'border-emerald-500/20', glow: 'group-hover:border-emerald-500/40' },
    blue: { bg: 'bg-blue-500/10', text: 'text-blue-400', border: 'border-blue-500/20', glow: 'group-hover:border-blue-500/40' },
    purple: { bg: 'bg-purple-500/10', text: 'text-purple-400', border: 'border-purple-500/20', glow: 'group-hover:border-purple-500/40' },
    amber: { bg: 'bg-amber-500/10', text: 'text-amber-400', border: 'border-amber-500/20', glow: 'group-hover:border-amber-500/40' },
    rose: { bg: 'bg-rose-500/10', text: 'text-rose-400', border: 'border-rose-500/20', glow: 'group-hover:border-rose-500/40' },
  };
  const c = colorMap[color];
  const size = compact
    ? {
      card: 'p-3.5 sm:p-4',
      title: 'text-[11px] sm:text-xs',
      iconWrapper: 'p-1.5 rounded-lg',
      icon: 'w-4 h-4',
      valueWrapper: 'mt-2',
      value: 'text-xl sm:text-2xl',
      subtitle: 'mt-1 text-[10px] sm:text-[11px]',
    }
    : {
      card: 'p-5',
      title: 'text-xs',
      iconWrapper: 'p-2 rounded-xl',
      icon: 'w-5 h-5',
      valueWrapper: 'mt-3',
      value: 'text-2xl sm:text-3xl',
      subtitle: 'mt-1 text-xs',
    };

  return (
    <div
      id={id}
      className={`group relative rounded-2xl bg-slate-900/70 border backdrop-blur-xl transition-all duration-300 hover:shadow-xl hover:-translate-y-0.5 ${size.card} ${c.border} ${c.glow}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`${size.title} font-semibold leading-5 text-slate-400`}>{title}</span>
        <div className={`${size.iconWrapper} shrink-0 ${c.bg} ${c.text}`}>
          <Icon className={size.icon} aria-hidden="true" />
        </div>
      </div>
      <div className={`${size.valueWrapper} flex flex-wrap items-baseline gap-2`}>
        <span className={`${size.value} font-extrabold text-slate-100 tracking-tight`}>{value}</span>
        {trend && <span className="text-xs font-medium text-emerald-400">{trend}</span>}
      </div>
      {subtitle && <p className={`${size.subtitle} leading-5 text-slate-400`}>{subtitle}</p>}
    </div>
  );
};
