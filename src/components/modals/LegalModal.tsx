import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { X, Shield, FileText } from 'lucide-react';

interface LegalModalProps {
  isOpen: boolean;
  initialTab?: 'privacy' | 'terms';
  onClose: () => void;
  onTabChange?: (tab: 'privacy' | 'terms') => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  isOpen,
  initialTab = 'privacy',
  onClose,
  onTabChange
}) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';
  const [activeTab, setActiveTab] = useState<'privacy' | 'terms'>(initialTab);

  const modalRef = React.useRef<HTMLDivElement>(null);
  const previouslyFocusedElementRef = React.useRef<HTMLElement | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Manage focus, Escape key & disable background scroll
  useEffect(() => {
    if (!isOpen) return;

    previouslyFocusedElementRef.current = document.activeElement as HTMLElement | null;

    // Focus first focusable element or modal container on open
    const focusTimer = setTimeout(() => {
      if (modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          modalRef.current.focus();
        }
      }
    }, 50);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }

      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter(el => el.offsetParent !== null || el.offsetWidth > 0 || el.offsetHeight > 0);

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !modalRef.current.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = originalOverflow;
      previouslyFocusedElementRef.current?.focus();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  const handleSelectTab = (tab: 'privacy' | 'terms') => {
    setActiveTab(tab);
    onTabChange?.(tab);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="relative w-full max-w-2xl max-h-[85vh] p-6 sm:p-8 rounded-3xl bg-[#0B132B] border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden focus:outline-none"
      >
        {/* Header & Tabs */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
          <div className="flex items-center gap-2" role="tablist" aria-label={isAr ? 'وثائق السياسات القانونية' : 'Legal policy documents'}>
            <button
              role="tab"
              aria-selected={activeTab === 'privacy'}
              onClick={() => handleSelectTab('privacy')}
              className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                activeTab === 'privacy'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Shield className="w-4 h-4" aria-hidden="true" />
              <span>{isAr ? 'سياسة الخصوصية' : 'Privacy Policy'}</span>
            </button>

            <button
              role="tab"
              aria-selected={activeTab === 'terms'}
              onClick={() => handleSelectTab('terms')}
              className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                activeTab === 'terms'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>{isAr ? 'شروط الخدمة' : 'Terms of Service'}</span>
            </button>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-full bg-slate-900 border border-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body with Scroll */}
        <div className="overflow-y-auto space-y-4 text-xs sm:text-sm text-slate-300 leading-relaxed pe-2">
          {activeTab === 'privacy' ? (
            <div className="space-y-4">
              <h3 id="legal-modal-title" className="text-base font-bold text-white">
                {isAr ? 'سياسة الخصوصية وحماية البيانات التعليمية في رتقاء' : 'Rtiqa Privacy & Educational Data Protection Policy'}
              </h3>
              <p className="text-slate-400 text-xs">
                {isAr ? 'آخر تحديث: أكتوبر ٢٠٢٦' : 'Last Updated: October 2026'}
              </p>

              <div className="space-y-3">
                <h4 className="font-bold text-white text-xs sm:text-sm">
                  {isAr ? '١. سياسة رتقاء لخصوصية التعليم' : '1. Educational Privacy Policy'}
                </h4>
                <p>
                  {isAr
                    ? 'تلتزم رتقاء بحماية خصوصية الطلاب والمعلمين والمدارس كسياسة أساسية. نلتزم بعدم بيع أو تأجير أي بيانات شخصية أو سجلات أكاديمية لأطراف ثالثة لأغراض إعلانية أو تجارية.'
                    : 'Rtiqa is committed to protecting student and educator privacy as a core company policy. We do not sell or rent personal academic records to third parties for advertising or commercial marketing.'}
                </p>
              </div>

              <div className="space-y-3">
                <h4 className="font-bold text-white text-xs sm:text-sm">
                  {isAr ? '٢. البيانات المخزنة محلياً على الأجهزة' : '2. Locally Cached Coursework Data'}
                </h4>
                <p>
                  {isAr
                    ? 'ضمن المعمارية المصممة للعمل دون اتصال، تُخزن السجلات الدراسية محلياً على جهاز المستخدم، وتعمل رتقاء على تطبيق ضوابط وصول ملائمة لحماية البيانات التعليمية المخزنة.'
                    : 'As part of our offline-first architectural design, coursework records are cached locally on client devices. Rtiqa designs device-level access controls to safeguard stored educational data.'}
                </p>
              </div>

              <div className="space-y-3">
                <h4 className="font-bold text-white text-xs sm:text-sm">
                  {isAr ? '٣. الذكاء الاصطناعي وخصوصية الاستخدام التعليمي' : '3. AI Interaction & Educational Privacy Policy'}
                </h4>
                <p>
                  {isAr
                    ? 'تتبع رتقاء سياسة ترتكز على حصر توظيف الذكاء الاصطناعي في تقديم الإرشاد السقراطي ومساندة المعلم في تحضير الدروس، مع توجيه الاستفسارات ضمن السياق التعليمي المحدد دون استغلالها في أنشطة تسويقية.'
                    : 'Rtiqa designs its AI interactions solely to deliver Socratic pedagogical guidance and educator lesson-planning support. In accordance with our privacy policy, educational queries are restricted to instructional contexts and are not used for advertising or marketing profiling.'}
                </p>
              </div>

              <div className="space-y-3">
                <h4 className="font-bold text-white text-xs sm:text-sm">
                  {isAr ? '٤. ملكية البيانات المؤسسية' : '4. Institutional Governance & Data Management'}
                </h4>
                <p>
                  {isAr
                    ? 'تتعامل رتقاء مع البيانات الأكاديمية للمؤسسات باعتبارها بيانات تخص المؤسسة وأصحابها المعنيين، وتُحدد آليات الوصول والإدارة والتصدير أو الحذف وفق خصائص الخدمة والاتفاقيات والسياسات المعمول بها.'
                    : 'Rtiqa treats institutional academic data as belonging to the relevant institution and data subjects. Access, management, export, and deletion mechanisms are governed by available service capabilities, applicable policies, and written agreements.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <h3 id="legal-modal-title" className="text-base font-bold text-white">
                {isAr ? 'شروط وأحكام استخدام منصة وخدمات رتقاء' : 'Rtiqa Terms of Service & Institutional Usage'}
              </h3>
              <p className="text-slate-400 text-xs">
                {isAr ? 'آخر تحديث: أكتوبر ٢٠٢٦' : 'Last Updated: October 2026'}
              </p>

              <div className="space-y-3">
                <h4 className="font-bold text-white text-xs sm:text-sm">
                  {isAr ? '١. الاستخدام التعليمي المشروع' : '1. Permitted Educational Use'}
                </h4>
                <p>
                  {isAr
                    ? 'تُقدم خدمات ومنتجات رتقاء لدعم الطلاب والمعلمين والمؤسسات التعليمية في إطار الاستخدام التعليمي والأكاديمي والإداري المشروع، ويُحظر أي استخدام يخالف القوانين أو يضر بسلامة الأنظمة.'
                    : 'Rtiqa software and services are provided for legitimate educational, academic, and school administrative purposes. Misuse that violates applicable laws or impairs system integrity is prohibited.'}
                </p>
              </div>

              <div className="space-y-3">
                <h4 className="font-bold text-white text-xs sm:text-sm">
                  {isAr ? '٢. الملكية الفكرية للمناهج والمحتوى' : '2. Intellectual Property of Curricula & Content'}
                </h4>
                <p>
                  {isAr
                    ? 'تحترم رتقاء حقوق الملكية الفكرية لكافة المناهج والمصادر التعليمية. تتحمل كل مدرسة أو مستخدم مسؤولية التأكد من حقوق وملاءمة المحتوى التعليمي الذي يتم إدارته أو استخدامه عبر المنظومة وفقاً للأنظمة المعمول بها.'
                    : 'Rtiqa respects intellectual property rights across educational curricula and materials. Institutions and educators utilizing the software are responsible for ensuring appropriate rights and compliance for content utilized within the platform.'}
                </p>
              </div>

              <div className="space-y-3">
                <h4 className="font-bold text-white text-xs sm:text-sm">
                  {isAr ? '٣. طبيعة الخدمة والتطوير التقني' : '3. Service Nature & Technical Development'}
                </h4>
                <p>
                  {isAr
                    ? 'تُقدَّم برمجيات وخدمات رتقاء في إطار التطوير الهندسي المستمر. نبذل جهوداً حثيثة لتعزيز استقرار وموثوقية البرمجيات وملاءمتها للبيئات المدرسية، وتخضع شروط التشغيل لمحددات الاتفاقيات المكتوبة.'
                    : 'Rtiqa software and services are provided within the scope of ongoing technical development. We strive to improve reliability and suitability for school environments without absolute operational warranties outside written agreements.'}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-4 border-t border-slate-800 text-end">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
