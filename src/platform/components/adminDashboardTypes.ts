import type { PlatformPage } from '../types';

export interface RecentAuditLog {
  id: string;
  action: string;
  userEmail?: string | null;
  timestamp: string;
}

export interface AdminDashboardStats {
  totalStudents?: number;
  totalTeachers?: number;
  totalCourses?: number;
  totalClassrooms?: number;
  totalAssignments?: number;
  studentMembershipCount?: number;
  teacherMembershipCount?: number;
  attendanceRate?: number | null;
  attendanceRecordCount?: number;
  attendanceDate?: string;
  attendanceEligibleRecordCount?: number;
  presentOrLateRecords?: number;
  generatedAt?: string;
  timezone?: string;
  recentLogs?: RecentAuditLog[];
}

export interface AdminDashboardPageProps {
  onNavigate: (page: PlatformPage) => void;
}
