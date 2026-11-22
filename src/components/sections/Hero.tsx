import React from 'react';
import { InstallRtiqa } from '../InstallRtiqa';
import { useLanguage } from '../../context/LanguageContext';
import { Sparkles, ArrowRight, ArrowLeft, WifiOff, Cpu, BookOpen, Building2 } from 'lucide-react';

interface HeroProps {
  onOpenDemo: () => void;
}

export const Hero: React.FC<HeroProps> = ({ onOpenDemo }) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';

  return (
    <section className="relative pt-24 pb-10 md:pt-32 md:pb-16 overflow-hidden">
      {/* Background Radial Glow */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-gradient-to-tr from-emerald-600/15 via-cyan-500/10 to-indigo-600/5 rounded-full blur-3xl pointer-events-none" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="text-center max-w-4xl mx-auto space-y-5 sm:space-y-6">
          {/* Tagline Pill */}
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs sm:text-sm font-semibold shadow-inner">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            <span>
              {isAr
                ? 'منصة تعليمية عالمية للأفراد والمؤسسات'
                : 'Global Learning for Individuals & Institutions'}
            </span>
          </div>

          {/* Main Title */}
          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight leading-[1.2] sm:leading-[1.15]">
            {isAr ? (
              <>
                رتقاء — <span className="text-gradient-emerald">تعلم بلا حدود</span>
              </>
            ) : (
              <>
                Rtiqa — <span className="text-gradient-emerald">Learning Without Borders</span>
              </>
            )}
          </h1>

          {/* Description */}
          <p className="text-slate-300 text-base sm:text-lg lg:text-xl font-normal leading-relaxed max-w-3xl mx-auto">
            {isAr
              ? 'منصة تعليمية عالمية للتعلم المستقل والتدريس وإدارة المؤسسات التعليمية، تجمع المحتوى والتقييمات والأدوات الذكية في تجربة واحدة.'
              : 'A global education platform for independent learners, educators, and institutions, bringing learning content, assessments, and intelligent tools together.'}
          </p>

          {/* Action CTAs */}
          <div className="pt-3 sm:pt-4 flex flex-col sm:flex-row items-center justify-center gap-4">
            <a
              href="#individual-learning"
              className="w-full sm:w-auto px-8 py-3.5 text-sm sm:text-base font-bold text-black bg-gradient-to-r from-emerald-400 to-emerald-500 hover:from-emerald-300 hover:to-emerald-400 rounded-xl shadow-xl shadow-emerald-500/25 transition-all flex items-center justify-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <BookOpen className="w-5 h-5" aria-hidden="true" />
              <span>{isAr ? 'التعلم المستقل' : 'Independent Learning'}</span>
            </a>

            <a
              href="/platform"
              className="w-full sm:w-auto px-7 py-3.5 text-sm sm:text-base font-semibold text-slate-200 bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 rounded-xl transition-all flex items-center justify-center gap-2 group"
            >
              <span>{isAr ? 'استكشف المنصة' : 'Explore the Platform'}</span>
              {isRtl ? (
                <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
              ) : (
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              )}
            </a>
          </div>

          <button
            type="button"
            onClick={onOpenDemo}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold text-emerald-300 hover:text-emerald-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            {isAr ? 'للمؤسسات: طلب عرض توضيحي' : 'For institutions: Request a Demo'}
          </button>

          {/* In-page install option remains visible without a floating overlay. */}
          <div className="mx-auto w-full max-w-sm text-start">
            <InstallRtiqa language={language} />
          </div>

          {/* Distinction Badges Grid */}
          <div className="pt-8 sm:pt-10 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 text-start">
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800/80 hover:border-emerald-500/30 transition-all">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center mb-3">
                <Building2 className="w-4 h-4 text-emerald-400" />
              </div>
              <h3 className="text-white font-bold text-xs sm:text-sm mb-1">
                {isAr ? 'إدارة المدرسة' : 'School Management'}
              </h3>
              <p className="text-slate-400 text-[11px] leading-snug">
                {isAr ? 'تنظيم الصفوف والطلاب ومتابعة الحضور والدرجات' : 'Organize classes and students, and track attendance and grades'}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800/80 hover:border-cyan-500/30 transition-all">
              <div className="w-8 h-8 rounded-lg bg-cyan-500/10 flex items-center justify-center mb-3">
                <Cpu className="w-4 h-4 text-cyan-400" />
              </div>
              <h3 className="text-white font-bold text-xs sm:text-sm mb-1">
                {isAr ? 'مساعد المعلم' : 'Teacher AI Assistant'}
              </h3>
              <p className="text-slate-400 text-[11px] leading-snug">
                {isAr ? 'مساعدة في إعداد الدروس والأسئلة، بحسب إعدادات المؤسسة' : 'Help with lesson and question preparation, subject to institutional configuration'}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800/80 hover:border-indigo-500/30 transition-all">
              <div className="w-8 h-8 rounded-lg bg-indigo-500/10 flex items-center justify-center mb-3">
                <BookOpen className="w-4 h-4 text-indigo-400" />
              </div>
              <h3 className="text-white font-bold text-xs sm:text-sm mb-1">
                {isAr ? 'المحتوى والاختبارات' : 'Content & Assessments'}
              </h3>
              <p className="text-slate-400 text-[11px] leading-snug">
                {isAr ? 'تنظيم المواد التعليمية والمقررات والاختبارات في مكان واحد' : 'Keep learning materials, courses, and assessments in one place'}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800/80 hover:border-amber-500/30 transition-all">
              <div className="w-8 h-8 rounded-lg bg-amber-500/10 flex items-center justify-center mb-3">
                <WifiOff className="w-4 h-4 text-amber-400" />
              </div>
              <h3 className="text-white font-bold text-xs sm:text-sm mb-1">
                {isAr ? 'دون اتصال — قيد التطوير' : 'Offline — In Development'}
              </h3>
              <p className="text-slate-400 text-[11px] leading-snug">
                {isAr ? 'نعمل على إتاحة التعلم محلياً والمزامنة عند عودة الاتصال' : 'We are developing local learning and synchronization when connectivity returns'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
