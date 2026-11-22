import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Handshake, HeartHandshake, School, BookOpenCheck } from 'lucide-react';

interface PartnershipsSectionProps {
  onOpenDemo: () => void;
}

export const PartnershipsSection: React.FC<PartnershipsSectionProps> = ({ onOpenDemo }) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  return (
    <section id="partners" className="py-20 md:py-28 bg-[#02050E] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-16 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
            <Handshake className="w-3.5 h-3.5" />
            <span>{isAr ? 'التعاون المؤسسي' : 'Institutional Engagement'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                التعاون المؤسسي <span className="text-gradient-emerald">لتوسيع أثر التعليم المرن</span>
              </>
            ) : (
              <>
                Institutional Collaboration <span className="text-gradient-emerald">to Expand Resilient Learning</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'نرحب بفتح قنوات الحوار والتعاون الاستكشافي مع إدارات المدارس، والمؤسسات التعليمية، والمبادرات التنموية لبحث فرص إطلاق تجريبي مستقبلي ومناقشة أوجه التعاون المحتمل.'
              : 'We welcome exploratory dialogue and potential collaboration discussions with school leadership, educational institutions, and developmental initiatives interested in evaluating Rtiqa.'}
          </p>
        </div>

        {/* Institutional Pillars */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-12">
          <div className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
              <School className="w-6 h-6 text-emerald-400" />
            </div>
            <h3 className="text-lg font-bold text-white">
              {isAr ? 'المدارس والشبكات التعليمية' : 'Schools & K-12 Networks'}
            </h3>
            <p className="text-slate-400 text-xs sm:text-sm leading-relaxed">
              {isAr
                ? 'استكشاف فرص إطلاق تجريبي مستقبلية لمساندة المعلمين بأدوات التحضير وتزويد الطلاب بالتوجيه السقراطي ومتابعة الأداء الصفي.'
                : 'Exploring future pilot opportunities to equip classrooms with teacher prep assistance, Socratic student tools, and streamlined operations.'}
            </p>
          </div>

          <div className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center">
              <HeartHandshake className="w-6 h-6 text-cyan-400" />
            </div>
            <h3 className="text-lg font-bold text-white">
              {isAr ? 'المؤسسات والمبادرات التعليمية' : 'Educational Initiatives & Foundations'}
            </h3>
            <p className="text-slate-400 text-xs sm:text-sm leading-relaxed">
              {isAr
                ? 'بحث فرص التعاون في مبادرات مستقبلية تدعم استمرارية التعليم في البيئات ذات الموارد المحدودة والاتصال المتقلب.'
                : 'Discussing potential collaboration on initiatives supporting educational continuity across resource-constrained and fluctuating connectivity environments.'}
            </p>
          </div>

          <div className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center">
              <BookOpenCheck className="w-6 h-6 text-indigo-400" />
            </div>
            <h3 className="text-lg font-bold text-white">
              {isAr ? 'الباحثون وخبراء المناهج' : 'Pedagogical & Curriculum Researchers'}
            </h3>
            <p className="text-slate-400 text-xs sm:text-sm leading-relaxed">
              {isAr
                ? 'الحوار الأكاديمي والبحثي لتقييم أثر التوجيه التربوي السقراطي وتطوير نماذج تدريسية تلائم المتطلبات الميدانية.'
                : 'Academic dialogue to assess pedagogical AI efficacy and refine instructional methodologies for real-world school settings.'}
            </p>
          </div>
        </div>

        {/* CTA Card */}
        <div className="p-8 sm:p-10 rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/40 border border-slate-700/80 text-center max-w-3xl mx-auto space-y-6">
          <div className="space-y-2">
            <h3 className="text-xl sm:text-2xl font-bold text-white">
              {isAr ? 'هل تمثل مدرسة أو مؤسسة وترغب في استكشاف التعاون؟' : 'Represent an Educational Institution or Initiative?'}
            </h3>
            <p className="text-slate-300 text-xs sm:text-sm max-w-xl mx-auto leading-relaxed">
              {isAr
                ? 'يسعدنا جدولة جلسة تعريفية لمناقشة متطلبات بيئتكم التعليمية وبحث فرص التعاون والإطلاق التجريبي المحتمل.'
                : 'We welcome the opportunity to schedule an introductory discussion to discuss potential collaboration and explore a future pilot suited to your learning environment.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <button
              onClick={onOpenDemo}
              className="w-full sm:w-auto px-8 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-bold shadow-lg transition-all"
            >
              {isAr ? 'طلب عرض توضيحي' : 'Request a Demo'}
            </button>
            <a
              href="mailto:info@rtiqa.com"
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-medium border border-slate-700 transition-all"
            >
              info@rtiqa.com
            </a>
          </div>
        </div>
      </div>
    </section>
  );
};
