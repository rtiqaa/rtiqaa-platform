import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Layout, CheckCircle, ShieldCheck, Sparkles, Smartphone, Laptop, BookOpen, WifiOff, FileText, Check, HelpCircle } from 'lucide-react';

interface PlatformOverviewProps {
  onOpenDemo: () => void;
}

export const PlatformOverview: React.FC<PlatformOverviewProps> = ({ onOpenDemo }) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';
  const [activeTab, setActiveTab] = useState<'student' | 'educator' | 'admin'>('student');

  return (
    <section id="platform" className="py-12 md:py-20 bg-[#02050E] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-16 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs font-semibold">
            <Layout className="w-3.5 h-3.5" />
            <span>{isAr ? 'تصور لواجهة المنتج' : 'Product Interface Preview'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                منصة تدعم <span className="text-gradient-cyan">التعلم الفردي والمؤسسي</span>
              </>
            ) : (
              <>
                A Digital Platform for <span className="text-gradient-cyan">Individuals and Institutions</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'نطور تجربة تعليمية مرنة للمتعلمين المستقلين والطلاب والمعلمين والمؤسسات، تجمع أدوات التعلم والتقييم والإدارة مع قدرات الذكاء الاصطناعي المساندة.'
              : 'We are developing a flexible experience for independent learners, students, educators, and institutions, combining learning, assessment, administration, and supportive AI.'}
          </p>
        </div>

        {/* Product Interface Preview Mockup Window */}
        <div className="max-w-5xl mx-auto rounded-3xl bg-slate-900/90 border border-slate-700/80 shadow-2xl overflow-hidden">
          {/* Mock Window Top Chrome */}
          <div className="px-4 sm:px-6 py-3.5 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-rose-500/80"></span>
              <span className="w-3 h-3 rounded-full bg-amber-500/80"></span>
              <span className="w-3 h-3 rounded-full bg-emerald-500/80"></span>
              <span className="text-xs font-mono text-slate-400 ms-2 px-2 py-0.5 rounded bg-slate-900 border border-slate-800">
                rtiqa.com/platform
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 text-[11px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse"></span>
                <span>{isAr ? 'تصور لواجهة المنتج' : 'Product Interface Preview'}</span>
              </span>
            </div>
          </div>

          {/* Interactive Workspace Tab Switcher */}
          <div
            role="tablist"
            aria-label={isAr ? 'أقسام معاينة واجهة المنصة' : 'Platform interface preview workspaces'}
            className="px-4 sm:px-6 pt-4 pb-2 bg-slate-950/50 border-b border-slate-800/80 flex items-center gap-2 overflow-x-auto"
          >
            <button
              id="platform-tab-student"
              role="tab"
              aria-selected={activeTab === 'student'}
              aria-controls="platform-panel-student"
              tabIndex={activeTab === 'student' ? 0 : -1}
              onClick={() => setActiveTab('student')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  const next = isAr ? 'admin' : 'educator';
                  setActiveTab(next);
                  document.getElementById(`platform-tab-${next}`)?.focus();
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const next = isAr ? 'educator' : 'admin';
                  setActiveTab(next);
                  document.getElementById(`platform-tab-${next}`)?.focus();
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  setActiveTab('student');
                  document.getElementById('platform-tab-student')?.focus();
                } else if (e.key === 'End') {
                  e.preventDefault();
                  setActiveTab('admin');
                  document.getElementById('platform-tab-admin')?.focus();
                }
              }}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all shrink-0 focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                activeTab === 'student'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
              }`}
            >
              <Smartphone className="w-4 h-4" aria-hidden="true" />
              <span>{isAr ? 'مساحة الطالب' : 'Student Workspace'}</span>
            </button>

            <button
              id="platform-tab-educator"
              role="tab"
              aria-selected={activeTab === 'educator'}
              aria-controls="platform-panel-educator"
              tabIndex={activeTab === 'educator' ? 0 : -1}
              onClick={() => setActiveTab('educator')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  const next = isAr ? 'student' : 'admin';
                  setActiveTab(next);
                  document.getElementById(`platform-tab-${next}`)?.focus();
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const next = isAr ? 'admin' : 'student';
                  setActiveTab(next);
                  document.getElementById(`platform-tab-${next}`)?.focus();
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  setActiveTab('student');
                  document.getElementById('platform-tab-student')?.focus();
                } else if (e.key === 'End') {
                  e.preventDefault();
                  setActiveTab('admin');
                  document.getElementById('platform-tab-admin')?.focus();
                }
              }}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all shrink-0 focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
                activeTab === 'educator'
                  ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
              }`}
            >
              <Laptop className="w-4 h-4" aria-hidden="true" />
              <span>{isAr ? 'مساعد المعلم' : 'Educator Workspace'}</span>
            </button>

            <button
              id="platform-tab-admin"
              role="tab"
              aria-selected={activeTab === 'admin'}
              aria-controls="platform-panel-admin"
              tabIndex={activeTab === 'admin' ? 0 : -1}
              onClick={() => setActiveTab('admin')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  const next = isAr ? 'educator' : 'student';
                  setActiveTab(next);
                  document.getElementById(`platform-tab-${next}`)?.focus();
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const next = isAr ? 'student' : 'educator';
                  setActiveTab(next);
                  document.getElementById(`platform-tab-${next}`)?.focus();
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  setActiveTab('student');
                  document.getElementById('platform-tab-student')?.focus();
                } else if (e.key === 'End') {
                  e.preventDefault();
                  setActiveTab('admin');
                  document.getElementById('platform-tab-admin')?.focus();
                }
              }}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all shrink-0 focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
                activeTab === 'admin'
                  ? 'bg-indigo-500/20 text-indigo-400 border border-indigo-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
              }`}
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>{isAr ? 'إدارة المدرسة' : 'School Administration'}</span>
            </button>
          </div>

          {/* Workspace Body */}
          <div className="p-4 sm:p-6 lg:p-8 bg-slate-900/60 min-h-[380px]">
            {/* VIEW 1: STUDENT WORKSPACE */}
            {activeTab === 'student' && (
              <div
                id="platform-panel-student"
                role="tabpanel"
                aria-labelledby="platform-tab-student"
                tabIndex={0}
                className="space-y-6 animate-fadeIn focus:outline-none"
              >
                {/* Module Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="flex items-center gap-2.5">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[11px] font-bold">
                      {isAr ? 'الرياضيات — الجبر' : 'Mathematics — Algebra'}
                    </span>
                    <span className="text-white font-bold text-xs sm:text-sm">
                      {isAr ? 'وحدة المعادلات الخطية' : 'Linear Equations Unit'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-medium">
                    <WifiOff className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{isAr ? 'تصور للتعلم المحلي' : 'Local Learning Concept'}</span>
                  </div>
                </div>

                {/* Problem & Socratic Guidance Simulation */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                  {/* Problem Card */}
                  <div className="md:col-span-5 p-5 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-400">
                        {isAr ? 'تطبيق دراسي' : 'Practice Exercise'}
                      </span>
                      <span className="text-[10px] text-emerald-400 font-mono px-2 py-0.5 rounded bg-emerald-500/10">
                        #EX-104
                      </span>
                    </div>

                    <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 text-center space-y-2">
                      <span className="text-xs text-slate-400 block">
                        {isAr ? 'أوجد قيمة المتغير x في المعادلة التالية:' : 'Solve for x in the following equation:'}
                      </span>
                      <div className="text-xl sm:text-2xl font-mono font-extrabold text-white tracking-wider">
                        2x + 5 = 15
                      </div>
                    </div>

                    <div className="pt-2 text-xs text-slate-400 flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{isAr ? 'محتوى الدرس والأنشطة: نموذج توضيحي' : 'Lesson activity: Illustrative Preview'}</span>
                    </div>
                  </div>

                  {/* Socratic Guidance Panel */}
                  <div className="md:col-span-7 p-5 rounded-2xl bg-gradient-to-br from-emerald-950/30 via-slate-950/80 to-slate-950 border border-emerald-500/30 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-emerald-400" />
                        <span className="text-xs font-bold text-white">
                          {isAr ? 'التوجيه السقراطي الذكي' : 'Socratic Pedagogical Assistant'}
                        </span>
                      </div>
                      <span className="text-[10px] text-emerald-400 font-semibold px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                        {isAr ? 'تلميح تدريجي' : 'Guided Reasoning'}
                      </span>
                    </div>

                    {/* Chat Bubble Guidance */}
                    <div className="p-4 rounded-xl bg-slate-900/90 border border-emerald-500/20 space-y-2">
                      <p className="text-slate-200 text-xs sm:text-sm leading-relaxed">
                        {isAr
                          ? 'لنبدأ بخطوة واحدة: ماذا يمكنك أن تفعل أولاً لعزل الحد الذي يحتوي على x؟'
                          : 'Start with one step: what could you do first to isolate the term containing x?'}
                      </p>
                      <span className="text-[10px] text-slate-400 block pt-1">
                        {isAr
                          ? '💡 توجيه يركز على خطوات التفكير بدلاً من تقديم الإجابة الجاهزة مباشرة.'
                          : '💡 Guidance designed to prompt independent reasoning rather than giving the final answer.'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                      <span className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                        {isAr ? 'الخطوة الأولى: طرح 5 من الطرفين' : 'Step 1: Subtract 5 from both sides'}
                      </span>
                      <span className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-medium">
                        {isAr ? 'خطوة صحيحة ✓' : 'Correct step ✓'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 2: EDUCATOR WORKSPACE */}
            {activeTab === 'educator' && (
              <div
                id="platform-panel-educator"
                role="tabpanel"
                aria-labelledby="platform-tab-educator"
                tabIndex={0}
                className="space-y-6 animate-fadeIn focus:outline-none"
              >
                {/* Module Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="flex items-center gap-2.5">
                    <span className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-[11px] font-bold">
                      {isAr ? 'العلوم — الصف الثامن' : 'Science — Grade 8'}
                    </span>
                    <span className="text-white font-bold text-xs sm:text-sm">
                      {isAr ? 'تحضير درس: قوانين الحركة والسرعة' : 'Lesson Prep: Laws of Motion'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded bg-slate-900 text-slate-300 border border-slate-800 text-[11px] font-medium">
                      {isAr ? 'مسودة جاهزة' : 'Draft Ready'}
                    </span>
                  </div>
                </div>

                {/* Lesson Plan Structured Components */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 text-cyan-400 text-xs font-bold">
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{isAr ? '١. التهيئة والتمهيد' : '1. Instructional Hook'}</span>
                    </div>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      {isAr
                        ? 'مراجعة المفاهيم السابقة وربط مفهوم السرعة والتسارع بأمثلة ملموسة من واقع الطلاب.'
                        : 'Review prior concepts and introduce acceleration with real-world physical examples.'}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-bold">
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span>{isAr ? '٢. الأهداف التعليمية' : '2. Learning Objectives'}</span>
                    </div>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      {isAr
                        ? 'تعريف مفهوم الحركة وتطبيق العلاقة الرياضية للسرعة المتوسطة في حل المسائل.'
                        : 'Define motion and apply the average speed formula to solve coursework problems.'}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 text-indigo-400 text-xs font-bold">
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>{isAr ? '٣. الأنشطة والتقويم' : '3. Formative Check'}</span>
                    </div>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      {isAr
                        ? 'نشاط صفي جماعي مع تلميحات متدرجة، يتبعه سؤال ختامي قصير لقياس الاستيعاب.'
                        : 'Guided group activity with progressive hints, followed by an exit check for comprehension.'}
                    </p>
                  </div>
                </div>

                {/* Classroom Operational Bar */}
                <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3 text-slate-300">
                    <span className="flex items-center gap-1.5 text-emerald-400 font-semibold">
                      <Check className="w-3.5 h-3.5" />
                      {isAr ? 'سجل الحضور الصفي: نموذج توضيحي' : 'Session Attendance: Illustrative Preview'}
                    </span>
                    <span className="text-slate-600">•</span>
                    <span className="text-slate-400">
                      {isAr ? 'سجل الدرجات: جاهز للتقييم' : 'Gradebook: Review ready'}
                    </span>
                  </div>
                  <span className="text-slate-400 text-[11px]">
                    {isAr ? 'يقلص أعباء التحضير الروتيني ويوفر الوقت للتفاعل الصفي' : 'Reduces prep overhead to free time for classroom teaching'}
                  </span>
                </div>
              </div>
            )}

            {/* VIEW 3: SCHOOL ADMINISTRATION */}
            {activeTab === 'admin' && (
              <div
                id="platform-panel-admin"
                role="tabpanel"
                aria-labelledby="platform-tab-admin"
                tabIndex={0}
                className="space-y-6 animate-fadeIn focus:outline-none"
              >
                {/* Module Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="flex items-center gap-2.5">
                    <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-[11px] font-bold">
                      {isAr ? 'الإشراف الأكاديمي' : 'Academic Governance'}
                    </span>
                    <span className="text-white font-bold text-xs sm:text-sm">
                      {isAr ? 'الهيكل المدرسي — الصف التاسع (الشعبة أ)' : 'School Structure — Grade 9 (Section A)'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-medium">
                    <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                    <span>{isAr ? 'تصور للمزامنة الدورية — قيد التطوير' : 'Periodic Sync Concept — In Development'}</span>
                  </div>
                </div>

                {/* 3 Administrative Widgets */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                    <div className="text-indigo-400 text-xs font-bold">
                      {isAr ? 'سجل الحضور والانتظام' : 'Attendance Logging'}
                    </div>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      {isAr
                        ? 'رصد انتظام الحضور الصفي ضمن بنية مصممة لدعم المزامنة مع سجلات المؤسسة.'
                        : 'Classroom attendance logging designed to support synchronization with school administrative records.'}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                    <div className="text-cyan-400 text-xs font-bold">
                      {isAr ? 'متابعة سجل الدرجات والتقييم' : 'Academic Gradebook'}
                    </div>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      {isAr
                        ? 'تنظيم سجلات التقييمات والواجبات الدورية لدعم الشفافية وإعداد تقارير أولياء الأمور.'
                        : 'Structured coursework assessments and periodic evaluations to support reporting.'}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                    <div className="text-emerald-400 text-xs font-bold">
                      {isAr ? 'تنظيم الهيكل التعليمي' : 'Curriculum Structure'}
                    </div>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      {isAr
                        ? 'إدارة توزيع الصفوف والمواد الدراسية وسجلات الفصول دون اشتراط بنية خوادم باهظة.'
                        : 'Governance of grade levels, subjects, and classroom allocations without costly infrastructure.'}
                    </p>
                  </div>
                </div>

                {/* Institutional Privacy & Governance Note */}
                <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    {isAr
                      ? 'البيانات الأكاديمية تخص المؤسسة وتدار وفق سياسات وضوابط الخصوصية المعتمدة.'
                      : 'Academic records belong to the institution and are managed under agreed privacy policies.'}
                  </span>
                  <span className="text-emerald-400 text-[11px] font-semibold shrink-0">
                    {isAr ? 'حماية البيانات التعليمية' : 'Educational Data Governance'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Action Footer inside Mockup Window */}
          <div className="px-6 py-4 bg-slate-950/90 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4">
            <span className="text-xs text-slate-400 text-center sm:text-start">
              {isAr
                ? 'نموذج واجهة توضيحي يجسد معمارية برمجيات رتقاء قيد التطوير للمدارس والمؤسسات التعليمية.'
                : 'Illustrative interface preview demonstrating Rtiqa software architecture under development for schools.'}
            </span>

            <button
              onClick={onOpenDemo}
              className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-black text-xs sm:text-sm font-bold shadow-md transition-all flex items-center gap-2 shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isAr ? 'طلب تجربة رتقاء' : 'Request a Demo'}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
