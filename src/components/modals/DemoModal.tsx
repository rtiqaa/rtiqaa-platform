import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { X, Sparkles, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';

interface DemoModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DemoModal: React.FC<DemoModalProps> = ({ isOpen, onClose }) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    institution: '',
    role: '',
    country: '',
    notes: ''
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const modalRef = React.useRef<HTMLDivElement>(null);
  const previouslyFocusedElementRef = React.useRef<HTMLElement | null>(null);

  // Manage focus, Escape key & background scroll
  useEffect(() => {
    if (!isOpen) return;

    previouslyFocusedElementRef.current = document.activeElement as HTMLElement | null;

    // Focus first interactive element or modal on open
    const focusTimer = setTimeout(() => {
      if (modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!formData.name.trim() || formData.name.trim().length < 2) {
      setErrorMessage(isAr ? 'يرجى إدخال اسم صحيح' : 'Please enter a valid full name');
      return;
    }

    if (!formData.email.trim() || !emailRegex.test(formData.email.trim())) {
      setErrorMessage(isAr ? 'يرجى إدخال بريد إلكتروني صحيح' : 'Please enter a valid email address');
      return;
    }

    if (!formData.institution.trim() || formData.institution.trim().length < 2) {
      setErrorMessage(isAr ? 'يرجى إدخال اسم المؤسسة أو الجهة' : 'Please enter your institution or organization name');
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch('/api/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });

      if (response.ok) {
        setSuccess(true);
      } else {
        const data = await response.json().catch(() => null);
        setErrorMessage((isAr ? data?.error : data?.errorEn) || (isAr ? 'حدث خطأ أثناء معالجة الطلب' : 'Failed to submit request'));
      }
    } catch (err) {
      setErrorMessage(
        isAr ? 'تعذر الاتصال بالخادم، يرجى المحاولة لاحقاً' : 'Connection failed. Please try again later.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-modal-title"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="relative w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain p-5 sm:p-8 rounded-3xl bg-[#0B132B] border border-slate-700/80 shadow-2xl focus:outline-none"
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-5 end-5 p-2 text-slate-400 hover:text-white rounded-full bg-slate-900/80 border border-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          aria-label={isAr ? 'إغلاق' : 'Close'}
        >
          <X className="w-5 h-5" />
        </button>

        {success ? (
          <div className="text-center py-8 space-y-4" role="status" aria-live="polite">
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 id="demo-modal-title" className="text-xl font-bold text-white">
              {isAr ? 'تم استلام طلبكم بنجاح' : 'Demo Request Received'}
            </h3>
            <p className="text-slate-300 text-sm leading-relaxed max-w-sm mx-auto">
              {isAr
                ? 'شكراً لاهتمامكم برتقاء. سيراجع الفريق استفساركم ويتواصل معكم بشأن جلسة تعريفية واحتياجات مؤسستكم.'
                : 'Thank you for your interest in Rtiqa. Our team will review your inquiry and follow up about an introductory session and your organization’s needs.'}
            </p>
            <div className="pt-4">
              <button
                onClick={() => {
                  setSuccess(false);
                  onClose();
                }}
                className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm"
              >
                {isAr ? 'إغلاق النافذة' : 'Close'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-xs font-semibold mb-2">
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isAr ? 'جلسة تعريفية مؤسسية' : 'Institutional Walk-through'}</span>
              </div>
              <h3 id="demo-modal-title" className="text-xl sm:text-2xl font-bold text-white">
                {isAr ? 'طلب عرض توضيحي' : 'Request a Demo'}
              </h3>
              <p className="text-slate-400 text-xs sm:text-sm">
                {isAr
                  ? 'استكشف حلول رتقاء التعليمية للمؤسسات والمدارس والجامعات وجهات التدريب، وناقش احتياجات مؤسستك مع الفريق.'
                  : 'Explore Rtiqa solutions for schools, universities, and training organizations, and discuss your institution’s needs.'}
              </p>
            </div>

            {errorMessage && (
              <div
                className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2"
                role="alert"
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-start">
              <div>
                <label htmlFor="demo-name" className="text-xs font-semibold text-slate-300 block mb-1">
                  {isAr ? 'الاسم الكريم *' : 'Full Name *'}
                </label>
                <input
                  id="demo-name"
                  type="text"
                  required
                  maxLength={100}
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  placeholder={isAr ? 'الاسم الثلاثي' : 'Full Name'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="demo-email" className="text-xs font-semibold text-slate-300 block mb-1">
                    {isAr ? 'البريد الإلكتروني *' : 'Email Address *'}
                  </label>
                  <input
                    id="demo-email"
                    type="email"
                    required
                    maxLength={150}
                    value={formData.email}
                    onChange={e => setFormData({ ...formData, email: e.target.value })}
                    placeholder="name@school.edu"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  />
                </div>

                <div>
                  <label htmlFor="demo-institution" className="text-xs font-semibold text-slate-300 block mb-1">
                    {isAr ? 'اسم المؤسسة / الجهة *' : 'Institution / Organization *'}
                  </label>
                  <input
                    id="demo-institution"
                    type="text"
                    required
                    maxLength={150}
                    value={formData.institution}
                    onChange={e => setFormData({ ...formData, institution: e.target.value })}
                    placeholder={isAr ? 'اسم المدرسة أو الجامعة أو المؤسسة' : 'School, university, or organization'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="demo-role" className="text-xs font-semibold text-slate-300 block mb-1">
                    {isAr ? 'المنصب / الصفة' : 'Role / Title'}
                  </label>
                  <input
                    id="demo-role"
                    type="text"
                    maxLength={100}
                    value={formData.role}
                    onChange={e => setFormData({ ...formData, role: e.target.value })}
                    placeholder={isAr ? 'مدير، معلم، مسؤول تدريب...' : 'Director, Educator, Training Lead...'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  />
                </div>

                <div>
                  <label htmlFor="demo-country" className="text-xs font-semibold text-slate-300 block mb-1">
                    {isAr ? 'الدولة / المنطقة' : 'Country / Region'}
                  </label>
                  <input
                    id="demo-country"
                    type="text"
                    maxLength={100}
                    value={formData.country}
                    onChange={e => setFormData({ ...formData, country: e.target.value })}
                    placeholder={isAr ? 'الدولة / المدينة' : 'e.g. Country / City'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="demo-notes" className="text-xs font-semibold text-slate-300 block mb-1">
                  {isAr ? 'تفاصيل احتياجات المؤسسة' : 'Institutional Needs and Questions'}
                </label>
                <textarea
                  id="demo-notes"
                  rows={2}
                  maxLength={1000}
                  value={formData.notes}
                  onChange={e => setFormData({ ...formData, notes: e.target.value })}
                  placeholder={
                    isAr
                      ? 'الفئات المستفيدة، الحلول المطلوبة، أو أي استفسار...'
                      : 'Audience, desired solutions, or questions...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-400 to-emerald-500 hover:from-emerald-300 hover:to-emerald-400 text-black font-bold text-sm shadow-xl shadow-emerald-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{isAr ? 'جاري الإرسال...' : 'Submitting Request...'}</span>
                  </>
                ) : (
                  <span>{isAr ? 'طلب عرض توضيحي' : 'Request a Demo'}</span>
                )}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};