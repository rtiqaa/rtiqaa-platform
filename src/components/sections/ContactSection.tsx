import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Mail, Send, CheckCircle2, AlertTriangle, Globe2, Building, Loader2 } from 'lucide-react';

export const ContactSection: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    subject: '',
    organizationType: 'Individual',
    message: ''
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    // Client Validation
    if (!formData.name.trim() || formData.name.trim().length < 2) {
      setErrorMessage(isAr ? 'يرجى إدخال اسم صحيح' : 'Please enter a valid name');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!formData.email.trim() || !emailRegex.test(formData.email.trim())) {
      setErrorMessage(isAr ? 'يرجى إدخال بريد إلكتروني صحيح' : 'Please enter a valid email address');
      return;
    }

    if (!formData.message.trim() || formData.message.trim().length < 10) {
      setErrorMessage(isAr ? 'نص الرسالة يجب ألا يقل عن ١٠ أحرف' : 'Message must be at least 10 characters long');
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });

      const data = await response.json().catch(() => null);

      if (response.ok) {
        setSuccessMessage((isAr ? data?.messageAr : data?.messageEn) || (isAr ? 'تم إرسال رسالتك بنجاح.' : 'Your message was sent successfully.'));
        setFormData({
          name: '',
          email: '',
          subject: '',
          organizationType: 'Individual',
          message: ''
        });
      } else {
        setErrorMessage((isAr ? data?.error : data?.errorEn) || (isAr ? 'حدث خطأ أثناء الإرسال' : 'Failed to send message'));
      }
    } catch (err) {
      setErrorMessage(
        isAr
          ? 'تعذر الاتصال بالخادم، يرجى التحقق من اتصالك والمحاولة لاحقاً'
          : 'Unable to reach the server. Please check your connection and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section id="contact" className="py-12 md:py-20 bg-[#02050E] relative border-t border-slate-800/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-8 md:mb-12 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
            <Mail className="w-3.5 h-3.5" />
            <span>{isAr ? 'تواصل معنا' : 'Get in Touch'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                يسعدنا دائماً <span className="text-gradient-emerald">التواصل معكم والإجابة عن استفساراتكم</span>
              </>
            ) : (
              <>
                We Are Here to Listen <span className="text-gradient-emerald">& Support Your Vision</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'نرحب باستفسارات المتعلمين المستقلين والمعلمين والأسر والمدارس والجامعات والمؤسسات والشركاء من مختلف أنحاء العالم.'
              : 'We welcome inquiries from independent learners, educators, families, schools, universities, training organizations, and partners worldwide.'}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start max-w-6xl mx-auto">
          {/* Contact Details Column */}
          <div className="lg:col-span-5 space-y-6">
            <div className="p-5 sm:p-8 rounded-3xl bg-slate-900/60 border border-slate-800/80 space-y-6">
              <h3 className="text-xl font-bold text-white">
                {isAr ? 'قنوات التواصل المباشرة' : 'Direct Inquiries'}
              </h3>

              <div className="space-y-4 text-sm text-slate-300">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/10 flex items-center justify-center shrink-0 border border-emerald-500/20">
                    <Mail className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <span className="text-xs text-slate-400 block font-medium">
                      {isAr ? 'البريد الإلكتروني الموحد:' : 'General & Institutional Inquiries:'}
                    </span>
                    <a
                      href="mailto:info@rtiqa.com"
                      className="text-white hover:text-emerald-400 font-semibold transition-colors focus:outline-none focus:ring-1 focus:ring-emerald-400 rounded"
                    >
                      info@rtiqa.com
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/10 flex items-center justify-center shrink-0 border border-cyan-500/20">
                    <Building className="w-5 h-5 text-cyan-400" />
                  </div>
                  <div>
                    <span className="text-xs text-slate-400 block font-medium">
                      {isAr ? 'جلسات الاستكشاف والبرامج التجريبية:' : 'Exploratory & Pilot Discussions:'}
                    </span>
                    <span className="text-white font-medium text-xs sm:text-sm">
                      {isAr ? 'متاحة للمدارس والمؤسسات عبر حجز موعد تعريفي' : 'Open for schools and institutions via demo request'}
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/10 flex items-center justify-center shrink-0 border border-indigo-500/20">
                    <Globe2 className="w-5 h-5 text-indigo-400" />
                  </div>
                  <div>
                    <span className="text-xs text-slate-400 block font-medium">
                      {isAr ? 'نطاق عمل رتقاء:' : 'Global Scope:'}
                    </span>
                    <span className="text-white font-medium text-xs sm:text-sm">
                      {isAr ? 'رتقاء مشروع عالمي يطور حلولًا تعليمية للأفراد والمؤسسات في مختلف الأسواق' : 'Al Dhale\'e, Yemen — Originated from educational realities in Yemen, built for schools across diverse markets'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs text-slate-400 leading-relaxed">
                {isAr
                  ? 'سيراجع فريق رتقاء استفسارك ويتواصل معك وفقاً لطبيعته.'
                  : 'The Rtiqa team will review your inquiry and follow up accordingly.'}
              </div>
            </div>
          </div>

          {/* Interactive Form Column */}
          <div className="lg:col-span-7">
            <div className="p-5 sm:p-8 rounded-3xl bg-slate-900/80 border border-slate-800/90 shadow-2xl space-y-6">
              <h3 className="text-xl font-bold text-white">
                {isAr ? 'أرسل لنا رسالة' : 'Send a Message'}
              </h3>

              {successMessage && (
                <div
                  className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs sm:text-sm flex items-start gap-3"
                  role="status"
                  aria-live="polite"
                >
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{successMessage}</span>
                </div>
              )}

              {errorMessage && (
                <div
                  className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs sm:text-sm flex items-start gap-3"
                  role="alert"
                >
                  <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Name */}
                  <div className="space-y-1.5">
                    <label htmlFor="contact-name" className="text-xs font-semibold text-slate-300 block">
                      {isAr ? 'الاسم الكريم *' : 'Full Name *'}
                    </label>
                    <input
                      id="contact-name"
                      type="text"
                      required
                      maxLength={100}
                      value={formData.name}
                      onChange={e => setFormData({ ...formData, name: e.target.value })}
                      placeholder={isAr ? 'مثال: محمد أحمد' : 'e.g. Sarah Jenkins'}
                      className="w-full px-4 py-3 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500"
                    />
                  </div>

                  {/* Email */}
                  <div className="space-y-1.5">
                    <label htmlFor="contact-email" className="text-xs font-semibold text-slate-300 block">
                      {isAr ? 'البريد الإلكتروني *' : 'Email Address *'}
                    </label>
                    <input
                      id="contact-email"
                      type="email"
                      required
                      maxLength={150}
                      value={formData.email}
                      onChange={e => setFormData({ ...formData, email: e.target.value })}
                      placeholder="name@example.com"
                      className="w-full px-4 py-3 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Organization Type */}
                  <div className="space-y-1.5">
                    <label htmlFor="contact-org" className="text-xs font-semibold text-slate-300 block">
                      {isAr ? 'صفة الجهة / المستفيد' : 'Organization Type'}
                    </label>
                    <select
                      id="contact-org"
                      value={formData.organizationType}
                      onChange={e => setFormData({ ...formData, organizationType: e.target.value })}
                      className="w-full px-4 py-3 rounded-xl bg-slate-950/80 border border-slate-800 text-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500"
                    >
                      <option value="Individual">{isAr ? 'متعلم مستقل / فرد' : 'Independent Learner / Individual'}</option>
                      <option value="School">{isAr ? 'مدرسة (حكومية أو أهلية)' : 'School (K-12)'}</option>
                      <option value="University">{isAr ? 'جامعة / معهد' : 'University / Institute'}</option>
                      <option value="Company">{isAr ? 'شركة / جهة تدريب' : 'Company / Training Organization'}</option>
                      <option value="Institution">{isAr ? 'مؤسسة أو جهة تعليمية' : 'Educational Institution / Authority'}</option>
                      <option value="Foundation">{isAr ? 'مبادرة أو برنامج تنموي' : 'Educational Foundation / Initiative'}</option>
                      <option value="Educator">{isAr ? 'معلم / باحث تربوي' : 'Educator / Researcher'}</option>
                      <option value="Other">{isAr ? 'أخرى' : 'Other'}</option>
                    </select>
                  </div>

                  {/* Subject */}
                  <div className="space-y-1.5">
                    <label htmlFor="contact-subject" className="text-xs font-semibold text-slate-300 block">
                      {isAr ? 'الموضوع' : 'Subject'}
                    </label>
                    <input
                      id="contact-subject"
                      type="text"
                      maxLength={200}
                      value={formData.subject}
                      onChange={e => setFormData({ ...formData, subject: e.target.value })}
                      placeholder={isAr ? 'طلب عرض توضيحي، شراكة، استفسار...' : 'Demo request, partnership, inquiry...'}
                      className="w-full px-4 py-3 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500"
                    />
                  </div>
                </div>

                {/* Message */}
                <div className="space-y-1.5">
                  <label htmlFor="contact-message" className="text-xs font-semibold text-slate-300 block">
                    {isAr ? 'نص الرسالة *' : 'Message *'}
                  </label>
                  <textarea
                    id="contact-message"
                    required
                    rows={4}
                    maxLength={3000}
                    value={formData.message}
                    onChange={e => setFormData({ ...formData, message: e.target.value })}
                    placeholder={
                      isAr
                        ? 'يرجى كتابة تفاصيل استفسارك أو احتياجاتك التعليمية...'
                        : 'Please describe your inquiry or learning needs...'
                    }
                    className="w-full px-4 py-3 rounded-xl bg-slate-950/80 border border-slate-800 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 resize-none"
                  />
                </div>

                {/* Submit Button */}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-xl bg-gradient-to-r from-emerald-400 to-emerald-500 hover:from-emerald-300 hover:to-emerald-400 text-black font-bold text-sm shadow-xl shadow-emerald-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-emerald-400"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{isAr ? 'جاري الإرسال...' : 'Sending Message...'}</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>{isAr ? 'إرسال الرسالة الآن' : 'Send Message'}</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
