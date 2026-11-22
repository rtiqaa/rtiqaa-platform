import React from 'react';
import { BookOpen, ClipboardList, GraduationCap, Layers, Percent, Users } from 'lucide-react';
import { StatCard } from './StatCard';
import { adminDashboardMessages, formatDashboardDateOnly } from './adminDashboardMessages';
import type { AdminDashboardStats } from './adminDashboardTypes';
import type { PlatformLocale } from './usePlatformLocale.ts';

interface AdminDashboardMetricsProps {
  locale: PlatformLocale;
  stats: AdminDashboardStats;
}

const hasOnlyExcusedAttendance = (stats: AdminDashboardStats) =>
  stats.attendanceEligibleRecordCount === 0 && (stats.attendanceRecordCount ?? 0) > 0;

const formatAttendanceRecordSubtitle = (
  stats: AdminDashboardStats,
  copy: (typeof adminDashboardMessages)[PlatformLocale],
  number: (value: number | null | undefined) => string,
  attendanceDate: string | null,
) => copy.attendanceRecords
  .replace('{count}', number(stats.attendanceEligibleRecordCount))
  .replace('{present}', number(stats.presentOrLateRecords))
  .replace('{date}', attendanceDate || '—');

const getAttendanceSubtitle = (
  stats: AdminDashboardStats,
  copy: (typeof adminDashboardMessages)[PlatformLocale],
  number: (value: number | null | undefined) => string,
  attendanceDate: string | null,
) => {
  if (stats.attendanceRecordCount === 0) {
    return attendanceDate ? `${copy.noAttendance}: ${attendanceDate}` : copy.noAttendance;
  }
  if (hasOnlyExcusedAttendance(stats)) return copy.attendanceAllExcused;
  if (stats.attendanceEligibleRecordCount == null) return copy.noAttendance;
  return formatAttendanceRecordSubtitle(stats, copy, number, attendanceDate);
};

export const AdminDashboardMetrics: React.FC<AdminDashboardMetricsProps> = ({
  locale,
  stats,
}) => {
  const copy = adminDashboardMessages[locale];
  const number = (value: number | null | undefined) =>
    value == null ? '—' : new Intl.NumberFormat(locale).format(value);
  const attendanceDate = stats.attendanceDate
    ? formatDashboardDateOnly(stats.attendanceDate, locale, stats.timezone)
    : null;

  const attendanceSubtitle = getAttendanceSubtitle(
    stats,
    copy,
    number,
    attendanceDate,
  );

  return (
    <section aria-labelledby="dashboard-metrics-heading" className="space-y-3">
      <h3 id="dashboard-metrics-heading" className="sr-only">{copy.title}</h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-6">
        <StatCard
          compact
          title={copy.students}
          value={number(stats.totalStudents)}
          subtitle={copy.studentsNote.replace('{count}', number(stats.studentMembershipCount))}
          icon={GraduationCap}
          color="emerald"
        />
        <StatCard
          compact
          title={copy.teachers}
          value={number(stats.totalTeachers)}
          subtitle={copy.teachersNote.replace('{count}', number(stats.teacherMembershipCount))}
          icon={Users}
          color="blue"
        />
        <StatCard
          compact
          title={copy.courses}
          value={number(stats.totalCourses)}
          subtitle={copy.coursesNote}
          icon={BookOpen}
          color="purple"
        />
        <StatCard
          compact
          title={copy.classrooms}
          value={number(stats.totalClassrooms)}
          subtitle={copy.classroomsNote}
          icon={Layers}
          color="cyan"
        />
        <StatCard
          compact
          title={copy.assignments}
          value={number(stats.totalAssignments)}
          subtitle={copy.assignmentsNote}
          icon={ClipboardList}
          color="amber"
        />
        <StatCard
          compact
          title={copy.attendance}
          value={stats.attendanceRate == null ? '—' : `${number(stats.attendanceRate)}%`}
          subtitle={attendanceSubtitle}
          icon={Percent}
          color="amber"
        />
      </div>
    </section>
  );
};
