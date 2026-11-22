import type { AttendanceRecord } from './types.ts';

// Receives records already scoped by the caller; owns no state or policies.
export const attendanceStatistics = (records: readonly Pick<AttendanceRecord, 'status'>[]) => {
  const totalDays = records.length;
  const presentDays = records.filter((r) => r.status === 'PRESENT').length;
  const absentDays = records.filter((r) => r.status === 'ABSENT').length;
  const lateDays = records.filter((r) => r.status === 'LATE').length;
  const excusedDays = records.filter((r) => r.status === 'EXCUSED').length;
  const attendanceRate =
    totalDays > 0 ? Math.round(((presentDays + lateDays + excusedDays) / totalDays) * 100) : 100;
  return { totalDays, presentDays, absentDays, lateDays, excusedDays, attendanceRate };
};

export const studentAttendanceSummary = (studentId: string, records: AttendanceRecord[]) => {
  const { totalDays, presentDays, absentDays, lateDays, excusedDays, attendanceRate } = attendanceStatistics(records);

  return {
    studentId,
    totalDays,
    total: totalDays,
    presentDays,
    present: presentDays,
    absentDays,
    absent: absentDays,
    lateDays,
    late: lateDays,
    excusedDays,
    excused: excusedDays,
    attendanceRate,
    records: records.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
  };
};
