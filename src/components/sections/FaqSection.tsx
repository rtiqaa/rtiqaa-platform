import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { faqsData } from '../../data/translations';
import { HelpCircle, ChevronDown } from 'lucide-react';

export const FaqSection: React.FC = () => {
  const { language } = useLanguage();
  const isAr = language === 'ar';
  const [openFaqId, setOpenFaqId] = useState<string | null>(faqsData[0].id);

  const toggleFaq = (id: string) => {
    setOpenFaqId(prev => (prev === id ? null : id));
  };

  return (
    <section id="faq" className="py-12 md:py-20 bg-[#030712] relative border-t border-slate-800/80">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-8 md:mb-12 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold">
            <HelpCircle className="w-3.5 h-3.5" />
            <span>{isAr ? 'إجابات واضحة' : 'Frequently Asked Questions'}</span>
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? (
              <>
                الأسئلة الأكثر شيوعاً عن <span className="text-gradient-emerald">رتقاء وحلولها</span>
              </>
            ) : (
              <>
                Common Questions About <span className="text-gradient-emerald">Rtiqa & Our Technology</span>
              </>
            )}
          </h2>

          <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
            {isAr
              ? 'كل ما تود معرفته حول آليات عمل المنصة، متطلبات التشغيل، وأهدافنا للمستقبل.'
              : 'Clear, transparent answers about our operational model, technical architecture, and vision.'}
          </p>
        </div>

        {/* Accordions */}
        <div className="space-y-4">
          {faqsData.map(faq => {
            const isOpen = openFaqId === faq.id;
            return (
              <div
                key={faq.id}
                className={`rounded-2xl border transition-all overflow-hidden ${
                  isOpen
                    ? 'bg-slate-900/90 border-emerald-500/40 shadow-lg'
                    : 'bg-slate-900/40 border-slate-800/80 hover:border-slate-700'
                }`}
              >
                <button
                  onClick={() => toggleFaq(faq.id)}
                  id={`faq-btn-${faq.id}`}
                  className="w-full p-4 sm:p-6 text-start flex items-center justify-between gap-4 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  aria-expanded={isOpen}
                  aria-controls={`faq-answer-${faq.id}`}
                >
                  <span className="font-bold text-white text-sm sm:text-base">
                    {isAr ? faq.questionAr : faq.questionEn}
                  </span>
                  <div
                    className={`w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 bg-emerald-500/20 text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    <ChevronDown className="w-4 h-4" />
                  </div>
                </button>

                <div
                  id={`faq-answer-${faq.id}`}
                  role="region"
                  aria-labelledby={`faq-btn-${faq.id}`}
                  hidden={!isOpen}
                  className="px-6 pb-6 pt-1 text-slate-300 text-xs sm:text-sm leading-relaxed border-t border-slate-800/50 mt-1"
                >
                  {isAr ? faq.answerAr : faq.answerEn}
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-6 text-center">
          <p className="text-sm text-slate-300">
            {isAr ? 'لم تجد إجابة لسؤالك؟ يمكنك التواصل معنا دون مشاركة معلومات حساسة.' : 'Still have questions? Contact us without sharing sensitive information.'}
          </p>
          <a href="#contact" className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-500/50 px-5 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">
            {isAr ? 'انتقل إلى نموذج التواصل' : 'Go to Contact Form'}
          </a>
        </div>
      </div>
    </section>
  );
};
