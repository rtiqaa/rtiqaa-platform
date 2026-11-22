import React, { useState, useEffect } from 'react';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { buildPlatformUrl, getIntendedDestination, setIntendedDestination } from '../router/platformRouter';
import { usePlatformRouter } from '../router/usePlatformRouter';
import { LoginBrand, LoginMethodOptions, LoginDestinationNotice, LoginMethodContent, LoginDemoSection, LoginBackAction, type LoginMethod } from '../components/LoginPresentation';
import { AcceptInvitePage } from './AcceptInvitePage';
import { ForgotPasswordModal } from '../components/auth/ForgotPasswordModal';

interface PlatformLoginPageProps {
  onBackToMarketing: () => void;
}

type AuthTab = LoginMethod | 'ACCEPT_INVITE';
const invitePagePath = buildPlatformUrl('accept-invite');

export const PlatformLoginPage: React.FC<PlatformLoginPageProps> = ({ onBackToMarketing }) => {
  const { login, demoSwitch, isLoading, error, clearError, tenantSlug, setTenantSlug } = usePlatformAuth();
  const { query, navigate } = usePlatformRouter();
  // A public learner CTA may request the existing registration form; authorization stays server-side.
  const [activeTab, setActiveTab] = useState<AuthTab>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'register'
      ? 'REGISTER' : 'PASSWORD'
  );

  useEffect(() => {
    if (query.mode === 'register') setActiveTab('REGISTER');
    else if (query.mode === 'login') setActiveTab('PASSWORD');
  }, [query.mode]);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [selectedTenant, setSelectedTenant] = useState(tenantSlug || 'horizon');
  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(false);
  const [intendedPath, setIntendedPath] = useState<string | null>(null);

  useEffect(() => {
    const intended = getIntendedDestination();
    if (intended) {
      setIntendedPath(intended.startsWith(`${invitePagePath}?`) ? invitePagePath : intended);
    }
  }, []);

  const returnToLearning = () => navigate('catalog');

  const handleTenantChange = (newSlug: string) => {
    setSelectedTenant(newSlug);
    setTenantSlug(newSlug);
  };

  if (activeTab === 'ACCEPT_INVITE') {
    return (
      <AcceptInvitePage
        onBackToLogin={(verifiedCode) => {
          if (verifiedCode) {
            const destination = buildPlatformUrl('accept-invite', { query: { code: verifiedCode } });
            setIntendedDestination(destination);
            setIntendedPath(invitePagePath);
          }
          setActiveTab('PASSWORD');
        }}
        onSuccess={() => {
          // Auth context handles state
        }}
      />
    );
  }

  const handleCustomLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier) return;
    try {
      await login(identifier, password || undefined);
    } catch {
      // Error handled in context
    }
  };

  return (
    <div className="min-h-screen bg-[#030712] text-slate-100 flex flex-col justify-center items-center px-4 py-6 sm:py-10 relative overflow-hidden font-sans">
      {/* Subtle Background Lighting */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[550px] h-[550px] bg-emerald-500/10 blur-[130px] rounded-full pointer-events-none" />
      <div className="absolute bottom-10 right-10 w-[320px] h-[320px] bg-teal-500/10 blur-[110px] rounded-full pointer-events-none" />

      {/* Main Container Card */}
      <div className="relative w-full max-w-xl bg-slate-900/85 border border-slate-800 rounded-3xl p-4 sm:p-8 shadow-2xl backdrop-blur-2xl z-10 space-y-6">
        {/* Brand & Title */}
        <LoginBrand />

        {/* Intended Destination Notice */}
        {intendedPath && (
          <LoginDestinationNotice intendedPath={intendedPath} />
        )}

        {/* Primary Auth Navigation Tabs */}
        <LoginMethodOptions
          activeTab={activeTab}
          onSelectMethod={(tab) => { setActiveTab(tab); clearError(); }}
          onAcceptInvite={() => setActiveTab('ACCEPT_INVITE')}
        />

        <LoginMethodContent
          method={activeTab}
          passwordForm={{
            identifier,
            password,
            error,
            isLoading,
            onIdentifierChange: (value) => { setIdentifier(value); clearError(); },
            onPasswordChange: (value) => { setPassword(value); clearError(); },
            onForgotPassword: () => setIsForgotPasswordOpen(true),
            onSubmit: handleCustomLogin,
          }}
          onSwitchToLogin={() => setActiveTab('PASSWORD')}
        />

        {/* Tenant Switcher & Evaluation Personas */}
        <LoginDemoSection
          isLoading={isLoading}
          selectedTenant={selectedTenant}
          onTenantChange={handleTenantChange}
          onDemoSwitch={(role) => demoSwitch(role, selectedTenant)}
        />

        {/* Footer Link */}
        <div className="flex flex-wrap justify-between gap-3">
          <button type="button" onClick={returnToLearning} className="min-h-11 rounded-lg border border-emerald-500/40 px-4 py-2 text-sm text-emerald-200">استكشاف الدروس دون تسجيل</button>
          <LoginBackAction onClick={onBackToMarketing} />
        </div>
      </div>

      {/* Forgot Password Modal */}
      <ForgotPasswordModal
        isOpen={isForgotPasswordOpen}
        onClose={() => setIsForgotPasswordOpen(false)}
      />
    </div>
  );
};
