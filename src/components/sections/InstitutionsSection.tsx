import React from 'react';
import { useLanguage } from '../../context/LanguageContext';

export const InstitutionsSection: React.FC<{ onOpenDemo: () => void }> = ({ onOpenDemo }) => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const audiences = ar
    ? [
      ['المدارس', 'الطلاب والصفوف والمعلمون والحضور والتقييمات.'],
      ['الجامعات والمعاهد', 'التنظيم الأكاديمي والمقررات والمسارات التعليمية.'],
      ['الشركات ومراكز التدريب', 'إدارة المتدربين والأنشطة والتقييمات.'],
      ['المؤسسات التعليمية', 'تنسيق الفروع والصلاحيات وفق هيكل كل جهة.'],
    ]
    : [
      ['Schools', 'Students, classes, educators, attendance, and assessments.'],
      ['Universities & Institutes', 'Academic structures, courses, and learning pathways.'],
      ['Companies & Training Centers', 'Trainees, activities, and assessments.'],
      ['Education Organizations', 'Branches and access permissions tailored to each organization.'],
    ];
  return (
    <section id="institutions" className="py-12 md:py-20 bg-[#02050E] border-t border-slate-800/80" aria-labelledby="institutions-heading">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-8 space-y-4">
          <p className="text-sm font-semibold text-cyan-400">{ar ? 'حلول للمؤسسات' : 'Institutional Solutions'}</p>
          <h2 id="institutions-heading" className="text-2xl sm:text-4xl font-extrabold text-white">
            {ar ? 'منظومة مرنة لمختلف الجهات التعليمية والتدريبية' : 'A flexible ecosystem for education and training'}
          </h2>
          <p className="text-slate-300 leading-relaxed">
            {ar ? 'نصمم رتقاء لتناسب المؤسسات متعددة الأحجام والدول، مع فصل بيانات الجهات وصلاحيات المستخدمين. تتفاوت جاهزية الوحدات حسب المنتج.'
              : 'Rtiqa is designed for organizations of different sizes and markets, with tenant data separation and role-based access. Module availability varies by product readiness.'}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {audiences.map(([title, description]) => (
            <article key={title} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
              <h3 className="text-lg font-bold text-white">{title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-slate-300">{description}</p>
            </article>
          ))}
        </div>
        <button type="button" onClick={onOpenDemo} className="mt-7 min-h-11 rounded-xl bg-emerald-400 px-6 py-3 font-bold text-slate-950 hover:bg-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">
          {ar ? 'اطلب عرضًا توضيحيًا لمؤسستك' : 'Request an Institutional Demo'}
        </button>
      </div>
    </section>
  );
};
