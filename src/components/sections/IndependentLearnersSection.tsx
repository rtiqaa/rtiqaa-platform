import React from 'react';
import { useLanguage } from '../../context/LanguageContext';

export const IndependentLearnersSection: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const steps = ar
    ? [
      ['ابدأ دون مدرسة', 'استكشف مسار التعلم الفردي دون اشتراط عضوية مؤسسة تعليمية.'],
      ['تعلّم وفق أهدافك', 'انتقل بين المحتوى والأنشطة والتقييمات المتاحة حسب صلاحيات حسابك.'],
      ['تابع تقدمك', 'استفد من أدوات متابعة التعلم عند إتاحتها لحسابك.'],
    ]
    : [
      ['Start independently', 'Explore individual learning without requiring school membership.'],
      ['Learn toward your goals', 'Access available content, activities, and assessments according to your account permissions.'],
      ['Follow your progress', 'Use learning progress tools as they become available to your account.'],
    ];
  return (
    <section id="individual-learning" className="scroll-mt-24 md:scroll-mt-32 py-12 md:py-20 bg-[#030712] border-t border-slate-800/80" aria-labelledby="individual-learning-heading">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl space-y-4 mb-8">
          <p className="text-sm font-semibold text-emerald-400">{ar ? 'للمتعلمين المستقلين' : 'For Independent Learners'}</p>
          <h2 id="individual-learning-heading" className="text-2xl sm:text-4xl font-extrabold text-white">
            {ar ? 'رحلتك التعليمية لا تتطلب الانضمام إلى مدرسة' : 'Your learning journey does not require a school'}
          </h2>
          <p className="text-slate-300 leading-relaxed">
            {ar ? 'تعمل رتقاء على إتاحة تجربة للأفراد إلى جانب الخدمات المؤسسية. تختلف الأدوات المتاحة حسب مرحلة التطوير وإعدادات الحساب.'
              : 'Rtiqa is developing an individual learning experience alongside institutional services. Available tools depend on product readiness and account settings.'}
          </p>
        </div>
        <ol className="grid gap-4 md:grid-cols-3">
          {steps.map(([title, description], index) => (
            <li key={title} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
              <span className="text-emerald-400 font-bold text-sm">{String(index + 1).padStart(2, '0')}</span>
              <h3 className="mt-3 text-lg font-bold text-white">{title}</h3>
              <p className="mt-2 text-sm text-slate-300 leading-relaxed">{description}</p>
            </li>
          ))}
        </ol>
        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <a href="/platform/catalog" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-400 px-6 py-3 font-bold text-slate-950 hover:bg-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">
            {ar ? 'استكشف الدروس دون تسجيل' : 'Explore Lessons Without Signing In'}
          </a>
          <a href="/platform?mode=register" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-500/50 px-6 py-3 font-semibold text-emerald-200 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">
            {ar ? 'إنشاء حساب للتعلم' : 'Create a Learning Account'}
          </a>
          <a href="/platform" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 px-6 py-3 font-semibold text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">
            {ar ? 'لدي حساب بالفعل' : 'I Already Have an Account'}
          </a>
        </div>
      </div>
    </section>
  );
};
