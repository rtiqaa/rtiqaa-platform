import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Mail, Shield, FileText, Globe, Heart, ArrowUp, LogIn } from 'lucide-react';

interface FooterProps {
  onOpenPrivacy: () => void;
  onOpenTerms: () => void;
  onNavigateToPlatform?: () => void;
}

export const Footer: React.FC<FooterProps> = ({ onOpenPrivacy, onOpenTerms, onNavigateToPlatform }) => {
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="bg-[#02050E] border-t border-slate-800 text-slate-400 text-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 md:pt-16 pb-8 md:pb-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-10 lg:gap-8 mb-12">
          {/* Brand & Story */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-500 p-0.5 shadow-md">
                <div className="w-full h-full bg-[#030712] rounded-[10px] flex items-center justify-center">
                  <span className="font-black text-lg text-emerald-400">R</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-xl text-white">Rtiqa</span>
                <span className="text-emerald-400 font-bold text-base">رتقاء</span>
              </div>
            </div>

            <p className="text-slate-400 text-xs sm:text-sm leading-relaxed max-w-sm">
              {isAr
                ? 'رتقاء منظومة تقنية وتعليمية عالمية تعمل على تطوير حلول تدعم التعلم المستقل، وتمكّن المعلمين، وتساند المؤسسات التعليمية والتدريبية.'
                : 'Rtiqa is a global education technology initiative developing tools for independent learning, empowering educators, and supporting educational and training institutions.'}
            </p>

            <div className="flex items-center gap-2 text-xs text-emerald-400/90 font-medium">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>{isAr ? 'برمجيات تعليمية ذكية ومرنة' : 'Intelligent & resilient education technology'}</span>
            </div>
          </div>

          {/* Quick Links */}
          <div>
            <h4 className="text-white font-bold text-xs uppercase tracking-wider mb-4">
              {isAr ? 'عن الشركة والحلول' : 'Company & Solutions'}
            </h4>
            <ul className="space-y-2.5 text-xs sm:text-sm">
              <li>
                <a href="#about" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'من نحن ورؤيتنا' : 'About Us & Vision'}
                </a>
              </li>
              <li>
                <a href="#problem" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'المشكلة التعليمية' : 'The Challenge'}
                </a>
              </li>
              <li>
                <a href="#solutions" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'حلول رتقاء' : 'Rtiqa Solutions'}
                </a>
              </li>
              <li>
                <a href="#offline" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'التعلم دون اتصال' : 'Offline-First Tech'}
                </a>
              </li>
              <li>
                <a href="#ai" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'الذكاء الاصطناعي التربوي' : 'Pedagogical AI'}
                </a>
              </li>
            </ul>
          </div>

          {/* Beneficiaries & Partnerships */}
          <div>
            <h4 className="text-white font-bold text-xs uppercase tracking-wider mb-4">
              {isAr ? 'الفئات والتعاون' : 'Ecosystem & Access'}
            </h4>
            <ul className="space-y-2.5 text-xs sm:text-sm">
              <li>
                <a
                  href="/platform"
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0 && onNavigateToPlatform) {
                      e.preventDefault();
                      onNavigateToPlatform();
                    }
                  }}
                  className="hover:text-emerald-400 text-emerald-400/90 font-medium transition-colors flex items-center gap-1.5"
                >
                  <LogIn className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{isAr ? 'تسجيل الدخول إلى المنصة' : 'Platform Login'}</span>
                </a>
              </li>
              <li>
                <a href="#individual-learning" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'التعلم المستقل' : 'Independent Learning'}
                </a>
              </li>
              <li>
                <a href="#institutions" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'حلول المؤسسات' : 'Institutional Solutions'}
                </a>
              </li>
              <li>
                <a href="#beneficiaries" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'للمتعلمين والمعلمين' : 'Learners & Educators'}
                </a>
              </li>
              <li>
                <a href="#beneficiaries" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'للمدارس والمؤسسات' : 'Schools & Institutions'}
                </a>
              </li>
              <li>
                <a href="#partners" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'التعاون المؤسسي' : 'Collaboration Inquiries'}
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-emerald-400 transition-colors">
                  {isAr ? 'الأسئلة الشائعة' : 'FAQ'}
                </a>
              </li>
            </ul>
          </div>

          {/* Legal & Inquiries */}
          <div>
            <h4 className="text-white font-bold text-xs uppercase tracking-wider mb-4">
              {isAr ? 'الخصوصية والتواصل' : 'Legal & Contact'}
            </h4>
            <ul className="space-y-2.5 text-xs sm:text-sm">
              <li>
                <a
                  href="/privacy"
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                      e.preventDefault();
                      onOpenPrivacy();
                    }
                  }}
                  className="hover:text-emerald-400 transition-colors flex items-center gap-1.5 text-left"
                >
                  <Shield className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>{isAr ? 'سياسة الخصوصية' : 'Privacy Policy'}</span>
                </a>
              </li>
              <li>
                <a
                  href="/terms"
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                      e.preventDefault();
                      onOpenTerms();
                    }
                  }}
                  className="hover:text-emerald-400 transition-colors flex items-center gap-1.5 text-left"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>{isAr ? 'شروط الخدمة' : 'Terms of Service'}</span>
                </a>
              </li>
              <li className="pt-2">
                <a
                  href="mailto:info@rtiqa.com"
                  className="text-emerald-400 hover:text-emerald-300 transition-colors flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>info@rtiqa.com</span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-1 text-slate-400">
            <span>© {new Date().getFullYear()} Rtiqa (رتقاء). {isAr ? 'جميع الحقوق محفوظة.' : 'All rights reserved.'}</span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <nav aria-label={isAr ? 'صفحات اللغات' : 'Language pages'} className="flex items-center gap-3">
              <a href="/ar/" lang="ar" className="hover:text-emerald-400">العربية</a>
              <a href="/en/" lang="en" className="hover:text-emerald-400">English</a>
            </nav>
            <span className="text-slate-400">
              {isAr ? 'التعلّم يستمر — أينما كان.' : 'Learning keeps moving — anywhere.'}
            </span>
            <button
              onClick={scrollToTop}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition-colors border border-slate-800"
              title={isAr ? 'العودة للأعلى' : 'Scroll to top'}
              aria-label="Scroll to top"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
};
