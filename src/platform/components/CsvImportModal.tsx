import React, { useRef, useState } from 'react';
import { Modal } from './Modal';
import { platformApi } from '../services/api';
import { Upload, FileText, CheckCircle, AlertCircle, Download, Eye, ArrowRight } from 'lucide-react';
import type { Classroom, ProvisioningInvitation } from '../types';
import type { PlatformLocale } from './usePlatformLocale.ts';
import { buildPlatformUrl } from '../router/platformRouter';

interface CsvImportModalProps {
  isOpen: boolean;
  locale: PlatformLocale;
  onClose: () => void;
  onSuccess: () => void;
  classrooms: Classroom[];
}

const csvCopy = (locale: PlatformLocale, ar: string, en: string) => locale === 'en' ? en : ar;

const summarizeCsvImport = (result: Awaited<ReturnType<typeof platformApi.importStudentsCsv>>) => {
  const invitations = result.data.filter((row): row is ProvisioningInvitation => 'status' in row && row.status === 'INVITED');
  return {
    ...result.summary,
    createdCount: result.summary.createdCount ?? result.summary.importedCount - invitations.length,
    invitations,
    setupFailedCount: result.data.filter(row => 'setupDelivery' in row && row.setupDelivery === 'FAILED').length,
  };
};

const CsvImportFailures = ({ importResult, locale }: { importResult: ReturnType<typeof summarizeCsvImport>; locale: PlatformLocale }) => (
  <div role="status" className="space-y-1 text-xs text-amber-200">
    <p>{importResult.uncertainCount
      ? csvCopy(locale, 'قد تكون بعض الحسابات قد حُفظت رغم فشل الاستجابة. راجع المستخدمين والدعوات قبل إعادة إرسال أي صف.', 'Some accounts may have been saved despite the failed response. Review the directory and invitations before retrying.')
      : importResult.importedCount > 0
      ? csvCopy(locale, 'اكتمل الجزء الناجح من الاستيراد. راجع الصفوف المرفوضة وأعد إرسالها وحدها؛ إعادة إرسال الملف كاملًا قد تنتج تكرارات.', 'Some rows were imported. Review rejected rows and retry only those to avoid duplicates.')
      : csvCopy(locale, 'لم يُستورد أي صف. راجع أسباب الرفض قبل المحاولة مجددًا.', 'No rows were imported. Review validation errors before retrying.')}</p>
    {importResult.errors.slice(0, 20).map(error => (
      <p key={error.row}>{csvCopy(locale, 'الصف', 'Row')} {error.row}: {error.reason}</p>
    ))}
    {importResult.errors.length > 20 && <p>{csvCopy(locale, 'توجد أخطاء إضافية؛ راجع ملف CSV قبل إعادة المحاولة.', 'Additional errors exist. Review the CSV file before retrying.')}</p>}
  </div>
);

const CsvImportCounts = ({ importResult, locale }: { importResult: ReturnType<typeof summarizeCsvImport>; locale: PlatformLocale }) => (
  <div className="flex items-center justify-between font-semibold text-xs">
    <span className="flex items-center gap-1.5 text-emerald-400">
      <CheckCircle className="w-4 h-4" />
      {importResult.createdCount > 0
        ? csvCopy(locale, `تم إنشاء ${importResult.createdCount} حساب`, `${importResult.createdCount} accounts created`)
        : csvCopy(locale, 'لم يُنشأ أي حساب جديد', 'No new accounts created')}
    </span>
    {importResult.failedCount > 0 && (
      <span className="flex items-center gap-1.5 text-rose-400">
        <AlertCircle className="w-4 h-4" />
        {importResult.uncertainCount ? csvCopy(locale, 'يلزم التحقق من نتيجة', 'Verify result for') : csvCopy(locale, 'تعذر استيراد', 'Failed to import')} {importResult.failedCount} {csvCopy(locale, 'صف', 'rows')}
      </span>
    )}
  </div>
);

const CsvImportResult = ({ importResult, locale }: { importResult: ReturnType<typeof summarizeCsvImport>; locale: PlatformLocale }) => (
  <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
    {Boolean(importResult.setupFailedCount) && <p role="status" className="text-xs text-amber-400">{csvCopy(locale, 'تم حفظ الحسابات، لكن تعذر إرسال رابط إعداد الدخول إلى', 'Accounts saved, but setup email delivery failed for')} {importResult.setupFailedCount} {csvCopy(locale, 'منها. أعد الإرسال من إدارة المستخدمين.', 'accounts. Resend from the member directory.')}</p>}
    <CsvImportCounts importResult={importResult} locale={locale} />
    {importResult.invitations.length > 0 && (
      <div className="space-y-2 text-xs text-amber-200">
        <p role="status">{csvCopy(locale, 'الدعوات المعلقة', 'Pending invitations')} ({importResult.invitations.length})</p>
        <ul className="space-y-1" aria-label={csvCopy(locale, 'روابط الدعوات المعلقة', 'Pending invitation links')}>
          {importResult.invitations.map(({ email, inviteCode }) => (
            <li key={inviteCode}>
              <a className="break-all underline" href={buildPlatformUrl('accept-invite', { query: { code: inviteCode } })}>
                {csvCopy(locale, 'رابط دعوة', 'Invitation link')} <bdi>{email}</bdi>
              </a>
            </li>
          ))}
        </ul>
      </div>
    )}
    {importResult.failedCount > 0 && <CsvImportFailures importResult={importResult} locale={locale} />}
  </div>
);

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  isOpen,
  locale,
  onClose,
  onSuccess,
  classrooms,
}) => {
  const [targetRole, setTargetRole] = useState<'STUDENT' | 'TEACHER'>('STUDENT');
  const [selectedClassroomId, setSelectedClassroomId] = useState<string>(classrooms[0]?.id || '');
  const [csvText, setCsvText] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const fileReadGeneration = useRef(0);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const previewGeneration = useRef(0);
  const [previewData, setPreviewData] = useState<{
    summary: { totalRows: number; validCount: number; errorCount: number; targetRole: string };
    preview: Array<{
      row: number;
      fullName: string;
      email: string;
      identifier?: string;
      phone?: string;
      isValid: boolean;
      errorMessage?: string;
    }>;
  } | null>(null);

  const [importResult, setImportResult] = useState<ReturnType<typeof summarizeCsvImport> | null>(null);

  const [operationError, setOperationError] = useState<string | null>(null);
  const invalidatePreview = () => {
    previewGeneration.current += 1;
    setIsPreviewing(false);
    setPreviewData(null);
    setOperationError(null);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (submittingRef.current) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const readId = ++fileReadGeneration.current;
    invalidatePreview();
    const reader = new FileReader();
    reader.onload = (event) => {
      if (readId !== fileReadGeneration.current || submittingRef.current) return;
      if (typeof event.target?.result !== 'string') return;
      setCsvText(event.target.result);
      invalidatePreview();
      setImportResult(null);
    };
    reader.readAsText(file);
  };

  const handlePreview = async () => {
    if (!csvText.trim() || submittingRef.current) return;
    const requestId = ++previewGeneration.current;
    setIsPreviewing(true);
    setOperationError(null);
    try {
      const res = await platformApi.previewImportCsv(
        csvText, targetRole, targetRole === 'STUDENT' ? selectedClassroomId : undefined,
      );
      if (requestId === previewGeneration.current) setPreviewData(res);
    } catch (error) {
      if (requestId === previewGeneration.current) {
        setOperationError(error instanceof Error ? error.message : csvCopy(locale, 'فشل فحص بيانات الملف', 'CSV preview failed'));
      }
    } finally {
      if (requestId === previewGeneration.current) setIsPreviewing(false);
    }
  };

  const handleImportSuccess = (result: Awaited<ReturnType<typeof platformApi.importStudentsCsv>>) => {
    if (!result.success) return;
    setImportResult(summarizeCsvImport(result));
    if (result.summary.importedCount > 0) onSuccess();
  };

  const handleImport = async () => {
    if (!csvText.trim() || submittingRef.current) return;
    submittingRef.current = true;
    fileReadGeneration.current += 1;
    invalidatePreview();
    setIsSubmitting(true);
    setImportResult(null);

    try {
      const res = await platformApi.importStudentsCsv(
        csvText,
        targetRole === 'STUDENT' ? selectedClassroomId : undefined,
        targetRole
      );
      handleImportSuccess(res);
    } catch {
      setOperationError(csvCopy(locale, 'تعذر التأكد من نتيجة الاستيراد. راجع قائمة المستخدمين والدعوات قبل إعادة الإرسال لتجنب التكرار.', 'Import outcome is uncertain. Review members and invitations before retrying to prevent duplicates.'));
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleDownloadSample = () => {
    // Neutral placeholders: importing a sample should never target a real institution.
    // The optional legacy fourth (phone) column is accepted for preview only,
    // because account phone numbers must be verified by their owners.
    const sample =
      targetRole === 'STUDENT'
        ? csvCopy(locale, 'الاسم,البريد الإلكتروني,الرقم الأكاديمي\nطالب تجريبي,student1@example.test,STD-001\nطالب آخر,student2@example.test,STD-002', 'Name,Email,Student ID\nSample Student,student1@example.test,STU-001\nAnother Student,student2@example.test,STU-002')
        : csvCopy(locale, 'الاسم,البريد الإلكتروني,التخصص الأكاديمي\nمعلم تجريبي,teacher1@example.test,الرياضيات\nمعلم آخر,teacher2@example.test,اللغة العربية', 'Name,Email,Specialization\nSample Teacher,teacher1@example.test,Mathematics\nAnother Teacher,teacher2@example.test,English');
    const blob = new Blob(['\uFEFF', sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', locale === 'en' ? 'import_template_' + targetRole.toLowerCase() + '.csv' : `نموذج_استيراد_${targetRole === 'STUDENT' ? 'الطلاب' : 'المعلمين'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleClose = () => {
    if (submittingRef.current) return;
    fileReadGeneration.current += 1;
    invalidatePreview();
    setImportResult(null);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      isBusy={isSubmitting}
      onClose={handleClose}
      title={csvCopy(locale, 'استيراد جماعي عبر ملف (Bulk CSV Import)', 'Bulk CSV import')}
      maxWidth="2xl"
    >
      <div className="space-y-4 text-sm">
        <p role="note" className="text-xs text-slate-400">
          {csvCopy(locale, 'الأرقام الهاتفية في ملفات CSV القديمة تُعرض للمعاينة فقط، ولا تُربط بالحسابات إلا بعد تحقق أصحابها. استبدل عناوين البريد التجريبية في النموذج بعناوين المستخدمين الفعلية قبل الاستيراد.', 'Phone numbers in legacy CSV files are preview-only and require owner verification. Replace all sample addresses with actual member email addresses before importing.')}
        </p>
        {/* Role Selector & Sample Download */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-300">{csvCopy(locale, 'نوع المستخدمين:', 'Member type:')}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (submittingRef.current) return;
                  fileReadGeneration.current += 1;
                  setTargetRole('STUDENT');
                  invalidatePreview();
                }}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition ${
                  targetRole === 'STUDENT'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'bg-slate-950/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                {csvCopy(locale, 'الطلاب', 'Students')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (submittingRef.current) return;
                  fileReadGeneration.current += 1;
                  setTargetRole('TEACHER');
                  invalidatePreview();
                }}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition ${
                  targetRole === 'TEACHER'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'bg-slate-950/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                {csvCopy(locale, 'المعلمون', 'Teachers')}
              </button>
            </div>
          </div>

          <button
            onClick={handleDownloadSample}
            type="button"
            className="flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-xs font-bold transition shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {csvCopy(locale, 'تحميل النموذج', 'Download template')} ({targetRole === 'STUDENT' ? csvCopy(locale, 'الطلاب', 'Students') : csvCopy(locale, 'المعلمين', 'Teachers')})
          </button>
        </div>

        {/* Classroom Selection for Students */}
        {targetRole === 'STUDENT' && (
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {csvCopy(locale, 'تعيين الصف والشعبة للطلاب المستوردين:', 'Assign section to imported students:')}
            </label>
            <select
              value={selectedClassroomId}
              disabled={isSubmitting}
              onChange={(e) => {
                if (submittingRef.current) return;
                fileReadGeneration.current += 1;
                setSelectedClassroomId(e.target.value);
                invalidatePreview();
              }}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
            >
              <option value="">{csvCopy(locale, 'بدون تعيين فوري (تحديد لاحقاً)', 'No section assignment (choose later)')}</option>
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* File Upload / Paste Box */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-300">{csvCopy(locale, 'محتوى ملف CSV أو لصق البيانات المباشرة:', 'CSV content or pasted data:')}</label>
            <label className="cursor-pointer text-xs text-emerald-400 hover:underline flex items-center gap-1 font-medium">
              <Upload className="w-3.5 h-3.5" />
              {csvCopy(locale, 'اختيار ملف من جهازك', 'Choose a local file')}
              <input type="file" accept=".csv,.txt" disabled={isSubmitting} onChange={handleFileUpload} className="hidden" />
            </label>
          </div>
          <textarea
            disabled={isSubmitting}
            value={csvText}
            onChange={(e) => {
              if (submittingRef.current) return;
              fileReadGeneration.current += 1;
              setCsvText(e.target.value);
              invalidatePreview();
            }}
            rows={5}
            dir="auto"
            placeholder={
              targetRole === 'STUDENT'
                ? csvCopy(locale, 'الاسم,البريد الإلكتروني,الرقم الأكاديمي...', 'Name,Email,Student ID...')
                : csvCopy(locale, 'الاسم,البريد الإلكتروني,التخصص الأكاديمي...', 'Name,Email,Specialization...')
            }
            className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 font-mono text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {/* Preview Dry Run Table */}
        {previewData && (
          <div className="space-y-2 p-3 rounded-2xl bg-slate-950 border border-slate-800">
            <div className="flex items-center justify-between text-xs font-bold">
              <div className="flex items-center gap-3">
                <span className="text-emerald-400 flex items-center gap-1">
                  <CheckCircle className="w-3.5 h-3.5" /> {previewData.summary.validCount} {csvCopy(locale, 'صف صالح', 'valid rows')}
                </span>
                {previewData.summary.errorCount > 0 && (
                  <span className="text-rose-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {previewData.summary.errorCount} {csvCopy(locale, 'صف يحتوي أخطاء', 'invalid rows')}
                  </span>
                )}
              </div>
              <span className="text-slate-400">{csvCopy(locale, 'إجمالي الصفوف:', 'Total rows:')} {previewData.summary.totalRows}</span>
            </div>

            <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-800/60 divide-y divide-slate-800/60 text-xs">
              {previewData.preview.map((row) => (
                <div
                  key={row.row}
                  className={`p-2 flex items-center justify-between gap-2 ${
                    row.isValid ? 'bg-slate-900/40' : 'bg-rose-500/10'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 text-slate-400 font-mono text-[10px]">#{row.row}</span>
                    <span className="font-bold text-white truncate">{row.fullName || csvCopy(locale, 'بدون اسم', 'Unnamed member')}</span>
                    <span className="text-slate-400 text-[11px] font-mono truncate">{row.email}</span>
                  </div>
                  <div className="shrink-0">
                    {row.isValid ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
                        {csvCopy(locale, 'جاهز للاستيراد', 'Ready to import')}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300">
                        {row.errorMessage}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Final Import Result Banner */}
        {operationError && (
          <p role="alert" className="rounded-xl border border-rose-500/30 p-3 text-rose-300">
            {operationError}
          </p>
        )}

        {importResult && <CsvImportResult importResult={importResult} locale={locale} />}

        <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={handlePreview}
            disabled={isSubmitting || isPreviewing || !csvText.trim()}
            className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-emerald-500/50 text-slate-200 text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-50"
          >
            <Eye className="w-3.5 h-3.5 text-emerald-400" />
            {isPreviewing ? csvCopy(locale, 'جاري الفحص...', 'Checking...') : csvCopy(locale, 'فحص وتدقيق البيانات (Preview)', 'Validate and preview')}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl bg-slate-900 text-slate-400 hover:text-white text-xs font-bold transition"
            >
              {csvCopy(locale, 'إلغاء', 'Cancel')}
            </button>
            <button
              type="button"
              onClick={handleImport}
              disabled={isSubmitting || !csvText.trim()}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSubmitting ? csvCopy(locale, 'جاري الاستيراد...', 'Importing...') : csvCopy(locale, 'بدء الاستيراد الفعلي', 'Start import')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
