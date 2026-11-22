import React, { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { platformApi } from '../../services/api';
import { refreshAfterAcademicWrite } from './academicWriteFeedback';
import { useAcademicMutationContext } from './academicMutationContext';
import { assignableTeachingCourses } from './academicTeachingEligibility';
import type { TeacherAssignment, TeacherAssignmentRole, User, Subject, Classroom, Course, Term } from '../../types';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';

interface Props {
  teacherAssignments: TeacherAssignment[];
  teachers: User[];
  subjects: Subject[];
  classrooms: Classroom[];
  courses: Course[];
  terms: Term[];
  onRefresh: () => Promise<void>;
}

export const AcademicTeacherAssignmentsSection: React.FC<Props> = ({
  teacherAssignments, teachers, subjects, classrooms, courses, terms, onRefresh,
}) => {

  const [isAddAssignmentOpen, setIsAddAssignmentOpen] = useState(false);
  const [newAssignTeacherId, setNewAssignTeacherId] = useState('');
  const [newAssignSubjectId, setNewAssignSubjectId] = useState('');
  const [newAssignClassroomId, setNewAssignClassroomId] = useState('');
  const [newAssignCourseId, setNewAssignCourseId] = useState('');
  const [newAssignRole, setNewAssignRole] = useState<TeacherAssignmentRole>('PRIMARY_TEACHER');
  const [newAssignHours, setNewAssignHours] = useState(4);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const beginMutationContext = useAcademicMutationContext();
  const eligibleCourses = assignableTeachingCourses(courses, terms, subjects, classrooms);

  const applyAssignmentCourse = (courseId: string) => {
    setNewAssignCourseId(courseId);
    const course = courses.find((item) => item.id === courseId);
    if (!course) {
      setNewAssignSubjectId('');
      setNewAssignClassroomId('');
      return;
    }
    setNewAssignSubjectId(course.subjectId);
    setNewAssignClassroomId(course.classroomId);
  };

  const openCreate = () => {
    const course = eligibleCourses[0];
    if (!course || !teachers.length) return;
    applyAssignmentCourse(course.id);
    setNewAssignTeacherId(teachers[0].id);
    setNewAssignRole('PRIMARY_TEACHER');
    setNewAssignHours(4);
    setIsAddAssignmentOpen(true);
  };

  const handleCreateTeacherAssignment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const course = eligibleCourses.find((item) => item.id === newAssignCourseId);
    const term = course && terms.find((item) => item.id === course.termId);
    const hours = Number(newAssignHours);
    if (!course || !term || !teachers.some((teacher) => teacher.id === newAssignTeacherId)
      || !Number.isInteger(hours) || hours < 1 || hours > 40) {
      alert('اختر معلمًا ومقررًا صحيحين وحدد نصابًا أسبوعيًا من 1 إلى 40 ساعة.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.createTeacherAssignment({
        teacherId: newAssignTeacherId,
        subjectId: course.subjectId,
        classroomId: course.classroomId,
        courseId: course.id,
        academicYearId: term.academicYearId,
        role: newAssignRole,
        weeklyHours: hours,
        status: 'ACTIVE',
      });
      setIsAddAssignmentOpen(false);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر تكليف المعلم');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleDeleteTeacherAssignment = async (id: string) => {
    if (pending.current || !window.confirm('هل أنت متأكد من إلغاء تكليف المعلم؟')) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.deleteTeacherAssignment(id);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر حذف التكليف');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleToggleTeacherAssignment = async (assignment: TeacherAssignment) => {
    if (pending.current) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.updateTeacherAssignment(assignment.id, {
        status: assignment.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
      });
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر تحديث حالة التكليف');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" aria-label="تكليف المعلمين" dir="rtl">
      <button type="button" onClick={openCreate} disabled={saving || !eligibleCourses.length || !teachers.length}
        title={!eligibleCourses.length || !teachers.length ? 'أضف معلمًا ومقررًا قبل التكليف، وتأكد من اكتمال مراجع المقرر' : undefined}
        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex gap-1.5 items-center disabled:opacity-50">
        <Plus className="w-3.5 h-3.5" /> تكليف معلم جديد
      </button>
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-3xl border border-slate-800 bg-slate-900/60">
            <table className="w-full text-right text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="px-6 py-4">المعلم</th>
                  <th className="px-6 py-4">المادة الدراسية</th>
                  <th className="px-6 py-4">الشعبة / الصف</th>
                  <th className="px-6 py-4">المقرر المرتبط</th>
                  <th className="px-6 py-4">الدور والتكليف</th>
                  <th className="px-6 py-4">النصاب الأسبوعي</th>
                  <th className="px-6 py-4">الحالة</th>
                  <th className="px-6 py-4 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {teacherAssignments.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-slate-500 italic">
                      لا توجد تكليفات معلمين مسجلة حالياً
                    </td>
                  </tr>
                ) : (
                  teacherAssignments.map((ta) => (
                    <tr key={ta.id} className="hover:bg-slate-800/30 transition">
                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-100">{ta.teacherName}</div>
                        <div className="text-[11px] text-slate-500">{ta.teacherEmail}</div>
                      </td>
                      <td className="px-6 py-4 font-semibold text-emerald-400">{ta.subjectName}</td>
                      <td className="px-6 py-4 font-medium text-slate-200">{ta.classroomName}</td>
                      <td className="px-6 py-4 text-slate-400">{ta.courseTitle || '—'}</td>
                      <td className="px-6 py-4">
                        <Badge variant={ta.role === 'PRIMARY_TEACHER' ? 'emerald' : 'blue'} size="sm">
                          {ta.role === 'PRIMARY_TEACHER' ? 'معلم أساسي' : ta.role === 'ASSISTANT_TEACHER' ? 'معلم مساعد' : 'معلم بديل'}
                        </Badge>
                      </td>
                      <td className="px-6 py-4 font-mono">{ta.weeklyHours} ساعات</td>
                      <td className="px-6 py-4">
                        <Badge variant={ta.status === 'ACTIVE' ? 'emerald' : 'slate'} size="sm">
                          {ta.status === 'ACTIVE' ? 'نشط' : 'معلق'}
                        </Badge>
                      </td>
                      <td className="px-6 py-4 text-left">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => handleToggleTeacherAssignment(ta)} disabled={saving}
                            className="px-2 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 transition"
                            title={ta.status === 'ACTIVE' ? 'تعليق التكليف' : 'إعادة تفعيل التكليف'}
                          >
                            {ta.status === 'ACTIVE' ? 'تعليق' : 'تفعيل'}
                          </button>
                          <button
                            onClick={() => handleDeleteTeacherAssignment(ta.id)} disabled={saving}
                            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition"
                            title="حذف التكليف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      {/* Add Teacher Assignment Modal */}
      <Modal isOpen={isAddAssignmentOpen} isBusy={saving} onClose={() => { if (!saving) setIsAddAssignmentOpen(false); }} title="تكليف معلم بمادة وشعبة">
        <form onSubmit={handleCreateTeacherAssignment} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">المقرر والفصل الدراسي:</label>
            <select
              required
              value={newAssignCourseId}
              onChange={(e) => applyAssignmentCourse(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="">اختر مقررًا</option>
              {eligibleCourses.map((course) => {
                const term = terms.find((item) => item.id === course.termId);
                return <option key={course.id} value={course.id}>{course.title} — {term?.name || 'فصل غير معروف'}</option>;
              })}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">المعلم:</label>
            <select
              value={newAssignTeacherId}
              onChange={(e) => setNewAssignTeacherId(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-amber-500 focus:outline-none"
            >
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fullName} ({t.email})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">المادة الدراسية:</label>
              <select
                disabled
                value={newAssignSubjectId}
                onChange={(e) => setNewAssignSubjectId(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-amber-500 focus:outline-none"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">الشعبة الدراسية:</label>
              <select
                disabled
                value={newAssignClassroomId}
                onChange={(e) => setNewAssignClassroomId(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-amber-500 focus:outline-none"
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
              <label className="block text-xs font-semibold text-slate-300 mb-1">طبيعة الدور:</label>
              <select
                value={newAssignRole}
                onChange={(e) => setNewAssignRole(e.target.value as TeacherAssignmentRole)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-amber-500 focus:outline-none"
              >
                <option value="PRIMARY_TEACHER">معلم أساسي (Primary)</option>
                <option value="ASSISTANT_TEACHER">معلم مساعد (Assistant)</option>
                <option value="SUBSTITUTE">معلم بديل (Substitute)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">النصاب الأسبوعي (ساعات):</label>
              <input
                type="number"
                min={1}
                max={40}
                value={newAssignHours}
                onChange={(e) => setNewAssignHours(Number(e.target.value))}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => setIsAddAssignmentOpen(false)} disabled={saving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={saving}
              className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold"
            >
              {saving ? "جارٍ الحفظ..." : "حفظ التكليف"}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
};
