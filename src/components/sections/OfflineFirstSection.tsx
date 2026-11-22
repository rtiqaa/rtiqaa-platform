import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { WifiOff, Database, RefreshCw, Radio, BatteryCharging, ShieldCheck, ArrowDown, Laptop, Smartphone, Server, Check } from 'lucide-react';

export const OfflineFirstSection: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  return (
    <section id="offline" className="py-12 md:py-20 bg-[#030712] relative overflow-hidden">
      {/* Background glow accent */}
      <div className="absolute top-1/2 right-0 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          {/* Left Column: Heading and Narrative */}
          <div className="lg:col-span-5 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
              <WifiOff className="w-3.5 h-3.5" />
              <span>{isAr ? 'مرونة معمارية في مختلف الظروف' : 'Architectural Resilience Across Conditions'}</span>
            </div>

            <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight">
              {isAr ? (
                <>
                  معمارية <span className="text-gradient-emerald">العمل دون اتصال (Offline-First)</span>: مصممة لدعم استمرارية التعلم عبر ظروف اتصال متفاوتة
                </>
              ) : (
                <>
                  <span className="text-gradient-emerald">Offline-First Architecture</span>: Designed for Learning Continuity Across Changing Connectivity
                </>
              )}
            </h2>

            <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
              {isAr
                ? 'تُطوَّر معمارية رتقاء وفق نهج Offline-First لإتاحة الموارد التعليمية الأساسية محلياً، مع العمل على مزامنة التحديثات الضرورية بكفاءة عند توفر الاتصال، لضمان استمرار العملية التعليمية دون ارتهان دائم للشبكة.'
                : 'Rtiqa\'s offline-first architecture is being developed to keep essential learning resources available locally and synchronize selected updates efficiently when connectivity becomes available.'}
            </p>

            <div className="space-y-4 pt-2">
              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-emerald-500/20 flex items-center justify-center shrink-0 mt-0.5">
                  <Database className="w-4 h-4 text-emerald-400" />
                </div>
                <div>
                  <h4 className="text-white text-sm font-bold">
                    {isAr ? 'تخزين محلي ملائم ومدمج' : 'Compact Local Storage'}
                  </h4>
                  <p className="text-slate-400 text-xs leading-relaxed mt-0.5">
                    {isAr
                      ? 'حزم دروس وأنشطة مصممة لتشغل سعات تخزين خفيفة على أجهزة الطلاب والمدارس الاقتصادية.'
                      : 'Coursework units and activities engineered for compact storage footprints on accessible devices.'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-cyan-500/20 flex items-center justify-center shrink-0 mt-0.5">
                  <RefreshCw className="w-4 h-4 text-cyan-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-white text-sm font-bold">
                      {isAr ? 'مزامنة خفيفة للبيانات الأساسية' : 'Lightweight Synchronization'}
                    </h4>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 font-semibold">
                      {isAr ? 'قيد التطوير' : 'In Development'}
                    </span>
                  </div>
                  <p className="text-slate-400 text-xs leading-relaxed mt-0.5">
                    {isAr
                      ? 'تطوير آليات لتبادل سجلات الحضور والدرجات خفيفة الحجم عند توفر اتصال مؤقت دون إعادة تحميل المواد الثابتة.'
                      : 'Developing methods to transfer essential attendance and grade records when connectivity is detected.'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-indigo-500/20 flex items-center justify-center shrink-0 mt-0.5">
                  <Radio className="w-4 h-4 text-indigo-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-white text-sm font-bold">
                      {isAr ? 'توزيع المحتوى عبر الشبكات المحلية' : 'Local Network Distribution'}
                    </h4>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/30 font-semibold">
                      {isAr ? 'تصميم قيد التطوير' : 'Design in Development'}
                    </span>
                  </div>
                  <p className="text-slate-400 text-xs leading-relaxed mt-0.5">
                    {isAr
                      ? 'تصميم قيد البحث يتيح مشاركة الدروس عبر شبكة مدرسية محلية (Local Wi-Fi) دون استهلاك بيانات خارجية.'
                      : 'Architecture in development designed to syndicate coursework across local school networks without internet data.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Visual Architecture Flow Schematic */}
          <div className="lg:col-span-7">
            <div className="p-6 sm:p-8 rounded-3xl bg-slate-900/80 border border-slate-700/80 shadow-2xl space-y-5">
              <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  <h3 className="text-base sm:text-lg font-bold text-white">
                    {isAr ? 'تصور للمعمارية المستهدفة: مسار تدفق البيانات' : 'Intended Architecture: Local-to-Sync Pipeline'}
                  </h3>
                </div>
                <span className="text-[11px] text-slate-400 font-mono">
                  {isAr ? 'تصور للمعمارية المستهدفة' : 'Intended Architecture'}
                </span>
              </div>

              {/* Step Flow Nodes */}
              <div className="space-y-3 relative">
                {/* Node 1: Local Device Storage */}
                <div className="p-4 rounded-2xl bg-slate-950/90 border border-emerald-500/30 relative">
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">
                          {isAr ? '١. الجهاز المحلي (Local Device Storage)' : '1. Local Device Storage'}
                        </span>
                        <span className="text-[10px] px-2 py-0.2 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium">
                          {isAr ? 'سياق التصميم' : 'Intended Design'}
                        </span>
                      </div>
                      <p className="text-slate-300 text-xs leading-relaxed">
                        {isAr
                          ? 'تُصمَّم المعمارية لتخزين حزم الدروس والأنشطة مسبقاً على الجهاز محلياً لتكون متاحة للتعلم دون اشتراط اتصال دائم بالشبكة.'
                          : 'Designed to pre-load coursework and learning modules directly on client devices for local accessibility.'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Arrow Connector 1 */}
                <div className="flex items-center justify-center py-0.5">
                  <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950 border border-slate-800 text-[10px] text-slate-400">
                    <ArrowDown className="w-3 h-3 text-emerald-400" />
                    <span>{isAr ? 'تنفيذ الأنشطة وحل التمارين محلياً' : 'Local study & exercises'}</span>
                  </div>
                </div>

                {/* Node 2: Classroom Learning Independent */}
                <div className="p-4 rounded-2xl bg-slate-950/90 border border-cyan-500/30 relative">
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 flex items-center justify-center shrink-0">
                      <Laptop className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">
                          {isAr ? '٢. التعلم الصفي المستقل' : '2. Independent Classroom Learning'}
                        </span>
                        <span className="text-[10px] px-2 py-0.2 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 font-medium">
                          {isAr ? 'تصور للتعلم المحلي' : 'Local Learning Design'}
                        </span>
                      </div>
                      <p className="text-slate-300 text-xs leading-relaxed">
                        {isAr
                          ? 'تُصمَّم المنصة لتمكين متابعة الدروس وحل التمارين ورصد تقدم الطالب محلياً دون أن يتعطل الصف بانقطاع الشبكة.'
                          : 'Designed to enable students to review lessons and complete coursework locally without dependence on live web connectivity.'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Arrow Connector 2 */}
                <div className="flex items-center justify-center py-0.5">
                  <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950 border border-slate-800 text-[10px] text-slate-400">
                    <ArrowDown className="w-3 h-3 text-cyan-400" />
                    <span>{isAr ? 'عند توفر اتصال مؤقت أو دوري' : 'When periodic connectivity occurs'}</span>
                  </div>
                </div>

                {/* Node 3: Periodic Sync (In Development) */}
                <div className="p-4 rounded-2xl bg-slate-950/90 border border-indigo-500/30 relative">
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center shrink-0">
                      <RefreshCw className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">
                          {isAr ? '٣. المزامنة الخفيفة (قيد التطوير)' : '3. Periodic Lightweight Sync'}
                        </span>
                        <span className="text-[10px] px-2 py-0.2 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 font-medium">
                          {isAr ? 'قيد التطوير' : 'In Development'}
                        </span>
                      </div>
                      <p className="text-slate-300 text-xs leading-relaxed">
                        {isAr
                          ? 'يجري تطوير آليات لمزامنة سجلات الحضور ونتائج التقييمات الأساسية خفيفة الحجم فور توفر اتصال دوري أو شبكة مدرسية.'
                          : 'Being developed to synchronize lightweight attendance records and core evaluation results when periodic connection is detected.'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Arrow Connector 3 */}
                <div className="flex items-center justify-center py-0.5">
                  <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950 border border-slate-800 text-[10px] text-slate-400">
                    <ArrowDown className="w-3 h-3 text-indigo-400" />
                    <span>{isAr ? 'تحديث السجلات المؤسسية' : 'Updates institutional overview'}</span>
                  </div>
                </div>

                {/* Node 4: School System Records */}
                <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-700 relative">
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-center shrink-0">
                      <Server className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">
                          {isAr ? '٤. السجلات المدرسية (School System Records)' : '4. School System Records'}
                        </span>
                        <span className="text-[10px] px-2 py-0.2 rounded bg-slate-800 text-slate-300 font-medium">
                          {isAr ? 'إدارة مدرسية' : 'Operations'}
                        </span>
                      </div>
                      <p className="text-slate-300 text-xs leading-relaxed">
                        {isAr
                          ? 'يُستهدف تحديث سجلات الحضور والأداء الأكاديمي لإدارة المدرسة مع احترام كامل لخصوصية وحوكمة البيانات.'
                          : 'Intended to update school administrative attendance and academic progress with full data governance.'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Low Overhead Guarantee Note */}
              <div className="p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 flex items-center gap-2.5 text-xs text-emerald-400 font-medium">
                <BatteryCharging className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>
                  {isAr
                    ? 'بنية برمجية خفيفة مصممة لتقليل استهلاك الموارد ومراعاة الأجهزة المدرسية الاقتصادية.'
                    : 'Low-overhead client architecture engineered to run efficiently on accessible school hardware.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
