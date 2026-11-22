import React from 'react';
import { GoogleAuthButton } from './auth/GoogleAuthButton';
import { PhoneOtpLoginForm } from './auth/PhoneOtpLoginForm';
import { RegisterUserForm } from './auth/RegisterUserForm';
import { AlertCircle, ArrowRight, Building2, GraduationCap, Info, Lock, Mail, Send, ShieldCheck, Sparkles, UserCheck, type LucideIcon } from 'lucide-react';

export const LoginBrand = () => (
  <div className="text-center space-y-1.5">
    <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 p-0.5 shadow-xl shadow-emerald-500/20 mb-1">
      <span className="font-black text-slate-950 text-xl">R</span>
    </div>
    <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
      رتقاء — هويتك التعليمية
    </h2>
    <p className="text-xs text-slate-400 max-w-md mx-auto">
      حساب واحد للتعلم والعمل والانضمام إلى المؤسسات التعليمية
    </p>
  </div>
);

export const LoginInvitationAction = ({ onClick }: { onClick: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    className="min-h-11 py-2 px-2 rounded-xl text-slate-400 hover:text-slate-200 transition text-center flex items-center justify-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
  >
    <Send className="w-3 h-3" />
    قبول دعوة
  </button>
);

interface PasswordSignInFormProps {
  identifier: string;
  password: string;
  error: string | null;
  isLoading: boolean;
  onIdentifierChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onForgotPassword: () => void;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
}

export const PasswordSignInForm = ({ identifier, password, error, isLoading,
  onIdentifierChange, onPasswordChange, onForgotPassword, onSubmit }: PasswordSignInFormProps) => (
  <form onSubmit={onSubmit} className="space-y-3.5 text-xs">
    <div>
      <label htmlFor="login-identifier" className="block font-semibold text-slate-300 mb-1.5">البريد الإلكتروني أو رقم الهاتف:</label>
      <div className="relative">
        <input
          type="text"
          id="login-identifier"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          dir="ltr"
          aria-describedby="login-identifier-help"
          required
          value={identifier}
          onChange={(e) => {
            onIdentifierChange(e.target.value);
          }}
          placeholder="name@example.com"
          className="w-full min-h-11 pl-4 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
        />
        <Mail className="w-4 h-4 text-slate-500 absolute right-3 top-3" />
      </div>
      <p id="login-identifier-help" className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
        استخدم بريدك الإلكتروني أو رقم هاتفك كاملًا مع رمز دولتك.
      </p>
    </div>

    <div>
      <div className="flex items-center justify-between mb-1.5">
        <label htmlFor="login-password" className="font-semibold text-slate-300">كلمة المرور:</label>
        <button
          type="button"
          onClick={onForgotPassword}
          className="min-h-11 px-1 text-[11px] text-emerald-400 hover:underline"
        >
          نسيت كلمة المرور؟
        </button>
      </div>
      <div className="relative">
        <input
          type="password"
          id="login-password"
          autoComplete="current-password"
          required
          aria-describedby={error ? 'password-login-help password-login-error' : 'password-login-help'}
          value={password}
          onChange={(e) => {
            onPasswordChange(e.target.value);
          }}
          placeholder="••••••••"
          className="w-full min-h-11 pl-4 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 placeholder-slate-600 focus:border-emerald-500 focus:outline-none font-mono"
        />
        <Lock className="w-4 h-4 text-slate-500 absolute right-3 top-3" />
      </div>
    </div>

    <p id="password-login-help" className="text-[11px] leading-relaxed text-slate-400">
      لحسابات Google، اختر «المتابعة باستخدام Google». كلمة مرور Google لا تُستخدم مباشرةً هنا. لاستعادة الدخول أو إعداد كلمة مرور، اختر «نسيت كلمة المرور؟».
    </p>

    {error && (
      <div id="password-login-error" role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>{error}</span>
      </div>
    )}

    <button
      type="submit"
      disabled={isLoading}
      className="w-full min-h-11 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 disabled:opacity-50"
    >
      {isLoading ? 'جاري التحقق...' : 'تسجيل الدخول'}
      <ArrowRight className="w-3.5 h-3.5" />
    </button>
  </form>
);

interface LoginDemoPersonaProps {
  disabled: boolean;
  onClick: () => void;
  roleLabel: string;
  name: string;
  icon: LucideIcon;
  className: string;
  labelClassName: string;
  iconClassName: string;
}

const LoginDemoPersona = ({ disabled, onClick, roleLabel, name,
  icon: Icon, className, labelClassName, iconClassName }: LoginDemoPersonaProps) => (
  <button type="button" disabled={disabled} onClick={onClick} className={className}>
    <div className="flex items-center justify-between mb-0.5">
      <span className={labelClassName}>{roleLabel}</span>
      <Icon className={iconClassName} />
    </div>
    <span className="text-[10px] text-slate-400 block truncate">{name}</span>
  </button>
);

export const LoginDestinationNotice = ({ intendedPath }: { intendedPath: string }) => (
  <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/30 text-blue-300 text-xs flex items-center gap-2">
    <Info className="w-4 h-4 shrink-0 text-blue-400" />
    <span>يرجى تسجيل الدخول للوصول إلى الوجهة المطلوبة: <code className="bg-blue-950/60 px-1.5 py-0.5 rounded text-[11px] font-mono text-blue-200">{intendedPath}</code></span>
  </div>
);

export const LoginGoogleOption = () => (
  <div className="space-y-2">
    <GoogleAuthButton />
    <div className="flex items-center gap-3 my-2">
      <div className="h-[1px] flex-1 bg-slate-800" />
      <span className="text-[11px] text-slate-400 font-medium">أو بالبريد الإلكتروني / الهاتف</span>
      <div className="h-[1px] flex-1 bg-slate-800" />
    </div>
  </div>
);

interface LoginDemoSectionProps {
  isLoading: boolean;
  selectedTenant: string;
  onTenantChange: (slug: string) => void;
  onDemoSwitch: (role: 'admin' | 'teacher' | 'student') => void;
}

export const LoginDemoSection = ({ isLoading, selectedTenant, onTenantChange, onDemoSwitch }: LoginDemoSectionProps) => (
  <div className="pt-3 border-t border-slate-800/80 space-y-3">
    {/* Demo tenant selection is available only outside production. */}
    {process.env.NODE_ENV !== 'production' && (
      <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
        <span className="text-slate-400 flex items-center gap-1.5">
          <Building2 className="w-4 h-4 text-emerald-400" />
          المدرسة المستهدفة:
        </span>
        <select
          value={selectedTenant}
          onChange={(e) => onTenantChange(e.target.value)}
          className="bg-slate-900 border border-slate-700 text-slate-200 rounded-xl px-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
        >
          <option value="horizon">مدارس الأفق الذكية (Horizon Smart Schools)</option>
          <option value="elite">أكاديمية النخبة الدولية (Elite Academy)</option>
        </select>
      </div>
    )}

    {/* Persona Demos for Evaluation */}
    {process.env.NODE_ENV !== 'production' && (
      <div className="space-y-2">
        <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1">
          <Sparkles className="w-3.5 h-3.5" />
          حسابات تجريبية سريعة للتقييم:
        </span>
        <div className="grid grid-cols-3 gap-2">
          <LoginDemoPersona
            disabled={isLoading}
            onClick={() => onDemoSwitch('admin')}
            roleLabel="مدير مدرسة"
            name="د. خالد المنصور"
            icon={ShieldCheck}
            className="p-2.5 rounded-xl bg-slate-950/70 border border-emerald-500/30 hover:border-emerald-400 hover:bg-emerald-500/10 text-start transition"
            labelClassName="font-bold text-[11px] text-emerald-300"
            iconClassName="w-3.5 h-3.5 text-emerald-400"
          />

          <LoginDemoPersona
            disabled={isLoading}
            onClick={() => onDemoSwitch('teacher')}
            roleLabel="معلم"
            name="أ. سارة الرويلي"
            icon={UserCheck}
            className="p-2.5 rounded-xl bg-slate-950/70 border border-blue-500/30 hover:border-blue-400 hover:bg-blue-500/10 text-start transition"
            labelClassName="font-bold text-[11px] text-blue-300"
            iconClassName="w-3.5 h-3.5 text-blue-400"
          />

          <LoginDemoPersona
            disabled={isLoading}
            onClick={() => onDemoSwitch('student')}
            roleLabel="طالب"
            name="عمر السعيد"
            icon={GraduationCap}
            className="p-2.5 rounded-xl bg-slate-950/70 border border-amber-500/30 hover:border-amber-400 hover:bg-amber-500/10 text-start transition"
            labelClassName="font-bold text-[11px] text-amber-300"
            iconClassName="w-3.5 h-3.5 text-amber-400"
          />
        </div>
      </div>
    )}
  </div>
);

export type LoginMethod = 'PASSWORD' | 'OTP' | 'REGISTER';

interface LoginMethodOptionsProps {
  activeTab: LoginMethod;
  onSelectMethod: (method: LoginMethod) => void;
  onAcceptInvite: () => void;
}

export const LoginMethodOptions = ({ activeTab, onSelectMethod, onAcceptInvite }: LoginMethodOptionsProps) => (
  <div role="group" aria-label="خيارات الدخول وإنشاء الحساب" className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1.5 rounded-2xl bg-slate-950 border border-slate-800 text-xs font-bold">
    <button
      type="button"
      onClick={() => onSelectMethod('PASSWORD')}
      aria-pressed={activeTab === 'PASSWORD'}
      className={`min-h-11 py-2 px-2 rounded-xl transition text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 ${
        activeTab === 'PASSWORD'
          ? 'bg-emerald-500 text-slate-950 shadow font-extrabold'
          : 'text-slate-400 hover:text-slate-200'
      }`}
    >
      كلمة المرور
    </button>
    <button
      type="button"
      onClick={() => onSelectMethod('OTP')}
      aria-pressed={activeTab === 'OTP'}
      className={`min-h-11 py-2 px-2 rounded-xl transition text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 ${
        activeTab === 'OTP'
          ? 'bg-emerald-500 text-slate-950 shadow font-extrabold'
          : 'text-slate-400 hover:text-slate-200'
      }`}
    >
      رمز الجوال
    </button>
    <button
      type="button"
      onClick={() => onSelectMethod('REGISTER')}
      aria-pressed={activeTab === 'REGISTER'}
      className={`min-h-11 py-2 px-2 rounded-xl transition text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 ${
        activeTab === 'REGISTER'
          ? 'bg-emerald-500 text-slate-950 shadow font-extrabold'
          : 'text-slate-400 hover:text-slate-200'
      }`}
    >
      إنشاء حساب
    </button>
    <LoginInvitationAction onClick={onAcceptInvite} />
  </div>
);

export const PasswordLoginPanel = (props: PasswordSignInFormProps) => (
  <div className="space-y-4">
    <LoginGoogleOption />
    <PasswordSignInForm {...props} />
  </div>
);

export const LoginBackAction = ({ onClick }: { onClick: () => void }) => (
  <div className="pt-2 border-t border-slate-800/80 text-center">
    <button
      type="button"
      onClick={onClick}
      className="text-xs text-slate-400 hover:text-emerald-400 transition"
    >
      ← العودة للموقع التعريفي العام (rtiqa.com)
    </button>
  </div>
);

interface LoginMethodContentProps {
  method: LoginMethod;
  passwordForm: PasswordSignInFormProps;
  onSwitchToLogin: () => void;
}

export const LoginMethodContent = ({ method, passwordForm, onSwitchToLogin }: LoginMethodContentProps) => {
  switch (method) {
    case 'PASSWORD':
      return <PasswordLoginPanel {...passwordForm} />;
    case 'OTP':
      return <PhoneOtpLoginForm />;
    case 'REGISTER':
      return <RegisterUserForm onSwitchToLogin={onSwitchToLogin} onSuccess={() => {
        // The auth context owns the registered session.
      }} />;
    default:
      return null;
  }
};
