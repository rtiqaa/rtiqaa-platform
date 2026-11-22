import React from 'react';
import { Modal } from '../Modal';
import type { Classroom, UserRole } from '../../types';
import type { PlatformLocale } from '../usePlatformLocale.ts';

// Institution registration form is presentational. The owning page retains
// authorization, tenant-scoped creation and mutation/error handling.
interface UserCreationModalProps {
  isOpen: boolean;
  locale: PlatformLocale;
  isBusy: boolean;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void | Promise<void>;
  classrooms: Classroom[];
  newRole: UserRole;
  setNewRole: (role: UserRole) => void;
  newFullName: string;
  setNewFullName: (name: string) => void;
  newEmail: string;
  setNewEmail: (email: string) => void;
  newClassroomId: string;
  setNewClassroomId: (classroomId: string) => void;
  newStudentIdNumber: string;
  setNewStudentIdNumber: (number: string) => void;
  newSpecialization: string;
  setNewSpecialization: (specialization: string) => void;
}

export const UserCreationModal: React.FC<UserCreationModalProps> = ({
  isOpen, locale, isBusy, onClose, onSubmit, classrooms,
  newRole, setNewRole, newFullName, setNewFullName, newEmail, setNewEmail,
  newClassroomId, setNewClassroomId,
  newStudentIdNumber, setNewStudentIdNumber, newSpecialization, setNewSpecialization,
}) => (
    <Modal isOpen={isOpen} isBusy={isBusy} onClose={onClose} title={locale === 'en' ? 'Add organization member' : 'إضافة عضو إلى المؤسسة'}>
        <form onSubmit={onSubmit} className="space-y-4 text-sm">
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
                  onClick={() => setNewRole(r.id as UserRole)}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    newRole === r.id
                      ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {locale === 'en' ? r.labelEn : r.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Full name *' : 'الاسم الكامل *'}</label>
            <input
              type="text"
              required
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder={locale === 'en' ? 'Full name' : 'الاسم الكامل للمستخدم'}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Email address *' : 'البريد الإلكتروني *'}</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="user@example.org"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-400">
              {locale === 'en' ? 'Phone numbers are account-owned and can be added only after verification by the owner.' : 'رقم الهاتف لا يُضاف تلقائيًا إلى الهوية. يمكن لصاحب الحساب ربطه بعد التحقق منه.'}
            </div>
          </div>

          {newRole === 'STUDENT' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Section' : 'الشعبة الدراسية'}</label>
                <select
                  value={newClassroomId}
                  onChange={(e) => setNewClassroomId(e.target.value)}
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
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Student ID' : 'الرقم الأكاديمي'}</label>
                <input
                  type="text"
                  value={newStudentIdNumber}
                  onChange={(e) => setNewStudentIdNumber(e.target.value)}
                  placeholder={locale === 'en' ? 'STU-2026-001' : 'STD-2026-001'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {newRole === 'TEACHER' && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">{locale === 'en' ? 'Academic specialization' : 'المسار والتخصص الأكاديمي'}</label>
              <input
                type="text"
                value={newSpecialization}
                onChange={(e) => setNewSpecialization(e.target.value)}
                placeholder={locale === 'en' ? 'Example: Mathematics teacher' : 'مثال: معلم الرياضيات والفيزياء'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          {newRole === 'PARENT' && <p className="text-xs text-slate-400">{locale === 'en' ? 'Guardians can be linked to learners from the Student Information System (SIS) after membership creation.' : 'يمكن ربط ولي الأمر بأبنائه من شؤون الطلاب (SIS) بعد إنشاء العضوية.'}</p>}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-300 text-xs font-bold transition"
            >
              {locale === 'en' ? 'Cancel' : 'إلغاء'}
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition shadow-lg shadow-emerald-500/20"
            >
              {locale === 'en' ? 'Save account' : 'حفظ الحساب'}
            </button>
          </div>
        </form>
      </Modal>

);
