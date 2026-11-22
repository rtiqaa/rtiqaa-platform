import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { howItWorksSteps } from '../../data/translations';
import { Workflow } from 'lucide-react';

export const HowItWorks: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  return (
    <section className="py-20 md:py-28 bg-[#030712] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-16 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
            <Workflow className="w-3.5 h-3.5" />
            <span>{isAr ? 'تصميم تجربة العمل' : 'Operational Workflow'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                كيف تُصمَّم تجربة رتقاء <span className="text-gradient-emerald">للعمل المدرسي</span>؟
              </>
            ) : (
              <>
                How Rtiqa Is Being Designed <span className="text-gradient-emerald">to Operate</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'صممنا تجربة استخدام واضحة وميسرة تلائم المدارس والمعلمين والطلاب، مع التركيز على سهولة الاستخدام دون تعقيد تقني.'
              : 'Engineered for intuitive adoption by schools, teachers, and students, focusing on practical usability without complex technical training.'}
          </p>
        </div>

        {/* Steps Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {howItWorksSteps.map((step, idx) => (
            <div
              key={step.number}
              className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 hover:border-emerald-500/30 transition-all space-y-4 relative group"
            >
              <div className="flex items-center justify-between">
                <span className="text-3xl font-black text-emerald-400/40 font-mono group-hover:text-emerald-400 transition-colors">
                  {step.number}
                </span>
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              </div>

              <h3 className="text-lg font-bold text-white group-hover:text-emerald-400 transition-colors">
                {isAr ? step.titleAr : step.titleEn}
              </h3>

              <p className="text-slate-400 text-xs sm:text-sm leading-relaxed">
                {isAr ? step.descAr : step.descEn}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
