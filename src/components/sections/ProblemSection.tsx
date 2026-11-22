import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { problemsData } from '../../data/translations';
import { AlertCircle, UserX, WifiOff, BookX, Clock } from 'lucide-react';

export const ProblemSection: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const getIcon = (iconName: string) => {
    switch (iconName) {
      case 'UserX':
        return <UserX className="w-5 h-5 text-rose-400" />;
      case 'WifiOff':
        return <WifiOff className="w-5 h-5 text-amber-400" />;
      case 'BookX':
        return <BookX className="w-5 h-5 text-cyan-400" />;
      case 'Clock':
        return <Clock className="w-5 h-5 text-indigo-400" />;
      default:
        return <AlertCircle className="w-5 h-5 text-emerald-400" />;
    }
  };

  return (
    <section id="problem" className="py-12 md:py-20 bg-[#02050E] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-8 md:mb-12 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs font-semibold">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>{isAr ? 'تحديات التعليم في الواقع الميداني' : 'Real-World Learning Challenges'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                كيف نواجه <span className="text-rose-400">تحديات التعليم المتنوعة</span>؟
              </>
            ) : (
              <>
                Addressing <span className="text-rose-400">Diverse Educational Challenges</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'تختلف تحديات التعليم بين المتعلمين والمعلمين والمؤسسات والدول، من الوصول إلى الموارد إلى تنوع المناهج واحتياجات التعلم. نطور رتقاء لتقديم أدوات مرنة تدعم المعلم والمتعلم وتراعي هذا التنوع.'
              : 'Educational challenges differ across learners, teachers, institutions, and countries, from access to resources to curricula and individual learning needs. Rtiqa is being developed to support educators and learners with flexible tools that respect this diversity.'}
          </p>
        </div>

        {/* Problems Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8">
          {problemsData.map(problem => (
            <div
              key={problem.id}
              className="p-6 sm:p-8 rounded-2xl bg-slate-900/60 border border-slate-800/80 hover:border-slate-700 transition-all space-y-4 relative group"
            >
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-slate-800/80 flex items-center justify-center shrink-0 border border-slate-700/60">
                  {getIcon(problem.icon)}
                </div>
                <div>
                  <h3 className="text-lg sm:text-xl font-bold text-white group-hover:text-emerald-400 transition-colors">
                    {isAr ? problem.titleAr : problem.titleEn}
                  </h3>
                  <span className="text-xs font-medium text-emerald-400/90 block mt-0.5">
                    {isAr ? problem.highlightAr : problem.highlightEn}
                  </span>
                </div>
              </div>

              <p className="text-slate-400 text-sm leading-relaxed pt-2">
                {isAr ? problem.descAr : problem.descEn}
              </p>
            </div>
          ))}
        </div>

        {/* Narrative Box: The Rtiqa Commitment */}
        <div className="mt-12 p-6 sm:p-8 rounded-2xl bg-gradient-to-r from-emerald-950/40 via-slate-900/60 to-cyan-950/40 border border-emerald-500/20 text-center sm:text-start flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h4 className="text-white font-bold text-base sm:text-lg">
              {isAr ? 'التعليم حق أساسي لا ينبغي أن يعطله انقطاع شبكة أو نقص تجهيزات' : 'Quality education should be resilient, not contingent on perfect infrastructure'}
            </h4>
            <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">
              {isAr
                ? 'نطور رتقاء لتكون منظومة تصمد أمام التحديات التشغيلية، وتساند جودة التعليم والابتكار التربوي في مختلف البيئات المدرسية.'
                : 'We build Rtiqa to support digital learning in real-world conditions, delivering dependable educational value without demanding costly infrastructure.'}
            </p>
          </div>

          <a
            href="#solutions"
            className="shrink-0 px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs sm:text-sm font-bold shadow-md shadow-emerald-500/20 transition-all"
          >
            {isAr ? 'استكشف حلول رتقاء' : 'Discover Our Solutions'}
          </a>
        </div>
      </div>
    </section>
  );
};
