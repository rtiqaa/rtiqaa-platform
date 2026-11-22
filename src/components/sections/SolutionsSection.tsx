import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { solutionsData } from '../../data/translations';
import { HardDriveDownload, Sparkles, Building2, Check, ArrowRight, ArrowLeft } from 'lucide-react';

interface SolutionsSectionProps {
  onOpenDemo: () => void;
}

export const SolutionsSection: React.FC<SolutionsSectionProps> = ({ onOpenDemo }) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';

  const getIcon = (iconName: string) => {
    switch (iconName) {
      case 'HardDriveDownload':
        return <HardDriveDownload className="w-6 h-6 text-emerald-400" />;
      case 'Sparkles':
        return <Sparkles className="w-6 h-6 text-cyan-400" />;
      case 'Building2':
        return <Building2 className="w-6 h-6 text-indigo-400" />;
      default:
        return <Sparkles className="w-6 h-6 text-emerald-400" />;
    }
  };

  return (
    <section id="solutions" className="py-12 md:py-20 bg-[#030712] relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-8 md:mb-12 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isAr ? 'حلول ومنظومة رتقاء' : 'Rtiqa Learning Solutions'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                حلول تدعم <span className="text-gradient-emerald">رحلة التعلم والتعليم</span>
              </>
            ) : (
              <>
                Tools for <span className="text-gradient-emerald">Learning and Teaching</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'استكشف حلول رتقاء للمتعلمين والمعلمين والمؤسسات التعليمية، بما فيها أدوات الإدارة والتقييم والذكاء الاصطناعي المساند. نوضح المزايا قيد التطوير بصورة مستقلة عن الوظائف المتاحة.'
              : 'Explore Rtiqa solutions for learners, educators, and institutions, including management, assessment, and supportive AI. Capabilities in development are distinguished from those currently available.'}
          </p>
        </div>

        {/* Solutions Cards */}
        <div className="space-y-5 md:space-y-8">
          {solutionsData.map((solution, idx) => (
            <div
              key={solution.id}
              className="p-5 sm:p-8 lg:p-10 rounded-3xl bg-slate-900/60 border border-slate-800/80 hover:border-slate-700 transition-all shadow-xl relative overflow-hidden"
            >
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left Info Column */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-slate-800/90 flex items-center justify-center border border-slate-700">
                      {getIcon(solution.icon)}
                    </div>
                    <div>
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 mb-1">
                        {solution.id === 'offline-hub'
                          ? (isAr ? 'قيد التطوير' : 'In Development')
                          : (isAr ? solution.badgeAr : solution.badgeEn)}
                      </span>
                      <h3 className="text-xl sm:text-2xl font-bold text-white">
                        {isAr ? solution.titleAr : solution.titleEn}
                      </h3>
                    </div>
                  </div>

                  <p className="text-emerald-400 font-semibold text-sm">
                    {isAr ? solution.taglineAr : solution.taglineEn}
                  </p>

                  <p className="text-slate-400 text-sm leading-relaxed">
                    {isAr ? solution.descAr : solution.descEn}
                  </p>

                  <div className="pt-2">
                    <button
                      onClick={onOpenDemo}
                      className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-400 hover:text-emerald-300 transition-colors"
                    >
                      <span>{isAr ? 'طلب عرض توضيحي' : 'Request a Demo'}</span>
                      {isRtl ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Right Feature Checkpoints Column */}
                <div className="lg:col-span-5 bg-slate-950/60 p-6 rounded-2xl border border-slate-800 space-y-3">
                  <h4 className="text-white font-bold text-xs uppercase tracking-wider mb-2">
                    {solution.id === 'offline-hub'
                      ? (isAr ? 'المزايا المخطط لها:' : 'Planned Capabilities:')
                      : (isAr ? 'كيف تساعدك:' : 'How It Helps:')}
                  </h4>
                  <ul className="space-y-3">
                    {(isAr ? solution.featuresAr : solution.featuresEn).map((feature, fIdx) => (
                      <li key={fIdx} className="flex items-start gap-3 text-xs sm:text-sm text-slate-300">
                        <div className="w-5 h-5 rounded-full bg-emerald-500/15 flex items-center justify-center shrink-0 mt-0.5 border border-emerald-500/30">
                          <Check className="w-3 h-3 text-emerald-400" />
                        </div>
                        <span className="leading-snug">{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
