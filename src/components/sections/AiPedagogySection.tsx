import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Sparkles, Brain, CheckCircle, HelpCircle, Shield, Layers } from 'lucide-react';

export const AiPedagogySection: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  return (
    <section id="ai" className="py-20 md:py-28 bg-[#02050E] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-16 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs font-semibold">
            <Brain className="w-3.5 h-3.5" />
            <span>{isAr ? 'الذكاء الاصطناعي المسؤول' : 'Pedagogical AI Philosophy'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                ذكاء اصطناعي تربوي <span className="text-gradient-cyan">يعزز التفكير النقدي</span> بدلاً من تقديم الإجابات الجاهزة
              </>
            ) : (
              <>
                Pedagogical AI Designed to <span className="text-gradient-cyan">Strengthen Reasoning</span> Rather Than Simply Provide Answers
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'قد تركز أدوات الذكاء الاصطناعي العامة على تقديم إجابات مباشرة وسريعة دون مواءمة تربوية. في رتقاء، نركز على التوجيه السقراطي الذي يقود الطالب عبر أسئلة متدرجة نحو الفهم والاستنتاج الذاتي.'
              : 'General AI tools often focus on delivering direct answers without instructional grounding. Rtiqa designs Socratic guidance that poses progressive questions, tests comprehension, and nurtures independent reasoning.'}
          </p>
        </div>

        {/* Visual Dialogue Demonstration */}
        <div className="mb-16 p-6 sm:p-8 rounded-3xl bg-slate-900/80 border border-slate-700/80 shadow-2xl space-y-6">
          <div className="text-center max-w-2xl mx-auto space-y-1">
            <span className="text-[11px] font-mono text-cyan-400 uppercase tracking-wider">
              {isAr ? 'مثال توضيحي لأسلوب التفاعل' : 'Illustrative Interaction Comparison'}
            </span>
            <h3 className="text-lg sm:text-xl font-bold text-white">
              {isAr ? 'الفرق في التجربة التعليمية أمام المسألة نفسها' : 'Contrasting Approaches to the Same Student Inquiry'}
            </h3>
            <p className="text-slate-400 text-xs">
              {isAr
                ? 'نموذج توضيحي يبرز الفرق بين تقديم النتيجة المباشرة وبين التوجيه السقراطي الذي ينمي التفكير.'
                : 'Illustrative comparison contrasting direct answer delivery with Socratic guided reasoning.'}
            </p>
          </div>

          {/* Shared Question Bubble */}
          <div className="max-w-xl mx-auto p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-center space-y-1">
            <span className="text-[11px] text-slate-400 font-semibold block">
              {isAr ? 'استفسار الطالب (Student Question):' : 'Student Question:'}
            </span>
            <div className="text-sm sm:text-base font-bold text-white font-mono">
              {isAr ? '«كيف أحل المعادلة: 2x + 5 = 15؟»' : '"How do I solve: 2x + 5 = 15?"'}
            </div>
          </div>

          {/* Side-by-Side Dual Response Boxes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Left: General-Purpose Direct Answer Style */}
            <div className="p-5 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <span className="text-xs font-bold text-slate-300">
                  {isAr ? 'أداة ذكاء اصطناعي عامة' : 'General-Purpose AI'}
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
                  {isAr ? 'مثال لإجابة مباشرة' : 'Direct Answer Example'}
                </span>
              </div>

              <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800/80 space-y-2">
                <span className="text-xs text-rose-300 font-mono font-bold block">
                  {isAr ? 'الجواب: x = 5' : 'Result: x = 5'}
                </span>
                <p className="text-slate-400 text-xs leading-relaxed">
                  {isAr
                    ? 'طرح 5 من الطرفين يعطي 2x = 10، ثم القسمة على 2 تعطي x = 5.'
                    : 'Subtract 5 from both sides to get 2x = 10, then divide by 2 to get x = 5.'}
                </p>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                {isAr
                  ? 'يقدم النتيجة المباشرة دفعة واحدة؛ إذ لا تُصمَّم أدوات الذكاء الاصطناعي العامة بالضرورة حول سياق منهجي أو تدرج تربوي يوجه الطالب لاكتشاف الخطوات بنفسه.'
                  : 'Provides the direct answer immediately; general-purpose AI tools are not necessarily designed around a specific curriculum or pedagogical context that guides step-by-step discovery.'}
              </p>
            </div>

            {/* Right: Rtiqa Socratic Guidance */}
            <div className="p-5 rounded-2xl bg-gradient-to-br from-emerald-950/30 via-slate-950/90 to-slate-950 border border-emerald-500/40 space-y-3 shadow-lg shadow-emerald-500/5">
              <div className="flex items-center justify-between border-b border-emerald-500/20 pb-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isAr ? 'توجيه رتقاء السقراطي' : 'Rtiqa Socratic Guidance'}</span>
                </div>
                <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-semibold">
                  {isAr ? 'توجيه استنتاجي' : 'Socratic Inquiry'}
                </span>
              </div>

              <div className="p-4 rounded-xl bg-slate-900/90 border border-emerald-500/30 space-y-2">
                <p className="text-emerald-300 text-xs sm:text-sm font-semibold leading-relaxed">
                  {isAr
                    ? '«لنبدأ بخطوة واحدة: ماذا يمكنك أن تفعل أولاً لعزل الحد الذي يحتوي على x؟»'
                    : '"Start with one step: what could you do first to isolate the term containing x?"'}
                </p>
                <span className="text-[10px] text-slate-400 block pt-1">
                  {isAr
                    ? '💡 يوجه التفكير نحو التخلص من الثابت (+5) أولاً كخطوة أولى.'
                    : '💡 Prompts learner to identify eliminating the constant term (+5) as the logical first step.'}
                </span>
              </div>

              <p className="text-[11px] text-slate-300 leading-relaxed pt-1">
                {isAr
                  ? 'يحث الطالب على التفكير المنطقي واكتشاف الحل ذاتياً عبر توجيه سقراطي متدرج، ضمن بنية مصممة لمراعاة ظروف الاتصال وموارد المدارس المتفاوتة.'
                  : 'Encourages independent reasoning and self-discovery through progressive Socratic guidance, designed with consideration for varying connectivity and school resource conditions.'}
              </p>
            </div>
          </div>
        </div>

        {/* 3 Core AI Features */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800/80 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 flex items-center justify-center">
              <HelpCircle className="w-5 h-5 text-emerald-400" />
            </div>
            <h4 className="text-white font-bold text-base">
              {isAr ? 'التوجيه السقراطي للطلاب' : 'Socratic Student Guidance'}
            </h4>
            <p className="text-slate-400 text-xs leading-relaxed">
              {isAr
                ? 'عندما يواجه الطالب صعوبة في مسألة دراسية، يقدم المساعد تلميحات تدريجية وأسئلة توجيهية تدعمه لاكتشاف موضع الخطأ والتفكير المنطقي.'
                : 'When a student is stuck on a problem, the assistant provides progressive hints and guiding questions to support reasoning.'}
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800/80 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/10 flex items-center justify-center">
              <Layers className="w-5 h-5 text-cyan-400" />
            </div>
            <h4 className="text-white font-bold text-base">
              {isAr ? 'مساعد التحضير للمعلمين' : 'Educator Preparation Assistant'}
            </h4>
            <p className="text-slate-400 text-xs leading-relaxed">
              {isAr
                ? 'يساعد في صياغة خطط الدروس بما يشمل التهيئة، الأهداف التعليمية، والأنشطة المقترحة وأسئلة المتابعة.'
                : 'Assists in drafting lesson components including instructional hooks, learning objectives, activities, and formative checks.'}
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800/80 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 flex items-center justify-center">
              <Shield className="w-5 h-5 text-indigo-400" />
            </div>
            <h4 className="text-white font-bold text-base">
              {isAr ? 'مراعاة خصوصية بيانات التعليم' : 'Educational Data Privacy Focus'}
            </h4>
            <p className="text-slate-400 text-xs leading-relaxed">
              {isAr
                ? 'تصميم يراعي خصوصية الطلاب ويركز على حماية البيانات التعليمية ضمن البيئة المدرسية.'
                : 'Designed with privacy-conscious standards to protect student interactions within the school\'s educational environment.'}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
