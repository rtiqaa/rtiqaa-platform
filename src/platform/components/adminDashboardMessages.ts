import type { PlatformLocale } from './usePlatformLocale.ts';

export const adminDashboardMessages = {
  ar: {
    badge: 'لوحة القيادة الإدارية • SIS / LMS',
    title: 'نظرة عامة على الأداء المدرسي والأكاديمي',
    description: 'مؤشرات المؤسسة التعليمية وسجلات الحضور المتاحة، مع اختصارات للمهام الإدارية.',
    addUser: 'إضافة مستخدم',
    importStudents: 'استيراد الطلاب (CSV)',
    refresh: 'تحديث البيانات',
    refreshing: 'جارٍ التحديث…',
    lastUpdated: 'آخر تحميل للبيانات',
    loading: 'جارٍ تحميل لوحة التحكم…',
    loadError: 'تعذر تحميل بيانات لوحة التحكم. تحقق من الاتصال ثم أعد المحاولة.',
    retry: 'إعادة المحاولة',
    refreshError: 'تعذر تحديث البيانات. ما زالت البيانات السابقة ظاهرة.',
    students: 'الطلاب النشطون',
    studentsNote: 'من أصل {count} عضوية طلابية',
    teachers: 'المعلمون النشطون',
    teachersNote: 'من أصل {count} عضوية تعليمية',
    courses: 'المقررات الدراسية',
    coursesNote: 'المقررات المسجلة',
    classrooms: 'الصفوف الدراسية',
    classroomsNote: 'الصفوف المسجلة',
    assignments: 'الواجبات والتقييمات',
    assignmentsNote: 'الواجبات المسجلة',
    attendance: 'حضور اليوم',
    noAttendance: 'لا توجد سجلات حضور لهذا اليوم',
    attendanceRecords: '{present} من {count} سجل غير معذور في {date}',
    attendanceAllExcused: 'سجلات اليوم المتاحة كلها معذورة',
    auditShowAll: 'عرض آخر 50 عملية',
    auditShowRecent: 'عرض آخر العمليات',
    auditLoading: 'جارٍ تحميل سجل العمليات…',
    auditLoadError: 'تعذر تحميل سجل العمليات.',
    auditRetry: 'إعادة المحاولة',
    academicAnalytics: 'التحليلات الأكاديمية ونظام التدخل المبكر',
    quickActions: 'وصول سريع',
    modulesTitle: 'وحدات المؤسسة المتاحة',
    modulesCount: '{count} وحدة متاحة',
    modulesDescription: 'افتح صفحة كل وحدة لإدارة سجلاتها وإجراءاتها بصلاحياتها الخاصة.',
    openStudents: 'إدارة الطلاب',
    openAttendance: 'الحضور والغياب',
    openCourses: 'المقررات',
    openAssignments: 'الواجبات والتقييمات',
    structure: 'الهيكل والصفوف الدراسية',
    viewAll: 'عرض الكل',
    noClassrooms: 'لا توجد صفوف دراسية مسجلة بعد',
    capacity: 'السعة',
    capacityUnknown: 'السعة غير محددة',
    studentsUnit: 'طالبًا',
    recentActivity: 'آخر العمليات الإدارية',
    noRecentActivity: 'لا توجد عمليات مسجلة حديثًا',
    system: 'النظام',
  },
  en: {
    badge: 'Administration dashboard • SIS / LMS',
    title: 'School and academic performance overview',
    description: 'Institution metrics and recorded attendance, with shortcuts to common administration tasks.',
    addUser: 'Add user',
    importStudents: 'Import students (CSV)',
    refresh: 'Refresh data',
    refreshing: 'Refreshing…',
    lastUpdated: 'Data loaded',
    loading: 'Loading dashboard…',
    loadError: 'Could not load dashboard data. Check your connection and try again.',
    retry: 'Retry',
    refreshError: 'Could not refresh the data. The previous results are still shown.',
    students: 'Active students',
    studentsNote: 'of {count} student memberships',
    teachers: 'Active teachers',
    teachersNote: 'of {count} teacher memberships',
    courses: 'Courses',
    coursesNote: 'Registered courses',
    classrooms: 'Classrooms',
    classroomsNote: 'Registered classrooms',
    assignments: 'Assignments',
    assignmentsNote: 'Registered assignments',
    attendance: 'Today’s attendance',
    noAttendance: 'No attendance records for this day',
    attendanceRecords: '{present} of {count} non-excused records on {date}',
    attendanceAllExcused: 'All available records for today are excused',
    auditShowAll: 'View up to 50 events',
    auditShowRecent: 'View recent activity',
    auditLoading: 'Loading the activity log…',
    auditLoadError: 'Could not load the activity log.',
    auditRetry: 'Retry',
    academicAnalytics: 'Academic analytics and early support',
    quickActions: 'Quick access',
    modulesTitle: 'Available institution modules',
    modulesCount: '{count} available modules',
    modulesDescription: 'Open each module in its dedicated workspace, with its own actions and access controls.',
    openStudents: 'Manage students',
    openAttendance: 'Attendance',
    openCourses: 'Courses',
    openAssignments: 'Assignments and assessments',
    structure: 'Academic structure and classrooms',
    viewAll: 'View all',
    noClassrooms: 'No classrooms have been registered yet',
    capacity: 'Capacity',
    capacityUnknown: 'Capacity not set',
    studentsUnit: 'students',
    recentActivity: 'Recent administrative activity',
    noRecentActivity: 'No recent activity has been recorded',
    system: 'System',
  },
} as const;

const auditActionLabels: Record<string, { ar: string; en: string }> = {
  CREATE_USER: { ar: 'إضافة مستخدم', en: 'User created' },
  UPDATE_USER: { ar: 'تحديث عضوية مستخدم', en: 'User membership updated' },
  DELETE_USER: { ar: 'إزالة مستخدم', en: 'User removed' },
  CREATE_INVITATION: { ar: 'إرسال دعوة', en: 'Invitation sent' },
  REVOKE_INVITATION: { ar: 'إلغاء دعوة', en: 'Invitation revoked' },
  BULK_IMPORT_REQUESTED: { ar: 'بدء استيراد مجموعة مستخدمين', en: 'Bulk user import requested' },
  UPDATE_ORG_SETTINGS: { ar: 'تحديث إعدادات المؤسسة', en: 'Organization settings updated' },
  ACCEPT_INVITATION: { ar: 'قبول دعوة الانضمام', en: 'Invitation accepted' },
  RESEND_ACCOUNT_SETUP: { ar: 'إعادة إرسال تعليمات إعداد الحساب', en: 'Account setup instructions resent' },
  CREATE_ATTENDANCE_SESSION: { ar: 'إنشاء جلسة حضور', en: 'Attendance session created' },
  RECORD_SESSION_ROLL_CALL: { ar: 'تسجيل حضور الطلاب', en: 'Student roll call recorded' },
  DELETE_ATTENDANCE_SESSION: { ar: 'حذف جلسة حضور', en: 'Attendance session deleted' },
  CREATE_ASSESSMENT: { ar: 'إنشاء تقييم أكاديمي', en: 'Assessment created' },
  UPDATE_ASSESSMENT: { ar: 'تحديث تقييم أكاديمي', en: 'Assessment updated' },
  DELETE_ASSESSMENT: { ar: 'حذف تقييم أكاديمي', en: 'Assessment deleted' },
  RECORD_ASSESSMENT_GRADES: { ar: 'تسجيل درجات التقييم', en: 'Assessment grades recorded' },
  STORAGE_DOWNLOAD_URL_REQUESTED: { ar: 'طلب رابط تنزيل ملف', en: 'File download link requested' },
};

export const formatDashboardAuditAction = (action: string, locale: PlatformLocale) => {
  const known = auditActionLabels[action];
  if (known) return known[locale];
  if (locale === 'ar') return /[\u0600-\u06FF]/u.test(action) ? action : 'عملية إدارية';
  return action.replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
};

export const formatDashboardDateOnly = (date: string, locale: PlatformLocale, timezone?: string) => {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' };
  if (timezone) options.timeZone = timezone;
  const value = new Date(`${date}T12:00:00Z`);
  try {
    return new Intl.DateTimeFormat(locale, options).format(value);
  } catch {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(value);
  }
};

export const formatDashboardDateTime = (date: Date, locale: PlatformLocale, timezone?: string) => {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  if (timezone) options.timeZone = timezone;
  try {
    return new Intl.DateTimeFormat(locale, options).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }
};
