import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import { Home, Compass, ArrowLeft, ArrowRight } from 'lucide-react';

interface NotFoundProps {
  onGoHome: () => void;
}

export const NotFound: React.FC<NotFoundProps> = ({ onGoHome }) => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#030712] text-white p-6 relative">
      <div className="text-center max-w-md space-y-6">
        <div className="w-20 h-20 rounded-3xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center">
          <Compass className="w-10 h-10 animate-spin-slow" />
        </div>

        <div className="space-y-2">
          <h1 className="text-5xl sm:text-6xl font-black text-emerald-400 font-mono">404</h1>
          <h2 className="text-xl sm:text-2xl font-bold">
            {isAr ? 'الصفحة غير موجودة' : 'Page Not Found'}
          </h2>
          <p className="text-slate-400 text-sm leading-relaxed">
            {isAr
              ? 'عذراً، الرابط الذي تحاول الوصول إليه غير موجود أو تم نقله. يمكنك العودة إلى الصفحة الرئيسية للموقع التعريفي لشركة رتقاء.'
              : 'The page you are looking for does not exist or may have been moved. Return to the Rtiqa home portal.'}
          </p>
        </div>

        <div>
          <button
            onClick={onGoHome}
            className="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm inline-flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-all"
          >
            <Home className="w-4 h-4" />
            <span>{isAr ? 'العودة إلى الصفحة الرئيسية' : 'Back to Home'}</span>
            {isRtl ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
};
