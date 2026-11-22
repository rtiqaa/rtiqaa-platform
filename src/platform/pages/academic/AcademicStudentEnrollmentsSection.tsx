import React, { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { platformApi } from '../../services/api';
import { refreshAfterAcademicWrite } from './academicWriteFeedback';
import { useAcademicMutationContext } from './academicMutationContext';
import type { StudentEnrollment, StudentEnrollmentStatus, AcademicYear, Classroom, User } from '../../types';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';

interface Props {
  studentEnrollments: StudentEnrollment[];
  students: User[];
  years: AcademicYear[];
  classrooms: Classroom[];
  onRefresh: () => Promise<void>;
}

// Institutional enrollment UI delegates all integrity and authorization decisions to the existing API.
export const AcademicStudentEnrollmentsSection: React.FC<Props> = ({
  studentEnrollments, students, years, classrooms, onRefresh,
}) => {
  // Student Enrollment
  const [newEnrStudentId, setNewEnrStudentId] = useState('');
  const [newEnrClassroomId, setNewEnrClassroomId] = useState('');
  const [newEnrYearId, setNewEnrYearId] = useState('');
  const [newEnrRollNumber, setNewEnrRollNumber] = useState('');
  const [newEnrStatus, setNewEnrStatus] = useState<StudentEnrollmentStatus>('ACTIVE');
  const [isAddEnrollmentOpen, setIsAddEnrollmentOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const beginMutationContext = useAcademicMutationContext();

  const openCreate = () => {
    if (!students.length || !years.length || !classrooms.length) return;
    setNewEnrStudentId(students[0].id);
    setNewEnrYearId(years.find((year) => year.isCurrent)?.id ?? years[0].id);
    setNewEnrClassroomId(classrooms[0].id);
    setNewEnrRollNumber('');
    setNewEnrStatus('ACTIVE');
    setIsAddEnrollmentOpen(true);
  };

  const handleCreateEnrollment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    if (!students.some((student) => student.id === newEnrStudentId)
      || !classrooms.some((classroom) => classroom.id === newEnrClassroomId)
      || !years.some((year) => year.id === newEnrYearId)) {
      alert('اختر طالبًا وسنة أكاديمية وشعبة صحيحة.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.createStudentEnrollment({
        studentId: newEnrStudentId,
        classroomId: newEnrClassroomId,
        academicYearId: newEnrYearId,
        rollNumber: newEnrRollNumber.trim() || undefined,
        status: newEnrStatus,
      });
      setIsAddEnrollmentOpen(false);
      setNewEnrRollNumber('');
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر تسجيل الطالب');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleDeleteEnrollment = async (id: string) => {
    if (pending.current || !window.confirm('هل أنت متأكد من إلغاء قيد هذا الطالب؟')) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.deleteStudentEnrollment(id);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر إلغاء القيد');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <section aria-label="قيد الطلاب" className="space-y-4" dir="rtl">
      <button type="button" onClick={openCreate} disabled={saving || !students.length || !years.length || !classrooms.length}
        title={!students.length || !years.length || !classrooms.length ? 'أضف طالبًا وسنة أكاديمية وشعبة أولًا' : undefined}
        className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs flex gap-1.5 items-center disabled:opacity-50">
        <Plus className="w-3.5 h-3.5" /> تسجيل وقيد طالب
      </button>
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-3xl border border-slate-800 bg-slate-900/60">
            <table className="w-full text-right text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="px-6 py-4">الطالب</th>
                  <th className="px-6 py-4">رقم القيد / الهوية</th>
                  <th className="px-6 py-4">المرحلة الدراسية</th>
                  <th className="px-6 py-4">الشعبة الحالية</th>
                  <th className="px-6 py-4">رقم المقعد</th>
                  <th className="px-6 py-4">حالة القيد</th>
                  <th className="px-6 py-4">تاريخ التسجيل</th>
                  <th className="px-6 py-4 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {studentEnrollments.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-slate-500 italic">
                      لا توجد قيود تسجيل طلاب مسجلة حالياً
                    </td>
                  </tr>
                ) : (
                  studentEnrollments.map((enr) => (
                    <tr key={enr.id} className="hover:bg-slate-800/30 transition">
                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-100">{enr.studentName}</div>
                        <div className="text-[11px] text-slate-500">{enr.studentEmail}</div>
                      </td>
                      <td className="px-6 py-4 font-mono text-slate-300">{enr.studentIdNumber || '—'}</td>
                      <td className="px-6 py-4 text-slate-300">{enr.gradeLevelName || '—'}</td>
                      <td className="px-6 py-4 font-bold text-emerald-400">{enr.classroomName}</td>
                      <td className="px-6 py-4 font-mono text-slate-400">{enr.rollNumber || '—'}</td>
                      <td className="px-6 py-4">
                        <Badge
                          variant={
                            enr.status === 'ACTIVE'
                              ? 'emerald'
                              : enr.status === 'TRANSFERRED'
                              ? 'amber'
                              : enr.status === 'GRADUATED'
                              ? 'blue'
                              : 'rose'
                          }
                          size="sm"
                        >
                          {enr.status === 'ACTIVE'
                            ? 'مقيد ونشط'
                            : enr.status === 'TRANSFERRED'
                            ? 'منقول'
                            : enr.status === 'GRADUATED'
                            ? 'متخرج'
                            : 'موقوف'}
                        </Badge>
                      </td>
                      <td className="px-6 py-4 text-[11px] text-slate-400">{new Date(enr.enrolledAt).toLocaleDateString('ar-SA')}</td>
                      <td className="px-6 py-4 text-left">
                        <button
                          onClick={() => handleDeleteEnrollment(enr.id)} disabled={saving}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition"
                          title="إلغاء القيد"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      {/* Add Student Enrollment Modal */}
      <Modal isOpen={isAddEnrollmentOpen} isBusy={saving} onClose={() => { if (!saving) setIsAddEnrollmentOpen(false); }} title="تسجيل وقيد طالب في شعبة">
        <form onSubmit={handleCreateEnrollment} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">الطالب:</label>
            <select
              value={newEnrStudentId}
              onChange={(e) => setNewEnrStudentId(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.studentIdNumber || s.email})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">السنة الأكاديمية:</label>
              <select
                value={newEnrYearId}
                onChange={(e) => setNewEnrYearId(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name} {y.isCurrent ? '(الحالية)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">الشعبة المسجّل بها:</label>
              <select
                value={newEnrClassroomId}
                onChange={(e) => setNewEnrClassroomId(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">رقم المقعد / التسلسل (Roll Number):</label>
              <input
                type="text"
                value={newEnrRollNumber}
                onChange={(e) => setNewEnrRollNumber(e.target.value)}
                placeholder="مثال: 10A-05"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">حالة القيد:</label>
              <select
                value={newEnrStatus}
                onChange={(e) => setNewEnrStatus(e.target.value as StudentEnrollmentStatus)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="ACTIVE">مقيد ونشط (Active)</option>
                <option value="TRANSFERRED">منقول (Transferred)</option>
                <option value="SUSPENDED">موقوف (Suspended)</option>
                <option value="GRADUATED">متخرج (Graduated)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => setIsAddEnrollmentOpen(false)} disabled={saving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={saving}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              {saving ? 'جارٍ الحفظ...' : 'تسجيل الطالب'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
};
