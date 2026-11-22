import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { beneficiariesData } from '../../data/translations';
import { GraduationCap, UserCheck, School, Users, Check } from 'lucide-react';

export const BeneficiariesSection: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const getIcon = (iconName: string) => {
    switch (iconName) {
      case 'GraduationCap':
        return <GraduationCap className="w-5 h-5 text-emerald-400" />;
      case 'UserCheck':
        return <UserCheck className="w-5 h-5 text-cyan-400" />;
      case 'School':
        return <School className="w-5 h-5 text-indigo-400" />;
      case 'Users':
        return <Users className="w-5 h-5 text-amber-400" />;
      default:
        return <GraduationCap className="w-5 h-5 text-emerald-400" />;
    }
  };

  return (
    <section id="beneficiaries" className="py-12 md:py-20 bg-[#02050E] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-8 md:mb-12 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 text-xs font-semibold">
            <Users className="w-3.5 h-3.5" />
            <span>{isAr ? 'منظومة الأثر' : 'Who We Empower'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                قيمة حقيقية وملموسة <span className="text-gradient-cyan">لكل ركن في المنظومة التعليمية</span>
              </>
            ) : (
              <>
                Tangible Educational Impact for <span className="text-gradient-cyan">Every Stakeholder</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'تخدم رؤية رتقاء المتعلمين المستقلين والطلاب والمعلمين وأولياء الأمور والمؤسسات التعليمية والتدريبية، مع مراعاة اختلاف الأعمار واللغات والمناهج.'
              : 'Rtiqa is designed for independent learners, students, educators, families, and educational and training organizations across different ages, languages, and curricula.'}
          </p>
        </div>

        {/* 4 Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-8">
          {beneficiariesData.map(item => (
            <div
              key={item.id}
              className="p-5 sm:p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 hover:border-slate-700 transition-all space-y-5 shadow-lg"
            >
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-slate-800/90 border border-slate-700 flex items-center justify-center shrink-0">
                  {getIcon(item.icon)}
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white">
                    {isAr ? item.titleAr : item.titleEn}
                  </h3>
                  <p className="text-xs font-medium text-emerald-400 mt-0.5">
                    {isAr ? item.subtitleAr : item.subtitleEn}
                  </p>
                </div>
              </div>

              <ul className="space-y-3 pt-2">
                {(isAr ? item.benefitsAr : item.benefitsEn).map((benefit, bIdx) => (
                  <li key={bIdx} className="flex items-start gap-3 text-xs sm:text-sm text-slate-300">
                    <div className="w-4 h-4 rounded-full bg-emerald-500/20 flex items-center justify-center shrink-0 mt-0.5 text-emerald-400">
                      <Check className="w-3 h-3" />
                    </div>
                    <span className="leading-snug">{benefit}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
