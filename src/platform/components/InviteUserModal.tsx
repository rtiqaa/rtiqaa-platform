import React, { useRef, useState } from 'react';
import { Modal } from './Modal';
import { platformApi } from '../services/api';
import { Classroom, Invitation, UserRole } from '../types';
import type { PlatformLocale } from './usePlatformLocale.ts';
import { Send, Copy, Check, AlertCircle, ShieldCheck } from 'lucide-react';

interface InviteUserModalProps {
  isOpen: boolean;
  locale: PlatformLocale;
  onClose: () => void;
  onSuccess: () => void;
  classrooms: Classroom[];
}

export const InviteUserModal: React.FC<InviteUserModalProps> = ({
  isOpen,
  locale,
  onClose,
  onSuccess,
  classrooms,
}) => {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<UserRole>('STUDENT');
  const [classroomId, setClassroomId] = useState('');
  const [teacherSpecialization, setTeacherSpecialization] = useState('');
  const [studentIdNumber, setStudentIdNumber] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [isLoading, setIsLoading] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [createdInvite, setCreatedInvite] = useState<(Invitation & { inviteLink: string }) | null>(null);
  const [emailSent, setEmailSent] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || submittingRef.current) return;
    submittingRef.current = true;
    setIsLoading(true);
    setError(null);
    try {
      const res = await platformApi.createInvitation({
        email,
        fullName: fullName || undefined,
        role,
        classroomId: role === 'STUDENT' ? classroomId || undefined : undefined,
        teacherSpecialization: role === 'TEACHER' ? teacherSpecialization || undefined : undefined,
        studentIdNumber: role === 'STUDENT' ? studentIdNumber || undefined : undefined,
        expiresInDays,
      });

      setCreatedInvite(res.data);
      setEmailSent(res.emailSent);
      onSuccess();
    } catch (err: any) {
      setError(err.message || (locale === 'en' ? 'Failed to create invitation' : 'فشل إرسال الدعوة'));
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!createdInvite) return;
    const fullUrl = `${window.location.origin}${createdInvite.inviteLink}`;
    setCopied(false);
    setError(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('CLIPBOARD_UNAVAILABLE');
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard access is not guaranteed in embedded/mobile browsers.
      setError((locale === 'en' ? 'Could not copy automatically. Select and copy the invitation link manually.' : 'تعذر النسخ التلقائي. حدّد رابط الدعوة وانسخه يدويًا.'));
    }
  };

  const handleReset = () => {
    setCreatedInvite(null);
    setEmailSent(null);
    setCopied(false);
    setEmail('');
    setFullName('');
    setRole('STUDENT');
    setClassroomId('');
    setExpiresInDays(7);
    setTeacherSpecialization('');
    setStudentIdNumber('');
    setError(null);
  };

  return (
    <Modal
      isOpen={isOpen}
      isBusy={isLoading}
      onClose={() => {
        if (submittingRef.current) return;
        handleReset();
        onClose();
      }}
      title={locale === 'en' ? 'Invite member to organization' : 'إرسال دعوة انضمام إلى المؤسسة'}
      maxWidth="lg"
    >
      {createdInvite ? (
        <div className="space-y-5 text-sm">
          {error && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">{error}</p>}
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-start gap-3">
            <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-white mb-0.5">{locale === 'en' ? 'Invitation link created' : 'تم إنشاء رابط الدعوة بنجاح'}</h4>
              <p className="text-xs text-slate-300">
                {locale === 'en' ? 'The invited member (' : 'يمكن للمستخدم ('}{createdInvite.email}{locale === 'en' ? ') to set up their account and password using the link below.' : ') إكمال تفعيل الحساب وتعيين كلمة المرور عبر الرابط أدناه.'}
              </p>
            </div>
          </div>

          {emailSent === true && (
            <p role="status" className="text-xs text-emerald-300">
              {locale === 'en' ? 'The email provider accepted the message for delivery. Inbox receipt is not guaranteed.' : 'قبل مزود البريد رسالة الدعوة للإرسال. لا يعني ذلك بالضرورة وصولها إلى صندوق الوارد.'}
            </p>
          )}
          {emailSent === false && (
            <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              {locale === 'en' ? 'Invitation created, but email delivery could not be confirmed. Share the link securely; check the current invitation before creating another.' : 'تم إنشاء الدعوة، لكن تعذر تأكيد إرسال البريد. انسخ الرابط أدناه وشاركه مع المدعو بطريقة آمنة؛ لا تنشئ دعوة أخرى قبل التحقق من حالة الدعوة الحالية.'}
            </p>
          )}

          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300">{locale === 'en' ? 'Secret invitation code:' : 'رمز الدعوة السري (Invite Code):'}</label>
            <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl font-mono text-center text-lg font-black tracking-widest text-emerald-400 select-all">
              {createdInvite.inviteCode}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300">{locale === 'en' ? 'Direct invitation link:' : 'رابط الانضمام المباشر:'}</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={`${window.location.origin}${createdInvite.inviteLink}`}
                className="min-w-0 flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition flex items-center gap-1.5 shrink-0"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? (locale === 'en' ? 'Copied' : 'تم النسخ') : (locale === 'en' ? 'Copy link' : 'نسخ الرابط')}
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-800 flex justify-between items-center">
            <button
              type="button"
              onClick={handleReset}
              className="text-xs text-emerald-400 hover:underline font-bold"
            >
              {locale === 'en' ? '+ Invite another member' : '+ إنشاء دعوة لمستخدم آخر'}
            </button>
            <button
              type="button"
              onClick={() => {
                handleReset();
                onClose();
              }}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition"
            >
              {locale === 'en' ? 'Close' : 'إغلاق'}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 text-sm">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Role in organization *' : 'الدور في المؤسسة *'}</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { id: 'STUDENT', label: 'طالب', labelEn: 'Student' },
                { id: 'TEACHER', label: 'معلم', labelEn: 'Teacher' },
                { id: 'ORG_ADMIN', label: 'مسؤول المؤسسة', labelEn: 'Administrator' },
                { id: 'PARENT', label: 'ولي أمر', labelEn: 'Guardian' },
              ].map((r) => (
                <button
                  type="button"
                  key={r.id}
                  onClick={() => setRole(r.id as UserRole)}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    role === r.id
                      ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {locale === 'en' ? r.labelEn : r.label}
                </button>
              ))}
            </div>
          </div>

          {role === 'PARENT' && <p className="text-xs text-slate-400">{locale === 'en' ? 'After acceptance, guardians can be linked to learners from the Student Information System (SIS).' : 'ربط ولي الأمر بالأبناء يتم من شؤون الطلاب (SIS) بعد قبول الدعوة.'}</p>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Email address *' : 'البريد الإلكتروني *'}</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="user@example.org"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Full name (optional)' : 'الاسم الكامل (اختياري)'}</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={locale === 'en' ? 'Full name (optional)' : 'الاسم الكامل (اختياري)'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {role === 'STUDENT' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Section' : 'الشعبة الدراسية'}</label>
                <select
                  value={classroomId}
                  onChange={(e) => setClassroomId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">{locale === 'en' ? 'Choose section...' : 'اختيار الشعبة...'}</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Student ID (optional)' : 'الرقم الأكاديمي (اختياري)'}</label>
                <input
                  type="text"
                  value={studentIdNumber}
                  onChange={(e) => setStudentIdNumber(e.target.value)}
                  placeholder="STD-2026-09"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {role === 'TEACHER' && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Academic specialization' : 'التخصص الأكاديمي'}</label>
              <input
                type="text"
                value={teacherSpecialization}
                onChange={(e) => setTeacherSpecialization(e.target.value)}
                placeholder={locale === 'en' ? 'Example: Mathematics and Physics' : 'مثال: الرياضيات والفيزياء'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Invitation expiry (days)' : 'مدة صلاحية الدعوة (أيام)'}</label>
            <select
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
            >
              <option value={3}>{locale === 'en' ? '3 days' : '3 أيام'}</option>
              <option value={7}>{locale === 'en' ? '7 days (recommended)' : '7 أيام (موصى به)'}</option>
              <option value={14}>{locale === 'en' ? '14 days' : '14 يوماً'}</option>
              <option value={30}>{locale === 'en' ? '30 days' : '30 يوماً'}</option>
            </select>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={() => { if (!submittingRef.current) { handleReset(); onClose(); } }}
              disabled={isLoading}
              className="px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-300 text-xs font-bold transition"
            >
              {locale === 'en' ? 'Cancel' : 'إلغاء'}
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {isLoading ? (locale === 'en' ? 'Creating...' : 'جاري الإنشاء...') : (locale === 'en' ? 'Create and send invitation' : 'إنشاء وإرسال الدعوة')}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};
