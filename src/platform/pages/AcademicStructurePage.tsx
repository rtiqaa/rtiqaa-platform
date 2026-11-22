import React, { useEffect, useState } from 'react';
import { platformApi } from '../services/api';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { useAcademicStructureData } from './academic/useAcademicStructureData';
import type { AcademicDomain } from './academic/academicDataLoaders';
import { academicViewScopeKey } from './academic/academicRequestGate';
import { AcademicCalendarSection } from './academic/AcademicCalendarSection';
import { AcademicGradesClassroomsSection } from './academic/AcademicGradesClassroomsSection';
import { AcademicSubjectsSection } from './academic/AcademicSubjectsSection';
import { AcademicTeacherAssignmentsSection } from './academic/AcademicTeacherAssignmentsSection';
import { AcademicStudentEnrollmentsSection } from './academic/AcademicStudentEnrollmentsSection';
import { AcademicParentLinksSection } from './academic/AcademicParentLinksSection';
import { Calendar, Layers, BookOpen, GraduationCap, HeartHandshake, UserCheck } from 'lucide-react';

const AcademicStructureContent: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AcademicDomain>('calendar');
  const { dataFor, statuses, refresh } = useAcademicStructureData();
  const data = dataFor(activeTab);
  const { years, terms, grades, classrooms, subjects, teacherAssignments,
    studentEnrollments, parentLinks, teachers, students, parents, courses } = data;
  const current = statuses[activeTab];

  useEffect(() => {
    void refresh(activeTab).catch(() => {});
  }, [activeTab, refresh]);

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white">النواة والهيكل الأكاديمي الشامل</h2>
          <p className="text-xs sm:text-sm text-slate-400">
            إدارة التقويم، المراحل والشعب، المواد، تكليف المعلمين، وتسجيل وقيد الطلاب.
          </p>
        </div>

      </div>

      {/* Both navigation surfaces update the same active domain. */}
      <div className="sm:hidden space-y-1">
        <label htmlFor="academic-section" className="block text-xs font-semibold text-slate-300">القسم الأكاديمي</label>
        <select id="academic-section" value={activeTab}
          onChange={(event) => setActiveTab(event.target.value as AcademicDomain)}
          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-slate-100">
          <option value="calendar">التقويم والسنوات</option>
          <option value="grades_classrooms">المراحل والشعب</option>
          <option value="subjects">المواد الدراسية</option>
          <option value="teacher_assignments">تكليف المعلمين</option>
          <option value="student_enrollments">قيد الطلاب</option>
          <option value="parent_links">أولياء الأمور والطلاب</option>
        </select>
      </div>
      <div className="hidden sm:flex items-center gap-2 overflow-x-auto pb-2 border-b border-slate-800">
        <button
          onClick={() => setActiveTab('calendar')}
          className={`px-4 py-2.5 rounded-xl font-bold text-xs transition flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'calendar'
              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <Calendar className="w-4 h-4" />
          التقويم والسنوات {statuses.calendar.loaded ? '(' + dataFor('calendar').years.length + ')' : ''}
        </button>

        <button
          onClick={() => setActiveTab('grades_classrooms')}
          className={`px-4 py-2.5 rounded-xl font-bold text-xs transition flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'grades_classrooms'
              ? 'bg-blue-500/10 text-blue-400 border border-blue-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <Layers className="w-4 h-4" />
          المراحل والشعب {statuses.grades_classrooms.loaded ? `(${dataFor('grades_classrooms').grades.length} مراحل / ${dataFor('grades_classrooms').classrooms.length} شعبة)` : ''}
        </button>

        <button
          onClick={() => setActiveTab('subjects')}
          className={`px-4 py-2.5 rounded-xl font-bold text-xs transition flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'subjects'
              ? 'bg-purple-500/10 text-purple-400 border border-purple-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          المواد الدراسية {statuses.subjects.loaded ? '(' + dataFor('subjects').subjects.length + ')' : ''}
        </button>

        <button
          onClick={() => setActiveTab('teacher_assignments')}
          className={`px-4 py-2.5 rounded-xl font-bold text-xs transition flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'teacher_assignments'
              ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          تكليف المعلمين {statuses.teacher_assignments.loaded ? '(' + dataFor('teacher_assignments').teacherAssignments.length + ')' : ''}
        </button>

        <button
          onClick={() => setActiveTab('student_enrollments')}
          className={`px-4 py-2.5 rounded-xl font-bold text-xs transition flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'student_enrollments'
              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <GraduationCap className="w-4 h-4" />
          تسجيل وقيد الطلاب {statuses.student_enrollments.loaded ? '(' + dataFor('student_enrollments').studentEnrollments.length + ')' : ''}
        </button>

        <button
          onClick={() => setActiveTab('parent_links')}
          className={`px-4 py-2.5 rounded-xl font-bold text-xs transition flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'parent_links'
              ? 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <HeartHandshake className="w-4 h-4" />
          أولياء الأمور والطلاب {statuses.parent_links.loaded ? '(' + dataFor('parent_links').parentLinks.length + ')' : ''}
        </button>
      </div>

      {current.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
          <span>{current.error}{current.loaded && ' تعرض آخر بيانات محمّلة بنجاح لهذا القسم.'}</span>
          <button type="button" disabled={current.loading}
            onClick={() => { void refresh(activeTab).catch(() => {}); }}
            className="rounded-lg border border-rose-500/40 px-3 py-1.5 font-semibold disabled:opacity-50">إعادة المحاولة</button>
        </div>
      )}
      {current.loading && current.loaded && (
        <p role="status" className="text-xs text-slate-400">جارٍ تحديث بيانات القسم…</p>
      )}
      {!current.loaded && !current.error && (
        <div role="status" className="min-h-[220px] flex items-center justify-center gap-3 text-sm text-slate-400">
          <span className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" />
          جارٍ تحميل بيانات القسم…
        </div>
      )}
      {current.loaded && (
        <>
      {/* Calendar owns its mutations, dialogs, and presentation. */}
      {activeTab === 'calendar' && <AcademicCalendarSection years={years} terms={terms} onRefresh={() => refresh('calendar')} />}

      {/* Grade and classroom state, mutations and forms are independently owned. */}
      {activeTab === 'grades_classrooms' && (
        <AcademicGradesClassroomsSection grades={grades} classrooms={classrooms} onRefresh={() => refresh('grades_classrooms')} />
      )}

      {/* Subject CRUD and presentation are independently owned. */}
      {activeTab === 'subjects' && <AcademicSubjectsSection subjects={subjects} onRefresh={() => refresh('subjects')} />}

      {/* Teaching assignment creation, status transitions and list are owned by the teaching module. */}
      {activeTab === 'teacher_assignments' && (
        <AcademicTeacherAssignmentsSection teacherAssignments={teacherAssignments} teachers={teachers}
          subjects={subjects} classrooms={classrooms} courses={courses} terms={terms}
          onRefresh={() => refresh('teacher_assignments')} />
      )}

      {/* Student enrollment forms and list live in the institutional enrollment module. */}
      {activeTab === 'student_enrollments' && (
        <AcademicStudentEnrollmentsSection studentEnrollments={studentEnrollments} students={students}
          years={years} classrooms={classrooms} onRefresh={() => refresh('student_enrollments')} />
      )}

      {/* Parent relationship records and link operations stay behind their own API boundary. */}
      {activeTab === 'parent_links' && (
        <AcademicParentLinksSection parentLinks={parentLinks} parents={parents} students={students}
          onRefresh={() => refresh('parent_links')} />
      )}


        </>
      )}
    </div>
  );
};

// Remount all cached data when the account, tenant, membership, role, or
// API session changes. Old responses cannot write into a new scope.
export const AcademicStructurePage: React.FC = () => {
  const { activeContext, user, tenantSlug } = usePlatformAuth();
  if (!user || activeContext?.type !== 'ORGANIZATION' || !activeContext.organizationId) {
    return <div role="alert" className="p-6 text-slate-300">اختر مؤسسة تعليمية لعرض الهيكل الأكاديمي.</div>;
  }
  const scopeKey = academicViewScopeKey({
    userId: user.id,
    organizationId: activeContext.organizationId,
    membershipId: activeContext.membershipId,
    role: activeContext.role,
    tenantSlug,
    sessionGeneration: platformApi.getSessionGeneration(),
  });
  return <AcademicStructureContent key={scopeKey} />;
};
