import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Target, Heart, Award, Shield, Compass, TrendingUp } from 'lucide-react';

export const WhyRtiqa: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  return (
    <section id="about" className="py-12 md:py-20 bg-[#030712] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Story & Vision Block */}
        <div className="max-w-4xl mx-auto space-y-8 md:space-y-12">
          <div className="text-center space-y-4">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
              <Compass className="w-3.5 h-3.5" />
              <span>{isAr ? 'قصة رتقاء ورؤيتنا' : 'The Story & Vision of Rtiqa'}</span>
            </div>

            <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
              {isAr ? (
                <>
                  من فرص التعلم للجميع <span className="text-gradient-emerald">إلى مستقبل تعليمي أفضل</span>
                </>
              ) : (
                <>
                  Learning for Everyone <span className="text-gradient-emerald">A Better Educational Future</span>
                </>
              )}
            </h2>

            <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
              {isAr
                ? 'انطلقت فكرة رتقاء من الإيمان بأن التعليم الجيد فرصة يستحقها كل إنسان، ومن إدراك التحديات المتنوعة التي تواجه المتعلمين والمعلمين والمؤسسات التعليمية. نعمل على تطوير منظومة تعليمية عالمية تدعم دور المعلم وتساعد الطلاب والمتعلمين المستقلين، وتراعي اختلاف اللغات والمناهج والاحتياجات، مع توظيف التقنية والذكاء الاصطناعي لخدمة الإنسان لا لاستبداله.'
                : 'Rtiqa began with the belief that everyone deserves access to quality learning and with an understanding of the diverse challenges facing learners, educators, and institutions. We are building a global educational ecosystem that strengthens educators and their roles, supports students and independent learners, and respects different languages, curricula, and needs. Technology and AI should empower people, not replace educators.'}
            </p>
          </div>

          {/* Vision & Mission Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 space-y-4">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 flex items-center justify-center">
                <Target className="w-5 h-5 text-emerald-400" />
              </div>
              <h3 className="text-xl font-bold text-white">
                {isAr ? 'رؤيتنا' : 'Our Vision'}
              </h3>
              <p className="text-slate-400 text-sm leading-relaxed">
                {isAr
                  ? 'توسيع فرص التعليم الجيد عالميًا، وتمكين المعلمين والمتعلمين والمؤسسات التعليمية من أدوات مرنة تراعي اختلاف احتياجاتهم وظروفهم.'
                  : 'To expand access to quality education worldwide and empower teachers, learners, and institutions with flexible tools that respect their diverse needs and circumstances.'}
              </p>
            </div>

            <div className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 space-y-4">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/15 flex items-center justify-center">
                <Heart className="w-5 h-5 text-cyan-400" />
              </div>
              <h3 className="text-xl font-bold text-white">
                {isAr ? 'رسالتنا' : 'Our Mission'}
              </h3>
              <p className="text-slate-400 text-sm leading-relaxed">
                {isAr
                  ? 'تطوير حلول تعليمية وتقنية تدعم المعلم وتعزز دوره، وتساعد الطلاب والمتعلمين المستقلين والمؤسسات على التعلم والإدارة والتطور وفق احتياجاتهم.'
                  : 'To develop educational technology that strengthens educators and their roles and supports students, independent learners, and institutions in learning, administration, and growth.'}
              </p>
            </div>
          </div>

          {/* Core Values: Why Rtiqa */}
          <div className="pt-6 space-y-6">
            <h3 className="text-center text-xl font-bold text-white">
              {isAr ? 'ما الذي نركز عليه في رتقاء؟' : 'What Rtiqa Focuses On'}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
              <div className="p-6 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center mb-2">
                  <Shield className="w-4 h-4 text-emerald-400" />
                </div>
                <h4 className="text-white font-bold text-sm">
                  {isAr ? 'المرونة في الاتصال' : 'Connectivity Resilience'}
                </h4>
                <p className="text-slate-400 text-xs leading-relaxed">
                  {isAr ? 'نطور قدرات للعمل المحلي والمزامنة عند توفر الاتصال، بدلاً من افتراض وجود إنترنت مستقر دائماً.' : 'We are developing local-access and synchronization capabilities instead of assuming reliable internet is always available.'}
                </p>
              </div>

              <div className="p-6 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2">
                <div className="w-8 h-8 rounded-lg bg-cyan-500/10 flex items-center justify-center mb-2">
                  <Award className="w-4 h-4 text-cyan-400" />
                </div>
                <h4 className="text-white font-bold text-sm">
                  {isAr ? 'ذكاء اصطناعي مساند' : 'Supportive AI'}
                </h4>
                <p className="text-slate-400 text-xs leading-relaxed">
                  {isAr ? 'نركز على استخدام الذكاء الاصطناعي لمساندة المعلم وتوجيه الطالب، لا لاستبدال دور المعلم أو تقديم إجابات جاهزة فقط.' : 'We focus on AI that supports teachers and guides learners rather than replacing educators or simply supplying ready-made answers.'}
                </p>
              </div>

              <div className="p-6 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/10 flex items-center justify-center mb-2">
                  <TrendingUp className="w-4 h-4 text-indigo-400" />
                </div>
                <h4 className="text-white font-bold text-sm">
                  {isAr ? 'بساطة الاستخدام' : 'Practical Simplicity'}
                </h4>
                <p className="text-slate-400 text-xs leading-relaxed">
                  {isAr ? 'نبني تجربة واضحة تناسب العمل اليومي للمدرسة وتراعي تفاوت الأجهزة والإمكانات التقنية بين المؤسسات.' : 'We build a clear experience for everyday school workflows while accounting for differences in devices and technical capacity across institutions.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
