import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { User, Organization, AuthProviderType, ActiveContext, RegisterAccountRequest, CreateOrganizationRequest } from '../types';
import { platformApi } from '../services/api';
import { clearIntendedDestination, navigateToPlatform, parsePlatformRoute } from '../router/platformRouter.ts';

interface AuthContextType {
  user: User | null;
  organization: Organization | null;
  activeContext: ActiveContext | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  tenantSlug: string;
  error: string | null;
  login: (emailOrIdentifier: string, password?: string) => Promise<void>;
  register: (data: RegisterAccountRequest) => Promise<{ verificationSent?: boolean }>;
  sendPhoneOtp: (phone: string, purpose?: string) => Promise<{ cooldownSeconds: number; devOtpCode?: string }>;
  verifyPhoneOtp: (phone: string, code: string, fullName?: string) => Promise<void>;
  loginWithGoogleCredential: (credential: string) => Promise<void>;
  startGoogleOAuthPopup: () => Promise<void>;
  forgotPassword: (email: string) => Promise<{ devResetToken?: string }>;
  resetPassword: (token: string, newPassword: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  sendEmailVerification: () => Promise<{ alreadyVerified?: boolean; devVerificationToken?: string }>;
  confirmEmailVerification: (token: string) => Promise<void>;
  linkProvider: (provider: AuthProviderType, data: { credential?: string; code?: string; phone?: string }) => Promise<void>;
  unlinkProvider: (provider: AuthProviderType) => Promise<void>;
  switchOrganization: (organizationId?: string, organizationSlug?: string) => Promise<void>;
  switchContext: (params: {
    membershipId?: string;
    contextType?: 'PERSONAL' | 'ORGANIZATION';
    organizationId?: string;
    organizationSlug?: string;
  }) => Promise<void>;
  switchToPersonal: () => Promise<void>;
  switchMembership: (membershipId: string) => Promise<void>;
  updateProfile: (data: { fullName?: string; avatarUrl?: string; phone?: string }) => Promise<void>;
  demoSwitch: (persona: 'admin' | 'teacher' | 'teacher2' | 'student' | 'student2' | 'parent', tenantSlug?: string) => Promise<void>;
  registerSchool: (data: CreateOrganizationRequest) => Promise<void>;
  joinSchool: (inviteCode: string) => Promise<void>;
  acceptInvitation: (data: { code: string; fullName?: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  setTenantSlug: (slug: string) => void;
  refreshUser: () => Promise<void>;
  clearError: () => void;
}

const PlatformAuthContext = createContext<AuthContextType | undefined>(undefined);

export const PlatformAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveContext | null>(null);
  const [tenantSlug, setTenantSlugState] = useState<string>(platformApi.getTenantSlug());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const oauthPopup = useRef<Window | null>(null);
  const oauthFlow = useRef<{ flowId: string; expectedOrigin: string; sessionGeneration: number } | null>(null);
  const authInitGeneration = useRef(0);

  const clearAuthState = useCallback(() => {
    setUser(null);
    setOrganization(null);
    setActiveContext(null);
    setTenantSlugState('');
    platformApi.setTenantSlug('');
  }, []);

  const applyAuthState = useCallback((res: { user: User; organization: Organization | null; activeContext: ActiveContext }) => {
    setUser(res.user);
    setOrganization(res.organization || null);
    setActiveContext(res.activeContext);
    setTenantSlugState(res.organization?.slug || '');
    platformApi.setTenantSlug(res.organization?.slug || '');
    platformApi.setContextType(res.activeContext.type);
  }, []);

  // Public email confirmation may concern another identity. It must not
  // replace the signed-in account; contextual roles come from the server DTO.
  const applyAccountUser = (updated: User) => {
    setUser(current => current?.id === updated.id ? updated : current);
  };

  const refreshUser = useCallback(async () => {
    const generation = platformApi.getSessionGeneration();
    try {
      const res = await platformApi.getMe();
      if (res.success && platformApi.isCurrentSession(generation)) {
        applyAuthState(res);
      }
    } catch {
      if (!platformApi.hasToken()) clearAuthState();
    }
  }, [applyAuthState, clearAuthState]);

  const initAuth = useCallback(async () => {
    const initGeneration = ++authInitGeneration.current;
    const sessionGeneration = platformApi.getSessionGeneration();
    setIsLoading(true);
    try {
      if (platformApi.hasToken()) {
        const res = await platformApi.getMe();
        // A newer login, logout, or storage update owns the current session.
        if (!platformApi.isCurrentSession(sessionGeneration)) return;
        if (res.success && res.user) {
          applyAuthState(res);
          return;
        }
      }
      if (!platformApi.isCurrentSession(sessionGeneration)) return;
      // Unauthenticated state
      setUser(null);
      setOrganization(null);
      setActiveContext(null);
    } catch {
      // Do not let an expired request clear a newer account's session.
      if (!platformApi.isCurrentSession(sessionGeneration)) return;
      platformApi.setToken(null);
      setUser(null);
      setOrganization(null);
      setActiveContext(null);
    } finally {
      if (initGeneration === authInitGeneration.current) setIsLoading(false);
    }
  }, [applyAuthState]);

  useEffect(() => {
    initAuth();
  }, [initAuth]);

  useEffect(() => {
    const unsubscribe = platformApi.onSessionInvalidated(clearAuthState);
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== 'rtiqa_platform_token') return;
      platformApi.syncTokenFromStorage(event.newValue);
      if (event.newValue) void initAuth();
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', handleStorage);
    };
  }, [clearAuthState, initAuth]);

  // Listen for OAuth Popup PostMessage responses
  useEffect(() => {
    const handleOAuthMessage = async (event: MessageEvent) => {
      const pending = oauthFlow.current;
      if (!pending || event.origin !== pending.expectedOrigin || event.source !== oauthPopup.current || event.data?.flowId !== pending.flowId) return;
      if (!platformApi.isCurrentSession(pending.sessionGeneration)) {
        oauthFlow.current = null;
        oauthPopup.current = null;
        return;
      }
      if (event.data?.type === 'GOOGLE_AUTH_SUCCESS') {
        const { token } = event.data;
        if (typeof token === 'string' && token) {
          platformApi.setToken(token);
          try {
            const preferred = platformApi.getPreferredContextType();
            const auth = await platformApi.getMe();
            applyAuthState(preferred === 'PERSONAL' && auth.activeContext.type === 'ORGANIZATION'
              ? await platformApi.switchContext({ contextType: 'PERSONAL' }) : auth);
          } catch {
            platformApi.setToken(null);
            setError('فشل التحقق من جلسة Google');
          }
        }
      } else if (event.data?.type === 'GOOGLE_AUTH_ERROR') {
        setError(event.data.error || 'فشل تسجيل الدخول بواسطة Google');
      }
      oauthFlow.current = null;
      oauthPopup.current = null;
    };

    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [applyAuthState]);

  const login = async (emailOrIdentifier: string, password?: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await platformApi.login(emailOrIdentifier, password);
      applyAuthState(res);
    } catch (err: any) {
      setError(err.message || 'فشل تسجيل الدخول');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const register = async (data: RegisterAccountRequest) => {
    setError(null);
    try {
      const res = await platformApi.register(data);
      applyAuthState(res);
      return { verificationSent: res.verificationSent };
    } catch (err: any) {
      setError(err.message || 'فشل إنشاء الحساب');
      throw err;
    }
  };

  const sendPhoneOtp = async (phone: string, purpose?: string) => {
    setError(null);
    try {
      const res = await platformApi.sendPhoneOtp(phone, purpose);
      return { cooldownSeconds: res.cooldownSeconds, devOtpCode: res.devOtpCode };
    } catch (err: any) {
      setError(err.message || 'فشل إرسال رمز التحقق');
      throw err;
    }
  };

  const verifyPhoneOtp = async (phone: string, code: string, fullName?: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await platformApi.verifyPhoneOtp(phone, code, fullName);
      applyAuthState(res);
    } catch (err: any) {
      setError(err.message || 'فشل التحقق من الرمز');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const loginWithGoogleCredential = async (credential: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await platformApi.verifyGoogleCredential(credential);
      applyAuthState(res);
    } catch (err: any) {
      setError(err.message || 'فشل تسجيل الدخول بحساب Google');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const startGoogleOAuthPopup = async () => {
    let popup: Window | null = null;
    try {
      const width = 500;
      const height = 600;
      const left = window.screen.width / 2 - width / 2;
      const top = window.screen.height / 2 - height / 2;

      // Open synchronously in the click gesture. Chrome blocks window.open if it
      // runs only after the asynchronous request below has completed.
      popup = window.open(
        'about:blank',
        'google_oauth_popup',
        `toolbar=no, location=no, directories=no, status=no, menubar=no, scrollbars=yes, resizable=no, copyhistory=no, width=${width}, height=${height}, top=${top}, left=${left}`
      );
      if (!popup) throw new Error('يرجى السماح بالنوافذ المنبثقة لهذا الموقع لتسجيل الدخول عبر Google');
      oauthPopup.current = popup;

      const { url, flowId, trustedOrigin } = await platformApi.getGoogleAuthUrl(tenantSlug);
      oauthFlow.current = { flowId, expectedOrigin: trustedOrigin, sessionGeneration: platformApi.getSessionGeneration() };
      popup.location.href = url;
    } catch (err: any) {
      if (popup && !popup.closed) popup.close();
      oauthPopup.current = null;
      oauthFlow.current = null;
      setError(err.message || 'تعذر فتح نافذة Google OAuth');
      throw err;
    }
  };

  const forgotPassword = async (email: string) => {
    setError(null);
    try {
      const res = await platformApi.forgotPassword(email);
      return { devResetToken: res.devResetToken };
    } catch (err: any) {
      setError(err.message || 'فشل إرسال طلب استعادة كلمة المرور');
      throw err;
    }
  };

  const resetPassword = async (token: string, newPassword: string) => {
    setError(null);
    try {
      await platformApi.resetPassword(token, newPassword);
    } catch (err: any) {
      setError(err.message || 'فشل تحديث كلمة المرور');
      throw err;
    }
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    setError(null);
    try {
      const res = await platformApi.changePassword(currentPassword, newPassword);
      if (res.user) applyAccountUser(res.user);
    } catch (err: any) {
      setError(err.message || 'فشل تغيير كلمة المرور');
      throw err;
    }
  };

  const sendEmailVerification = async () => {
    setError(null);
    try {
      const res = await platformApi.sendEmailVerification();
      return { alreadyVerified: res.alreadyVerified, devVerificationToken: res.devVerificationToken };
    } catch (err: any) {
      setError(err.message || 'فشل إرسال تأكيد البريد');
      throw err;
    }
  };

  const confirmEmailVerification = async (token: string) => {
    setError(null);
    try {
      // The public verification response is deliberately profile-free.
      // A new login is required after the server increments authVersion.
      await platformApi.confirmEmailVerification(token);
    } catch (err: any) {
      setError(err.message || 'فشل تأكيد البريد الإلكتروني');
      throw err;
    }
  };

  const linkProvider = async (provider: AuthProviderType, data: { credential?: string; code?: string; phone?: string }) => {
    setError(null);
    try {
      if (provider === 'google') {
        const res = await platformApi.linkGoogle({ credential: data.credential, code: data.code });
        if (res.user) applyAccountUser(res.user);
      } else if (provider === 'phone' && data.phone && data.code) {
        const res = await platformApi.linkPhone(data.phone, data.code);
        if (res.user) applyAccountUser(res.user);
      }
    } catch (err: any) {
      setError(err.message || `فشل ربط ${provider}`);
      throw err;
    }
  };

  const unlinkProvider = async (provider: AuthProviderType) => {
    setError(null);
    try {
      const res = await platformApi.unlinkProvider(provider);
      if (res.user) applyAccountUser(res.user);
    } catch (err: any) {
      setError(err.message || `فشل إلغاء ربط ${provider}`);
      throw err;
    }
  };

  const switchOrganization = async (organizationId?: string, organizationSlug?: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await platformApi.switchOrganization(organizationId, organizationSlug);
      applyAuthState(res);
    } catch (err: any) {
      setError(err.message || 'فشل التبديل إلى المؤسسة التعليمية');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const switchContext = async (params: {
    membershipId?: string;
    contextType?: 'PERSONAL' | 'ORGANIZATION';
    organizationId?: string;
    organizationSlug?: string;
  }) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await platformApi.switchContext(params);
      applyAuthState(res);
    } catch (err: any) {
      setError(err.message || 'فشل تبديل مساحة العمل');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const switchToPersonal = async () => {
    return switchContext({ contextType: 'PERSONAL' });
  };

  const switchMembership = async (membershipId: string) => {
    return switchContext({ membershipId, contextType: 'ORGANIZATION' });
  };

  const updateProfile = async (data: { fullName?: string; avatarUrl?: string; phone?: string }) => {
    setError(null);
    try {
      const res = await platformApi.updateProfile(data);
      if (res.user) applyAccountUser(res.user);
    } catch (err: any) {
      setError(err.message || 'فشل تحديث البيانات الشخصية');
      throw err;
    }
  };

  const demoSwitch = async (persona: 'admin' | 'teacher' | 'teacher2' | 'student' | 'student2' | 'parent', slug?: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await platformApi.demoSwitch(persona, slug);
      applyAuthState(res);
    } catch (err: any) {
      setError(err.message || 'فشل تبديل الحساب التجريبي');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const registerSchool = async (data: CreateOrganizationRequest) => {
    // The wizard owns submission loading; global loading unmounts its form.
    setError(null);
    try {
      const res = await platformApi.registerSchool(data);
      applyAuthState(res);
    } catch (err: any) {
      setError(err.message || 'فشل إنشاء المؤسسة');
      throw err;
    }
  };

  const joinSchool = async (inviteCode: string) => {
    const requestGeneration = platformApi.getSessionGeneration();
    setError(null);
    try {
      const res = await platformApi.joinSchool(inviteCode);
      // Session persistence and React auth state must describe the same account.
      if (platformApi.getToken() !== res.token) throw new Error('STALE_AUTH_RESPONSE');
      applyAuthState(res);
    } catch (err: any) {
      if (platformApi.isCurrentSession(requestGeneration)) {
        setError(err.message || 'فشل الانضمام إلى المؤسسة');
      }
      throw err;
    }
  };

  const acceptInvitation = async (data: { code: string; fullName?: string; password: string }) => {
    const requestGeneration = platformApi.getSessionGeneration();
    setError(null);
    try {
      const res = await platformApi.acceptInvitation(data);
      if (platformApi.getToken() !== res.token) throw new Error('STALE_AUTH_RESPONSE');
      applyAuthState(res);
    } catch (err: any) {
      if (platformApi.isCurrentSession(requestGeneration)) {
        setError(err.message || 'فشل قبول الدعوة');
      }
      throw err;
    }
  };

  const logout = async () => {
    setIsLoading(true);
    oauthPopup.current?.close();
    oauthPopup.current = null;
    oauthFlow.current = null;
    // The API revokes local credentials synchronously while the server logout
    // remains pending. Capture that epoch so an old logout cannot erase a
    // subsequent login in this tab or another tab.
    const pendingLogout = platformApi.logout();
    const logoutGeneration = platformApi.getSessionGeneration();
    try {
      await pendingLogout;
    } finally {
      if (platformApi.isCurrentSession(logoutGeneration)) {
        // Replace private routes before clearing auth to avoid restoring their
        // return URLs on the unauthenticated destination-capture effect.
        clearIntendedDestination();
        try {
          if (typeof window !== 'undefined' && parsePlatformRoute().isPlatform) {
            navigateToPlatform('catalog', undefined, { replace: true, scroll: false });
          }
        } catch {
          // URL/history APIs can fail in restricted webviews. Never skip local
          // logout cleanup because navigation is unavailable.
        }
        clearAuthState();
        setIsLoading(false);
      }
    }
  };

  const setTenantSlug = (slug: string) => {
    platformApi.setTenantSlug(slug);
    setTenantSlugState(slug);
  };

  const clearError = () => setError(null);

  return (
    <PlatformAuthContext.Provider
      value={{
        user,
        organization,
        activeContext,
        isLoading,
        isAuthenticated: Boolean(user),
        tenantSlug,
        error,
        login,
        register,
        sendPhoneOtp,
        verifyPhoneOtp,
        loginWithGoogleCredential,
        startGoogleOAuthPopup,
        forgotPassword,
        resetPassword,
        changePassword,
        sendEmailVerification,
        confirmEmailVerification,
        linkProvider,
        unlinkProvider,
        switchOrganization,
        switchContext,
        switchToPersonal,
        switchMembership,
        updateProfile,
        demoSwitch,
        registerSchool,
        joinSchool,
        acceptInvitation,
        logout,
        setTenantSlug,
        refreshUser,
        clearError,
      }}
    >
      {children}
    </PlatformAuthContext.Provider>
  );
};

export const usePlatformAuth = () => {
  const context = useContext(PlatformAuthContext);
  if (!context) {
    throw new Error('usePlatformAuth must be used within PlatformAuthProvider');
  }
  return context;
};
