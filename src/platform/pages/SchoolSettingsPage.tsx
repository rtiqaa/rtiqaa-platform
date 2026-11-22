import React, { useState, useEffect, useCallback, useRef } from 'react';
import { platformApi } from '../services/api';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { Badge } from '../components/Badge';
import type { AuditLog } from '../types';
import { getCountryOptions, getTimezoneOptions, isISOCountryCode, isIanaTimeZone } from '../../shared/regions.ts';
import { usePlatformLocale } from '../components/usePlatformLocale.ts';
import {
  Building2,
  ShieldCheck,
  Database,
  Lock,
  Server,
  Save,
  Check,
  Loader2,
  AlertCircle,
} from 'lucide-react';

export const SchoolSettingsPage: React.FC = () => {
  const { organization, activeContext, refreshUser } = usePlatformAuth();
  const { locale: interfaceLocale } = usePlatformLocale();

  // Editing a tenant is authorized by its active organization context, not
  // by a global or stale legacy role exposed in the user profile.
  const canEdit = activeContext?.type === 'ORGANIZATION'
    && Boolean(organization?.id)
    && activeContext.organizationId === organization?.id
    && (activeContext.role === 'ORG_ADMIN' || activeContext.role === 'SUPER_ADMIN');

  const [name, setName] = useState(organization?.name || '');
  const [slug, setSlug] = useState(organization?.slug || '');
  const [countryCode, setCountryCode] = useState(organization?.countryCode || '');
  const [timezone, setTimezone] = useState(organization?.timezone || '');
  const [organizationLocale, setOrganizationLocale] = useState<'ar' | 'en'>(organization?.locale || 'ar');
  const countryOptions = getCountryOptions(interfaceLocale);
  const timezoneOptions = getTimezoneOptions(timezone);
  const [academicYearName, setAcademicYearName] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [supplementalWarning, setSupplementalWarning] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Async results belong to the organization they were requested for.
  // Keep the current tenant in a ref so late responses cannot leak data
  // from a previous active institution into the new institution form.
  const activeOrgId = activeContext?.type === 'ORGANIZATION' ? activeContext.organizationId : undefined;
  const activeOrgIdRef = useRef(activeOrgId);
  activeOrgIdRef.current = activeOrgId;
  const loadSequence = useRef(0);
  const formOrgIdRef = useRef(organization?.id);

  const loadData = useCallback(async () => {
    const requestedOrgId = activeOrgId;
    const requestId = ++loadSequence.current;
    const isCurrent = () => requestId === loadSequence.current && activeOrgIdRef.current === requestedOrgId;
    if (!requestedOrgId || organization?.id !== requestedOrgId) {
      setIsLoading(false);
      setLoadError('اختر مؤسسة نشطة لعرض إعداداتها.');
      return;
    }
    try {
      setIsLoading(true);
      setLoadError(null);
      setSupplementalWarning(null);
      // Institution identity is essential. Academic years and audit history
      // are supplemental and must not prevent authorized settings edits.
      const [orgRes, yearsRes, logsRes] = await Promise.all([
        platformApi.getOrganization(),
        platformApi.getAcademicYears().catch(() => null),
        platformApi.getAuditLogs().catch(() => null),
      ]);

      if (!isCurrent()) return;
      const orgData = (orgRes as { success: boolean; data?: typeof organization })?.data;
      if (!orgData || orgData.id !== requestedOrgId) {
        setLoadError('تعذر تأكيد تطابق بيانات المؤسسة النشطة.');
        return;
      }
      setName(orgData.name || '');
      setSlug(orgData.slug || '');
      setCountryCode(orgData.countryCode || '');
      setTimezone(orgData.timezone || '');
      setOrganizationLocale(orgData.locale || 'ar');

      const years = (yearsRes as { success: boolean; data?: Array<{ name: string; isCurrent?: boolean }> })?.data || [];
      const currentYear = years.find((year) => year.isCurrent);
      setAcademicYearName(currentYear ? currentYear.name : (years[0]?.name || ''));

      const logs = (logsRes as { success: boolean; data?: AuditLog[] })?.data || [];
      setAuditLogs(Array.isArray(logs) ? logs : []);
      if (yearsRes === null || logsRes === null) {
        setSupplementalWarning('تم تحميل ملف المؤسسة، لكن تعذر تحميل بعض البيانات الأكاديمية أو سجل التدقيق. يمكنك إعادة المحاولة.');
      }
    } catch (e: unknown) {
      if (isCurrent()) setLoadError('تعذر تحميل بيانات إعدادات المؤسسة. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [organization?.id, activeOrgId]);

  useEffect(() => {
    void loadData();
    return () => { loadSequence.current += 1; };
  }, [loadData]);

  // Reset old-tenant values immediately when the context switches.
  // Ordinary refreshes for the same institution do not erase unsaved edits.
  useEffect(() => {
    if (formOrgIdRef.current === organization?.id) return;
    formOrgIdRef.current = organization?.id;
    setName(organization?.name || '');
    setSlug(organization?.slug || '');
    setCountryCode(organization?.countryCode || '');
    setTimezone(organization?.timezone || '');
    setOrganizationLocale(organization?.locale || 'ar');
    setAcademicYearName('');
    setAuditLogs([]);
    setSaveError(null);
    setIsSaved(false);
    setIsSaving(false);
    setSupplementalWarning(null);
  }, [organization]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || activeOrgIdRef.current !== organization?.id) {
      setSaveError('ليس لديك صلاحية لتعديل إعدادات المؤسسة.');
      return;
    }
    const savingOrgId = organization?.id;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setSaveError('اسم المؤسسة التعليمية مطلوب.');
      return;
    }
    if (!isISOCountryCode(countryCode) || !isIanaTimeZone(timezone)) {
      setSaveError('اختر دولة صالحة ومنطقة زمنية صحيحة قبل حفظ إعدادات المؤسسة.');
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    setIsSaved(false);

    try {
      const res = await platformApi.updateOrganization({
        name: trimmedName,
        countryCode: countryCode.trim().toUpperCase(),
        timezone,
        locale: organizationLocale,
      });

      if (activeOrgIdRef.current !== savingOrgId) return;
      if (res.data) {
        if (res.data.id !== savingOrgId) {
          setSaveError('تعذر تأكيد تطابق المؤسسة التي تم حفظها.');
          return;
        }
        setName(res.data.name || trimmedName);
        setCountryCode(res.data.countryCode || countryCode);
        setTimezone(res.data.timezone || timezone);
        setOrganizationLocale(res.data.locale || organizationLocale);
        setSlug(res.data.slug || slug);
      }

      setIsSaved(true);
      await refreshUser().catch(() => {});
      if (activeOrgIdRef.current !== savingOrgId) return;

      // Refresh audit logs to display the newly persisted UPDATE_ORG_SETTINGS log entry
      const logsRes = await platformApi.getAuditLogs().catch(() => null);
      if (activeOrgIdRef.current !== savingOrgId) return;
      if (logsRes?.data && Array.isArray(logsRes.data)) {
        setAuditLogs(logsRes.data);
      }

      setTimeout(() => {
        if (activeOrgIdRef.current === savingOrgId) setIsSaved(false);
      }, 3500);
    } catch (err: unknown) {
      if (activeOrgIdRef.current === savingOrgId) {
        const message = err instanceof Error ? err.message : 'فشل حفظ الإعدادات، يرجى التحقق والمحاولة مجدداً.';
        setSaveError(message);
      }
    } finally {
      if (activeOrgIdRef.current === savingOrgId) setIsSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Top Header */}
      <div>
        <h2 className="text-xl sm:text-2xl font-bold text-white">إعدادات المؤسسة وسجل الأمان والمراقبة</h2>
        <p className="text-xs sm:text-sm text-slate-400">
          تكوين هوية المدرسة، سياسات العزل السحابي (Multi-Tenancy)، وسجلات الأنشطة والعمليات الدائمة.
        </p>
      </div>

      {isLoading && (
        <div role="status" className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>جاري تحميل إعدادات المؤسسة...</span>
        </div>
      )}

      {supplementalWarning && !loadError && (
        <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          {supplementalWarning}
        </div>
      )}

      {loadError && (
        <div role="alert" className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="px-3 py-1 bg-rose-500/20 hover:bg-rose-500/30 rounded-lg text-rose-200 text-xs transition"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {!isLoading && !loadError && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Organization Profile Form */}
        <div className="lg:col-span-7 space-y-6">
          <form
            onSubmit={handleSaveSettings}
            className="p-6 sm:p-8 rounded-3xl bg-slate-900/70 border border-slate-800 backdrop-blur-xl space-y-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <h3 className="font-bold text-sm text-slate-100 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-400" />
                ملف المؤسسة التعليمية
              </h3>
              <Badge variant="emerald">بيانات نشطة</Badge>
            </div>

            {saveError && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            {isSaved && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>تم حفظ إعدادات المؤسسة بنجاح في قاعدة البيانات.</span>
              </div>
            )}

            {!canEdit && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                <span>عرض فقط: يتطلب تعديل إعدادات المؤسسة صلاحيات مدير النظام (ORG_ADMIN).</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">اسم المؤسسة التعليمية:</label>
              <input
                type="text"
                required
                disabled={!canEdit || isSaving || isLoading}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-sm focus:border-emerald-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  المعرف السحابي (Tenant Slug):
                </label>
                <input
                  type="text"
                  disabled
                  value={slug}
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-slate-400 text-xs font-mono cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">الدولة والولاية القضائية:</label>
                <select
                  disabled={!canEdit || isSaving || isLoading}
                  value={countryCode}
                  onChange={(e) => {
                    if (e.target.value !== countryCode) setTimezone('');
                    setCountryCode(e.target.value);
                  }}
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <option value="" disabled>اختر الدولة</option>
                  {countryOptions.map(({ code, label }) => <option key={code} value={code}>{label} ({code})</option>)}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="organization-timezone" className="block text-xs font-semibold text-slate-300 mb-1.5">المنطقة الزمنية للمؤسسة:</label>
              <input
                id="organization-timezone"
                type="text"
                list="rtiqa-settings-timezones"
                placeholder="مثال: America/New_York"
                disabled={!canEdit || isSaving || isLoading}
                value={timezone}
                onChange={(e) => setTimezone(e.target.value.trim())}
                aria-invalid={Boolean(timezone) && !isIanaTimeZone(timezone)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
              />
              <datalist id="rtiqa-settings-timezones">
                {timezoneOptions.map((zone) => <option key={zone} value={zone} />)}
              </datalist>
              <p className="mt-1 text-[11px] text-slate-400">تغيير الدولة لا يحدد المنطقة الزمنية تلقائيًا؛ اختر المنطقة المناسبة قبل الحفظ.</p>
            </div>

            <div>
              <label htmlFor="rtiqa-organization-locale" className="block text-xs font-semibold text-slate-300 mb-1.5">لغة المؤسسة:</label>
              <select
                id="rtiqa-organization-locale"
                disabled={!canEdit || isSaving || isLoading}
                value={organizationLocale}
                onChange={(event) => setOrganizationLocale(event.target.value as 'ar' | 'en')}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <option value="ar">العربية</option>
                <option value="en">English</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">السنة الأكاديمية الافتراضية (النشطة):</label>
              <input
                type="text"
                readOnly
                disabled
                value={academicYearName || 'لا توجد سنة أكاديمية نشطة حالياً'}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-slate-400 text-xs cursor-not-allowed"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                تُدار السنوات الأكاديمية وحالتها النشطة من قسم الهيكل الأكاديمي.
              </p>
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center justify-end">
              <button
                type="submit"
                disabled={!canEdit || isSaving || isLoading}
                className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    جاري الحفظ...
                  </>
                ) : isSaved ? (
                  <>
                    <Check className="w-4 h-4" />
                    تم حفظ الإعدادات
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    حفظ التغييرات
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Security & Multi-Tenancy Specs Card */}
          <div className="p-6 rounded-3xl bg-slate-900/40 border border-slate-800 space-y-4">
            <h4 className="font-bold text-xs text-slate-300 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              مواصفات عزل البيانات والأمان (Multi-Tenant Architecture)
            </h4>
            <div className="space-y-2 text-xs text-slate-400 leading-relaxed">
              <div className="flex items-center gap-2 text-emerald-300">
                <Lock className="w-3.5 h-3.5" />
                <span>عزل كامل لقاعدة البيانات عبر معرّف المنشأة ومستويات الأمان (RLS-Guarded).</span>
              </div>
              <div className="flex items-center gap-2 text-emerald-300">
                <Database className="w-3.5 h-3.5" />
                <span>تشفير شامل للاتصال والبيانات الساكنة (AES-256 / TLS 1.3).</span>
              </div>
              <div className="flex items-center gap-2 text-emerald-300">
                <Server className="w-3.5 h-3.5" />
                <span>تخزين متوافق مع ضوابط حماية البيانات الشخصية والتعليمية.</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Audit Trail Stream */}
        <div className="lg:col-span-5 space-y-4">
          <div className="p-6 rounded-3xl bg-slate-900/70 border border-slate-800 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-xs uppercase tracking-wider text-slate-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                سجل التدقيق والمراقبة الحية
              </h3>
              <Badge variant="blue" size="sm">
                مباشر
              </Badge>
            </div>

            <div className="space-y-2.5">
              {isLoading ? (
                <div className="flex items-center justify-center py-6 text-slate-500 text-xs gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  <span>جاري تحميل السجلات...</span>
                </div>
              ) : auditLogs.length > 0 ? (
                auditLogs.map((log: AuditLog) => (
                  <div
                    key={log.id}
                    className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800/80 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-200">{log.action}</span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {log.timestamp ? new Date(log.timestamp).toLocaleTimeString('ar-SA') : ''}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center justify-between">
                      <span>المستخدم: {log.userEmail || 'System'}</span>
                      <span className="text-[10px] font-mono text-slate-500">{log.ipAddress || '127.0.0.1'}</span>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-500 text-center py-6">لا توجد سجلات بعد</p>
              )}
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
