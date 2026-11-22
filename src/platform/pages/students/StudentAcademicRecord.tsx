import React from 'react';
import { BookOpen } from 'lucide-react';
import type { StudentDossier } from '../../types';

interface StudentAcademicRecordProps {
  dossier: Pick<StudentDossier, 'academicCourses' | 'academicStats'>;
}

type AcademicCourse = NonNullable<StudentDossier['academicCourses']>[number];

const renderAcademicCourse = (course: AcademicCourse) => (
  <div
    key={course.id}
    className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
  >
    <div>
      <p className="font-bold text-slate-100">{course.title}</p>
      <p className="text-[10px] text-slate-400 mt-0.5">
        {course.subjectName ? `${course.subjectName} • ` : ''}
        {course.teacherName ? `المعلم: ${course.teacherName}` : 'بدون معلم محدد'}
      </p>
    </div>
    <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 font-mono text-[10px]">
      {course.classroomName || course.termName || 'مقرر دراسي'}
    </span>
  </div>
);

const renderAcademicStatistics = (dossier: StudentAcademicRecordProps['dossier'], courses: AcademicCourse[]) => (
  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
    <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
      <span className="text-[10px] text-slate-500 block">المقررات المسجلة</span>
      <p className="text-sm font-black text-slate-100 mt-0.5">{courses.length} مقرر</p>
    </div>
    <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
      <span className="text-[10px] text-slate-500 block">إجمالي المقررات النشطة</span>
      <p className="text-sm font-black text-slate-100 mt-0.5">{dossier.academicStats?.enrolledCoursesCount ?? 0}</p>
    </div>
    <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
      <span className="text-[10px] text-slate-500 block">التسليمات المنجزة</span>
      <p className="text-sm font-black text-emerald-400 mt-0.5">{dossier.academicStats?.submissionsCount ?? 0}</p>
    </div>
    <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
      <span className="text-[10px] text-slate-500 block">المعدل الأكاديمي العام</span>
      <p className="text-sm font-black text-blue-400 mt-0.5">{dossier.academicStats?.averageScore ?? 0}%</p>
    </div>
  </div>
);

export const StudentAcademicRecord = ({ dossier }: StudentAcademicRecordProps) => {
  const courses = dossier.academicCourses ?? [];
  return (
    <div className="bg-slate-950/40 p-4 rounded-xl border border-slate-800/80 space-y-3">
      <h3 className="text-xs font-bold text-slate-100 flex items-center gap-2 border-b border-slate-800 pb-2">
        <BookOpen className="w-4 h-4 text-blue-400" />
        <span>السجل الأكاديمي الأساسي والمقررات الدراسية</span>
      </h3>
      {renderAcademicStatistics(dossier, courses)}

      {courses.length === 0 ? (
        <p className="text-slate-500 py-2">لا توجد مقررات دراسية مرتبطة بقيد الطالب النشط حالياً</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">{courses.map(renderAcademicCourse)}</div>
      )}
    </div>
  );
};
