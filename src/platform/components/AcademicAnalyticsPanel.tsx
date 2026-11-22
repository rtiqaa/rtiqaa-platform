import React, { useEffect, useState } from 'react';
import {
  TrendingUp,
  AlertTriangle,
  Award,
  BookOpen,
  Brain,
  Sparkles,
  ShieldAlert,
  CheckCircle2,
} from 'lucide-react';
import { platformApi } from '../services/api';
import type { AcademicAnalyticsSummary, PlatformPage } from '../types';
import type { PlatformLocale } from './usePlatformLocale';
import { ACADEMIC_ANALYTICS_THRESHOLDS } from '../academicAnalyticsPolicy.ts';
import { usePlatformLocale } from './usePlatformLocale';
import { Badge } from './Badge';

interface AcademicAnalyticsPanelProps {
  onNavigate?: (page: PlatformPage) => void;
  locale?: PlatformLocale;
}

const messages = {
  ar: {
    loadError: 'تعذر تحميل التحليلات الأكاديمية.', loading: 'جارٍ تحميل التحليلات الأكاديمية ومؤشرات الدعم…', retry: 'إعادة المحاولة',
    title: 'التحليلات الأكاديمية والدعم المبكر', description: 'مؤشرات مبنية على العضويات النشطة وسجلات جميع الفترات الأكاديمية المتاحة.', methodologyTitle: 'كيف تُقرأ المؤشرات؟', methodology: 'معايير الفرز الحالية افتراضية وليست معيارًا عالميًا: متابعة عند تحصيل أقل من {achievement}% أو حضور أقل من {attendance}%. يُعد متوسط التحصيل مرتفعًا من {highAverage}%، ويُبرز أداء المقرر المتوسط من {courseModerate}%، ويُصنّف الطالب ضمن الأعلى تحصيلًا من {topPerformer}%. راجع هذه القيم وفق سياسة المؤسسة والمنهج.',
    consult: 'استشارة المساعد الأكاديمي', average: 'متوسط التحصيل للطلاب ذوي الدرجات', noGrades: 'لا توجد درجات', notEvaluated: 'لم يُقيّم بعد', high: 'مرتفع', medium: 'متوسط',
    basedOn: 'من {count} طالبًا لديهم تقييمات مصححة', coverage: 'تغطية البيانات الأكاديمية', studentsData: '{evaluated} من أصل {total} لديهم بيانات أكاديمية', attendanceData: 'لدى {count} طالبًا سجلات حضور قابلة للتقييم.',
    noStudents: 'لا يوجد طلاب مسجلون بعد.', noAssessments: 'لا توجد تقييمات مصححة بعد، ولا توجد سجلات حضور قابلة للتقييم.', atRiskCount: '{count} طلاب بحاجة إلى متابعة', noRisk: 'لا توجد حالات متابعة مرصودة ضمن سجلات الحضور والدرجات المتاحة.',
    safety: 'حالات تحتاج إلى دعم', cases: 'حالة', addStudents: 'أضف الطلاب وسجّل تقييماتهم لبدء التحليل.', cannotAssess: 'لا يمكن تحديد مستوى الدعم قبل توفر سجلات حضور أو تقييمات مصححة.', riskFound: 'توجد حالات تستدعي مراجعة الدرجات والحضور.',
    studentsNeedSupport: 'طلاب يحتاجون إلى متابعة', topStudents: 'الطلاب الأعلى تحصيلًا', noRiskList: 'لا توجد حالات متابعة ضمن البيانات المتاحة.', noRiskListHint: 'يعتمد الفحص على سجلات الحضور والدرجات المصححة المتاحة؛ ولا يصدر مؤشر للبيانات غير المسجلة.', noTopStudents: 'لم يبلغ أي طالب حد التحصيل المرتفع بعد.',
    noStudentList: 'لا توجد بيانات طلاب كافية للتحليل.', addScores: 'أضف تقييمات مصححة لعرض مؤشرات التحصيل.', reviewed: 'تم تقييم {evaluated} من أصل {total} طالبًا.',
    attainment: 'التحصيل', attendance: 'الحضور', noAttendance: 'لا توجد بيانات', followUp: 'تحتاج إلى متابعة',
    courses: 'أداء المقررات', courseCount: '{count} مقررات', graded: '{count} تقييمًا مصححًا', averageScore: 'متوسط الدرجات',
    noCourseData: 'لا توجد مقررات أو درجات متاحة للتحليل.', noCourseGrades: 'لا توجد درجات مصححة',
    reasonBoth: 'انخفاض في التحصيل الأكاديمي ونسبة الحضور', reasonGrade: 'انخفاض المعدل التراكمي عن الحد الأدنى', reasonAttendance: 'انخفاض نسبة الحضور عن الحد المحدد',
    viewStudents: 'عرض الطلاب',
  },
  en: {
    loadError: 'Academic analytics could not be loaded.', loading: 'Loading academic analytics and support indicators…', retry: 'Retry',
    title: 'Academic analytics and early support', description: 'Indicators based on active memberships and available records across academic periods.', methodologyTitle: 'How to read these indicators', methodology: 'These screening defaults are not global standards: flag achievement below {achievement}% or attendance below {attendance}%. The overview marks averages high from {highAverage}%, course scores moderate from {courseModerate}%, and top performers from {topPerformer}%. Review these values against institutional and curriculum policy.',
    consult: 'Ask the academic assistant', average: 'Average achievement for assessed students', noGrades: 'No grades', notEvaluated: 'Not assessed', high: 'High', medium: 'Moderate',
    basedOn: 'Based on {count} students with graded assessments', coverage: 'Academic data coverage', studentsData: '{evaluated} / {total} evaluated students', attendanceData: 'Attendance records can be evaluated for {count} students.',
    noStudents: 'No students are registered yet.', noAssessments: 'No graded assessments or evaluable attendance records are available yet.', atRiskCount: '{count} students need follow-up', noRisk: 'No follow-up cases were found in the available attendance and graded-result records.',
    safety: 'Cases needing support', cases: 'cases', addStudents: 'Add students and record assessments to begin analysis.', cannotAssess: 'Support needs cannot be estimated before attendance records or graded assessments are available.', riskFound: 'Some students may need a review of their grades and attendance.',
    studentsNeedSupport: 'Students needing follow-up', topStudents: 'Top-performing students', noRiskList: 'No follow-up cases in the available data.', noRiskListHint: 'Screening uses available attendance records and graded results; unrecorded data cannot be assessed.', noTopStudents: 'No student has reached the high-achievement threshold yet.',
    noStudentList: 'There is not enough student data to analyze.', addScores: 'Add graded assessments to see achievement indicators.', reviewed: 'Assessed {evaluated} of {total} students.',
    attainment: 'Achievement', attendance: 'Attendance', noAttendance: 'No data', followUp: 'Follow-up needed',
    courses: 'Course performance', courseCount: '{count} courses', graded: '{count} graded assessments', averageScore: 'Average score',
    noCourseData: 'No courses or grades are available for analysis.', noCourseGrades: 'No graded assessments',
    reasonBoth: 'Low academic achievement and attendance', reasonGrade: 'Achievement is below the defined threshold', reasonAttendance: 'Attendance is below the defined threshold',
    viewStudents: 'View students',
  },
} as const;

const replaceCount = (template: string, count: number | string) => template.replace('{count}', String(count));

const englishReasons: Record<string, string> = {
  [messages.ar.reasonBoth]: messages.en.reasonBoth,
  [messages.ar.reasonGrade]: messages.en.reasonGrade,
  [messages.ar.reasonAttendance]: messages.en.reasonAttendance,
  'تجاوز نسبة الغياب المسموح بها': messages.en.reasonAttendance,
};

const getReason = (reason: string, locale: PlatformLocale) =>
  locale === 'ar' ? reason : englishReasons[reason] ?? reason;

export const AcademicAnalyticsPanel: React.FC<AcademicAnalyticsPanelProps> = ({ onNavigate, locale: requestedLocale }) => {
  const { locale: contextLocale } = usePlatformLocale();
  const locale = requestedLocale ?? contextLocale;
  const copy = messages[locale];
  const [analytics, setAnalytics] = useState<AcademicAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const loadAnalytics = async () => {
    setLoading(true);
    setError(false);
    try {
      const response = await platformApi.getAcademicAnalytics();
      if (!response.success || !response.data) throw new Error('Invalid analytics response');
      setAnalytics(response.data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, []);

  if (loading) {
    return (
      <div className="rounded-3xl border border-slate-800 bg-slate-900/60 p-6 text-center" role="status" aria-live="polite">
        <div className="mx-auto mb-2 h-6 w-6 animate-spin rounded-full border-2 border-emerald-500/30 border-t-emerald-500" />
        <p className="text-xs text-slate-400">{copy.loading}</p>
      </div>
    );
  }

  if (error || !analytics) {
    return (
      <div className="rounded-3xl border border-rose-500/20 bg-slate-900/60 p-6 text-center" role="alert">
        <p className="mb-3 text-sm text-rose-300">{copy.loadError}</p>
        <button type="button" onClick={() => loadAnalytics()} className="min-h-11 rounded-xl border border-slate-700 px-4 py-2 text-xs font-bold text-slate-200 hover:border-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">
          {copy.retry}
        </button>
      </div>
    );
  }

  return <AcademicAnalyticsContent analytics={analytics} onNavigate={onNavigate} locale={locale} />;
};


type AnalyticsCopy = typeof messages[PlatformLocale];
type NumberFormatter = (value: number) => string;

const formatAnalyticsMessage = (
  template: string,
  replacements: Record<string, number>,
  formatNumber: NumberFormatter,
) => Object.entries(replacements).reduce(
  (text, [name, value]) => text.replace(`{${name}}`, formatNumber(value)),
  template,
);

const courseScoreColor = (score: number | null) => {
  if (score === null) return 'text-slate-300';
  if (score >= ACADEMIC_ANALYTICS_THRESHOLDS.highAverageAtOrAbovePercent) return 'text-emerald-400';
  if (score >= ACADEMIC_ANALYTICS_THRESHOLDS.moderateCourseAtOrAbovePercent) return 'text-amber-400';
  return 'text-slate-300';
};

const AnalyticsHeader: React.FC<{
  copy: AnalyticsCopy;
  onNavigate?: (page: PlatformPage) => void;
}> = ({ copy, onNavigate }) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="rounded-2xl border border-purple-500/20 bg-purple-500/10 p-2 text-purple-400">
        <Brain className="h-5 w-5" aria-hidden="true" />
      </div>
      <div>
        <h3 className="text-base font-bold text-slate-100">{copy.title}</h3>
        <p className="text-xs leading-5 text-slate-400">{copy.description}</p>
      </div>
    </div>
    {onNavigate && (
      <button type="button" onClick={() => onNavigate('ai-assistant')} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-purple-500/30 bg-purple-500/10 px-3 py-1.5 text-xs font-bold text-purple-300 transition hover:bg-purple-500/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-300">
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{copy.consult}
      </button>
    )}
  </div>
);

const AnalyticsMethodology: React.FC<{
  copy: AnalyticsCopy;
  formatNumber: NumberFormatter;
}> = ({ copy, formatNumber }) => (
  <details className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3">
    <summary className="cursor-pointer text-xs font-semibold text-slate-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">
      {copy.methodologyTitle}
    </summary>
    <p className="mt-2 text-xs leading-5 text-slate-400">
      {formatAnalyticsMessage(copy.methodology, {
        achievement: ACADEMIC_ANALYTICS_THRESHOLDS.followUpAchievementBelowPercent,
        attendance: ACADEMIC_ANALYTICS_THRESHOLDS.followUpAttendanceBelowPercent,
        highAverage: ACADEMIC_ANALYTICS_THRESHOLDS.highAverageAtOrAbovePercent,
        courseModerate: ACADEMIC_ANALYTICS_THRESHOLDS.moderateCourseAtOrAbovePercent,
        topPerformer: ACADEMIC_ANALYTICS_THRESHOLDS.topPerformerAtOrAbovePercent,
      }, formatNumber)}
    </p>
  </details>
);

const getCoverageMessage = (analytics: AcademicAnalyticsSummary, copy: AnalyticsCopy, formatNumber: NumberFormatter) => {
  if (analytics.totalStudentsCount === 0) return copy.noStudents;
  if (analytics.evaluatedStudentsCount === 0 && analytics.attendanceStudentsCount === 0) return copy.cannotAssess;
  if (analytics.atRiskCount > 0) return replaceCount(copy.atRiskCount, formatNumber(analytics.atRiskCount));
  return copy.noRisk;
};

const getSafetyMessage = (analytics: AcademicAnalyticsSummary, copy: AnalyticsCopy) => {
  if (analytics.totalStudentsCount === 0) return copy.addStudents;
  if (analytics.evaluatedStudentsCount === 0 && analytics.attendanceStudentsCount === 0) return copy.cannotAssess;
  if (analytics.atRiskCount > 0) return copy.riskFound;
  return copy.noRisk;
};

const getAverageProgress = (averageGpa: number | null) =>
  averageGpa === null ? 0 : Math.min(100, averageGpa);

const getAverageStatus = (averageGpa: number | null, copy: AnalyticsCopy) => {
  if (averageGpa === null) return copy.notEvaluated;
  return averageGpa >= ACADEMIC_ANALYTICS_THRESHOLDS.highAverageAtOrAbovePercent
    ? copy.high
    : copy.medium;
};

const formatAverageGpa = (
  averageGpa: number | null,
  copy: AnalyticsCopy,
  formatNumber: NumberFormatter,
) => averageGpa === null ? copy.noGrades : `${formatNumber(averageGpa)}%`;

const getRiskColor = (atRiskCount: number) =>
  atRiskCount > 0 ? 'text-rose-400' : 'text-emerald-400';

const getDisplayedCaseCount = (
  totalStudentsCount: number,
  atRiskCount: number,
  formatNumber: NumberFormatter,
) => totalStudentsCount === 0 ? '—' : formatNumber(atRiskCount);

const AnalyticsSummaryCards: React.FC<{
  analytics: AcademicAnalyticsSummary;
  copy: AnalyticsCopy;
  formatNumber: NumberFormatter;
}> = ({ analytics, copy, formatNumber }) => {
  const { averageGpa, evaluatedStudentsCount, attendanceStudentsCount, totalStudentsCount, atRiskCount } = analytics;
  const progressValue = getAverageProgress(averageGpa);
  const averageStatus = getAverageStatus(averageGpa, copy);
  const riskColor = getRiskColor(atRiskCount);
  const displayedCaseCount = getDisplayedCaseCount(totalStudentsCount, atRiskCount, formatNumber);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 sm:gap-4">
      <div className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-400"><span>{copy.average}</span><Award className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" /></div>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-2xl font-black text-white sm:text-3xl">{formatAverageGpa(averageGpa, copy, formatNumber)}</span>
          <span className="text-xs font-bold text-emerald-400">{averageStatus}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={copy.average} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressValue}>
          <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500" style={{ width: `${progressValue}%` }} />
        </div>
        <span className="block text-[11px] text-slate-500">{replaceCount(copy.basedOn, formatNumber(evaluatedStudentsCount))}</span>
      </div>

      <div className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-400"><span>{copy.coverage}</span><TrendingUp className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" /></div>
        <p className="text-sm text-slate-200">{formatAnalyticsMessage(copy.studentsData, { evaluated: evaluatedStudentsCount, total: totalStudentsCount }, formatNumber)}</p>
        <p className="text-xs text-slate-400">{formatAnalyticsMessage(copy.attendanceData, { count: attendanceStudentsCount }, formatNumber)}</p>
        <p className="text-xs leading-5 text-slate-500">{getCoverageMessage(analytics, copy, formatNumber)}</p>
      </div>

      <div className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-400"><span>{copy.safety}</span><ShieldAlert className={`h-4 w-4 shrink-0 ${riskColor}`} aria-hidden="true" /></div>
        <div className="flex items-baseline gap-2"><span className="text-3xl font-black text-white">{displayedCaseCount}</span><span className="text-xs text-slate-300">{copy.cases}</span></div>
        <p className="text-xs leading-5 text-slate-400">{getSafetyMessage(analytics, copy)}</p>
      </div>
    </div>
  );
};

const getEmptyRiskMessage = (analytics: AcademicAnalyticsSummary, copy: AnalyticsCopy) => {
  if (analytics.totalStudentsCount === 0) return { heading: copy.noStudentList, hint: copy.addStudents, hasEvidence: false };
  if (analytics.evaluatedStudentsCount === 0 && analytics.attendanceStudentsCount === 0) {
    return { heading: copy.noAssessments, hint: copy.addScores, hasEvidence: false };
  }
  return { heading: copy.noRiskList, hint: copy.noRiskListHint, hasEvidence: true };
};

const RiskMetricValue: React.FC<{
  label: string;
  value: string;
  color: string;
}> = ({ label, value, color }) => (
  <span>{label}: <strong className={color}>{value}</strong></span>
);

const formatNullablePercent = (
  value: number | null,
  missingLabel: string,
  formatNumber: NumberFormatter,
) => value === null ? missingLabel : `${formatNumber(value)}%`;

const getAttendanceMetricColor = (attendanceRate: number | null) =>
  attendanceRate !== null
    && attendanceRate < ACADEMIC_ANALYTICS_THRESHOLDS.followUpAttendanceBelowPercent
    ? 'text-amber-400'
    : 'text-slate-300';

const StudentRiskMetrics: React.FC<{
  student: AcademicAnalyticsSummary['atRiskStudents'][number];
  copy: AnalyticsCopy;
  formatNumber: NumberFormatter;
}> = ({ student, copy, formatNumber }) => {
  const achievementValue = formatNullablePercent(student.gpaPercent, copy.noGrades, formatNumber);
  const achievementColor = student.gpaPercent === null ? 'text-slate-400' : 'text-rose-400';
  const attendanceValue = formatNullablePercent(student.attendanceRate, copy.noAttendance, formatNumber);
  const attendanceColor = getAttendanceMetricColor(student.attendanceRate);

  return (
    <span className="text-[11px] text-slate-400">
      <RiskMetricValue label={copy.attainment} value={achievementValue} color={achievementColor} />
      {' · '}
      <RiskMetricValue label={copy.attendance} value={attendanceValue} color={attendanceColor} />
    </span>
  );
};

const RiskStudentRow: React.FC<{
  student: AcademicAnalyticsSummary['atRiskStudents'][number];
  copy: AnalyticsCopy;
  locale: PlatformLocale;
  formatNumber: NumberFormatter;
}> = ({ student, copy, locale, formatNumber }) => (
  <article className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-950/80 p-3.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <span className="block truncate text-xs font-bold text-slate-100">{student.studentName}</span>
        <StudentRiskMetrics student={student} copy={copy} formatNumber={formatNumber} />
      </div>
      <Badge variant="amber" size="sm">{copy.followUp}</Badge>
    </div>
    <p className="text-[11px] text-slate-400">{getReason(student.reason, locale)}</p>
  </article>
);

const RiskSectionHeader: React.FC<{
  analytics: AcademicAnalyticsSummary;
  copy: AnalyticsCopy;
  formatNumber: NumberFormatter;
}> = ({ analytics, copy, formatNumber }) => (
  <div className="flex items-center justify-between gap-3">
    <div className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" /><h4 id="analytics-risk-heading" className="text-sm font-bold text-slate-200">{copy.studentsNeedSupport}</h4></div>
    {analytics.atRiskStudents.length > 0 && <span className="rounded-full border border-rose-500/20 bg-rose-500/10 px-2 py-0.5 text-xs font-bold text-rose-400">{formatNumber(analytics.atRiskStudents.length)} {copy.cases}</span>}
  </div>
);

const RiskEmptyState: React.FC<{
  analytics: AcademicAnalyticsSummary;
  copy: AnalyticsCopy;
}> = ({ analytics, copy }) => {
  const emptyState = getEmptyRiskMessage(analytics, copy);
  const EmptyIcon = emptyState.hasEvidence ? CheckCircle2 : BookOpen;
  const iconColor = emptyState.hasEvidence ? 'mx-auto mb-2 h-8 w-8 text-emerald-400' : 'mx-auto mb-2 h-8 w-8 text-slate-500';

  return (
    <div className="py-6 text-center text-slate-400">
      <EmptyIcon className={iconColor} aria-hidden="true" />
      <p className="text-xs font-bold text-slate-300">{emptyState.heading}</p>
      <p className="text-[11px] text-slate-500">{emptyState.hint}</p>
    </div>
  );
};

const RiskStudentsBody: React.FC<{
  analytics: AcademicAnalyticsSummary;
  copy: AnalyticsCopy;
  locale: PlatformLocale;
  formatNumber: NumberFormatter;
}> = ({ analytics, copy, locale, formatNumber }) => {
  if (analytics.atRiskStudents.length === 0) {
    return <RiskEmptyState analytics={analytics} copy={copy} />;
  }

  return (
    <div className="max-h-80 space-y-2.5 overflow-y-auto">
      {analytics.atRiskStudents.map((student) => (
        <RiskStudentRow
          key={student.studentId}
          student={student}
          copy={copy}
          locale={locale}
          formatNumber={formatNumber}
        />
      ))}
    </div>
  );
};

const StudentNavigationButton: React.FC<{
  copy: AnalyticsCopy;
  onNavigate?: (page: PlatformPage) => void;
}> = ({ copy, onNavigate }) => {
  if (!onNavigate) return null;
  return (
    <button type="button" onClick={() => onNavigate('students')} className="min-h-10 text-xs font-bold text-emerald-400 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">
      {copy.viewStudents}
    </button>
  );
};

const RiskStudentsSection: React.FC<{
  analytics: AcademicAnalyticsSummary;
  copy: AnalyticsCopy;
  locale: PlatformLocale;
  formatNumber: NumberFormatter;
  onNavigate?: (page: PlatformPage) => void;
}> = ({ analytics, copy, locale, formatNumber, onNavigate }) => (
  <section className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5" aria-labelledby="analytics-risk-heading">
    <RiskSectionHeader analytics={analytics} copy={copy} formatNumber={formatNumber} />
    <RiskStudentsBody analytics={analytics} copy={copy} locale={locale} formatNumber={formatNumber} />
    <StudentNavigationButton copy={copy} onNavigate={onNavigate} />
  </section>
);

const TopPerformersSection: React.FC<{
  analytics: AcademicAnalyticsSummary;
  copy: AnalyticsCopy;
  formatNumber: NumberFormatter;
}> = ({ analytics, copy, formatNumber }) => (
  <section className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5" aria-labelledby="analytics-top-heading">
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2"><Award className="h-4 w-4 text-amber-400" aria-hidden="true" /><h4 id="analytics-top-heading" className="text-sm font-bold text-slate-200">{copy.topStudents}</h4></div>
      <span className="text-xs text-slate-400">{formatNumber(analytics.topPerformersCount)}</span>
    </div>
    {analytics.topPerformers.length === 0 ? (
      <p className="py-6 text-center text-xs text-slate-500">{analytics.evaluatedStudentsCount === 0 ? copy.noAssessments : copy.noTopStudents}</p>
    ) : (
      <div className="max-h-80 space-y-2.5 overflow-y-auto">
        {analytics.topPerformers.map((student) => (
          <article key={student.studentId} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-950/80 p-3.5">
            <span className="min-w-0 truncate text-xs font-bold text-slate-100">{student.studentName}</span>
            <span className="shrink-0 text-xs font-black text-emerald-400">{formatNumber(student.gpaPercent)}% · {student.letterGrade}</span>
          </article>
        ))}
      </div>
    )}
  </section>
);

const CoursePerformanceSection: React.FC<{
  analytics: AcademicAnalyticsSummary;
  copy: AnalyticsCopy;
  formatNumber: NumberFormatter;
}> = ({ analytics, copy, formatNumber }) => (
  <section className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/60 p-4 sm:col-span-2 sm:p-5" aria-labelledby="analytics-courses-heading">
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2"><BookOpen className="h-4 w-4 text-purple-400" aria-hidden="true" /><h4 id="analytics-courses-heading" className="text-sm font-bold text-slate-200">{copy.courses}</h4></div>
      <span className="text-xs text-slate-400">{replaceCount(copy.courseCount, formatNumber(analytics.coursePerformance.length))}</span>
    </div>
    {analytics.coursePerformance.length === 0 ? (
      <p className="py-6 text-center text-xs text-slate-500">{copy.noCourseData}</p>
    ) : (
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {analytics.coursePerformance.map((course) => (
          <article key={course.courseId} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-950/80 p-3 text-xs">
            <div className="min-w-0">
              <span className="block truncate font-bold text-slate-200">{course.courseTitle}</span>
              <span className="text-[11px] text-slate-400">{replaceCount(copy.graded, formatNumber(course.gradedItemsCount))}</span>
            </div>
            <div className="shrink-0 text-end">
              <span className={`block text-sm font-black ${courseScoreColor(course.averageScore)}`}>
                {course.averageScore === null ? copy.noCourseGrades : `${formatNumber(course.averageScore)}%`}
              </span>
              <span className="text-[10px] text-slate-500">{copy.averageScore}</span>
            </div>
          </article>
        ))}
      </div>
    )}
  </section>
);

export const AcademicAnalyticsContent: React.FC<AcademicAnalyticsPanelProps & { analytics: AcademicAnalyticsSummary }> = ({
  analytics,
  onNavigate,
  locale: requestedLocale,
}) => {
  const { locale: contextLocale } = usePlatformLocale();
  const locale = requestedLocale ?? contextLocale;
  const copy = messages[locale];
  const formatNumber: NumberFormatter = (value) => new Intl.NumberFormat(locale).format(value);

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} className="space-y-5 sm:space-y-6">
      <AnalyticsHeader copy={copy} onNavigate={onNavigate} />
      <AnalyticsMethodology copy={copy} formatNumber={formatNumber} />
      <AnalyticsSummaryCards analytics={analytics} copy={copy} formatNumber={formatNumber} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 sm:gap-5">
        <RiskStudentsSection
          analytics={analytics}
          copy={copy}
          locale={locale}
          formatNumber={formatNumber}
          onNavigate={onNavigate}
        />
        <TopPerformersSection analytics={analytics} copy={copy} formatNumber={formatNumber} />
        <CoursePerformanceSection analytics={analytics} copy={copy} formatNumber={formatNumber} />
      </div>
    </div>
  );
};
