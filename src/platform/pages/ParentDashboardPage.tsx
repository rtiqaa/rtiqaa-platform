import React, { useEffect, useRef, useState } from 'react';
import { platformApi } from '../services/api';
import { Badge } from '../components/Badge';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { PlatformPage, ParentStudentLink, StudentBehaviorRecord, StudentDossier, StudentAcademicPerformanceSummary } from '../types';
import { AlertCircle, Award, BookOpen, GraduationCap, HeartHandshake, Sparkles, UserCheck, Users } from 'lucide-react';

interface ParentDashboardPageProps { onNavigate: (page: PlatformPage, detail?: { query: Record<string, string> }) => void; }
interface LinkedChildDetail {
  link: ParentStudentLink;
  dossier?: StudentDossier;
  performance?: StudentAcademicPerformanceSummary;
  attendanceSummary?: any;
  behaviorRecords: StudentBehaviorRecord[];
  behaviorPoints?: number;
  dossierFailed: boolean;
  performanceFailed: boolean;
}

const shown = (value: unknown) => value === null || value === undefined || value === '' ? '—' : String(value);
const percent = (value: unknown) => typeof value === 'number' ? `${value}%` : '—';

export const ParentDashboardPage: React.FC<ParentDashboardPageProps> = ({ onNavigate }) => {
  const { user, activeContext } = usePlatformAuth();
  const scopeKey = JSON.stringify([user?.id, activeContext?.type, activeContext?.organizationId, activeContext?.membershipId, activeContext?.role]);
  const [loadedScope, setLoadedScope] = useState(scopeKey);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const [children, setChildren] = useState<LinkedChildDetail[]>([]);
  const [selectedChildIndex, setSelectedChildIndex] = useState(0);
  const [activeTab, setActiveTab] = useState<'academics' | 'attendance' | 'behavior' | 'sis_profile'>('academics');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const selectedChildId = useRef('');
  const mounted = useRef(true);
  const loadRequest = useRef(0);
  const inFlight = useRef(false);
  const renderedRequest = loadRequest.current;
  const isCurrentControl = () => mounted.current && scopeRef.current === scopeKey && loadRequest.current === renderedRequest;

  const loadParentData = async () => {
    if (!mounted.current || scopeRef.current !== scopeKey || inFlight.current) return;
    inFlight.current = true;
    const request = ++loadRequest.current;
    const preferredChildId = selectedChildId.current;
    const isCurrent = () => mounted.current && scopeRef.current === scopeKey && request === loadRequest.current;
    setIsLoading(true);
    setError(null);
    try {
      const linksRes = await platformApi.getParentStudentLinks();
      if (!isCurrent()) return;
      if (linksRes.success === false || !Array.isArray(linksRes.data)) throw new Error('INVALID_PARENT_LINKS');
      const links = linksRes.data;
      const details = await Promise.all(links.map(async (link: ParentStudentLink) => {
        let dossier: StudentDossier | undefined;
        let performance: StudentAcademicPerformanceSummary | undefined;
        let dossierFailed = false;
        let performanceFailed = false;
        try {
          const response = await platformApi.getStudentDossier(link.studentId);
          if (response.success && response.data) dossier = response.data;
          else dossierFailed = true;
        } catch { dossierFailed = true; }
        if (!isCurrent()) throw new Error('OBSOLETE_PARENT_READ');
        try {
          const response = await platformApi.getStudentAcademicPerformance(link.studentId);
          if (response.success && response.data) performance = response.data;
          else performanceFailed = true;
        } catch { performanceFailed = true; }
        return {
          link,
          dossier,
          performance,
          attendanceSummary: dossier?.attendanceStats,
          behaviorRecords: dossier?.behaviorRecords || [],
          behaviorPoints: dossier?.behaviorPointsTotal,
          dossierFailed,
          performanceFailed,
        };
      }));
      if (!isCurrent()) return;
      const nextIndex = Math.max(0, details.findIndex(child => child.link.studentId === preferredChildId));
      setChildren(details);
      setSelectedChildIndex(nextIndex);
      selectedChildId.current = details[nextIndex]?.link.studentId || '';
    } catch {
      if (isCurrent()) setError('تعذر تحميل بيانات ولي الأمر. أعد المحاولة.');
    } finally {
      if (isCurrent()) {
        inFlight.current = false;
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    mounted.current = true;
    selectedChildId.current = '';
    setChildren([]);
    setSelectedChildIndex(0);
    setActiveTab('academics');
    setError(null);
    setLoadedScope(scopeKey);
    void loadParentData();
    return () => { mounted.current = false; loadRequest.current++; inFlight.current = false; };
  }, [scopeKey]);

  if (isLoading || loadedScope !== scopeKey) return <div role="status" className="min-h-[400px] flex items-center justify-center text-sm text-slate-400">جاري تحميل بيانات الأبناء...</div>;
  if (error) return <div role="alert" className="p-8 rounded-3xl bg-rose-500/10 border border-rose-500/20 text-center space-y-4"><AlertCircle className="w-10 h-10 text-rose-400 mx-auto"/><p className="text-sm text-slate-300">{error}</p><button onClick={() => { if (isCurrentControl()) void loadParentData(); }} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-100">إعادة المحاولة</button></div>;
  if (children.length === 0) return <div className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800 text-center space-y-4 max-w-xl mx-auto my-12"><HeartHandshake className="w-10 h-10 text-emerald-400 mx-auto"/><h2 className="text-xl font-bold text-white">بوابة أولياء الأمور</h2><p className="text-sm text-slate-400">لا يوجد طلاب متاحون للمتابعة في هذه المؤسسة حاليًا. راجع إدارة المدرسة للتحقق من الربط وحالة القيد.</p></div>;

  const current = children[selectedChildIndex] || children[0];
  const { link, dossier, performance, attendanceSummary, behaviorRecords, behaviorPoints, dossierFailed, performanceFailed } = current;
  const student = dossier?.student;
  const record = dossier?.record;
  const enrollment = dossier?.currentEnrollment;
  const courses = performance?.courses || [];
  const gpa = performance?.overallGpaPercent ?? (dossier?.academicStats ? Math.round(dossier.academicStats.averageScore) : undefined);
  const grade = performance?.letterGrade;

  return <div className="space-y-8">
    <div className="p-6 rounded-3xl bg-slate-900/80 border border-emerald-500/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div><Badge variant="emerald">بوابة ولي الأمر</Badge><h2 className="mt-2 text-xl font-black text-white">متابعة بيانات الأبناء المسجلة في رتقاء</h2><p className="mt-1 text-sm text-slate-400">تعرض هذه الصفحة البيانات المتاحة فعليًا في سجلات المدرسة فقط.</p></div>
      <button onClick={() => { if (isCurrentControl()) onNavigate('ai-assistant'); }} className="px-4 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs flex items-center gap-2"><Sparkles className="w-4 h-4"/>مرشد رتقاء الذكي</button>
    </div>

    <section className="space-y-3"><h3 className="text-sm font-bold text-slate-200 flex items-center gap-2"><Users className="w-4 h-4 text-emerald-400"/>الأبناء المرتبطون بالحساب ({children.length})</h3><div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">{children.map((child, index) => {
      const name = child.link.studentName || child.dossier?.student.fullName || 'طالب';
      const childGpa = child.performance?.overallGpaPercent;
      const childAttendance = child.attendanceSummary?.attendanceRate;
      return <button key={child.link.id} onClick={() => { if (!isCurrentControl()) return; selectedChildId.current = child.link.studentId; setSelectedChildIndex(index); }} className={`p-4 rounded-2xl text-start border ${index === selectedChildIndex ? 'bg-emerald-500/15 border-emerald-500/40' : 'bg-slate-900/60 border-slate-800'}`}><div className="font-bold text-slate-100">{name}</div><div className="text-xs text-slate-400 mt-1">{child.dossier?.currentEnrollment?.classroomName || (child.dossierFailed ? 'بيانات الشعبة غير متاحة' : 'لا توجد شعبة مسجلة')}</div><div className="text-[11px] text-slate-300 mt-2">المعدل: {percent(childGpa)} · الحضور: {percent(childAttendance)}</div></button>;
    })}</div></section>

    <section className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-2"><h3 className="text-lg font-bold text-white">{link.studentName || student?.fullName || 'طالب'}</h3><div className="flex flex-wrap gap-4 text-xs text-slate-400"><span>الرقم الأكاديمي: <b className="text-slate-200">{shown(student?.studentIdNumber)}</b></span><span>الشعبة: <b className="text-slate-200">{shown(enrollment?.classroomName)}</b></span><span>السنة الدراسية: <b className="text-slate-200">{shown(enrollment?.academicYearName)}</b></span></div></section>

    {(dossierFailed || performanceFailed) && (
      <div role="alert" className="p-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-sm text-rose-200 space-y-2">
        {performanceFailed && <p>تعذر تحميل درجات هذا الطالب.</p>}
        {dossierFailed && <p>تعذر تحميل بعض بيانات ملف الطالب.</p>}
        <button type="button" onClick={() => { if (isCurrentControl()) void loadParentData(); }} className="px-3 py-2 rounded-xl border border-rose-500/30 text-xs font-bold">
          إعادة تحميل بيانات الطالب
        </button>
      </div>
    )}

    <button
      type="button"
      onClick={() => { if (isCurrentControl()) onNavigate('gradebook', { query: { studentId: link.studentId } }); }}
      className="px-4 py-2.5 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-200 font-bold text-xs"
    >
      كشف الدرجات وحالة الواجبات
    </button>
    <button
      type="button"
      onClick={() => { if (isCurrentControl()) onNavigate('attendance', { query: { studentId: link.studentId } }); }}
      className="px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 font-bold text-xs"
    >
      سجل الحضور والغياب
    </button>

    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800"><Award className="w-5 h-5 text-emerald-400"/><div className="text-xs text-slate-400 mt-3">المعدل العام</div><div className="text-2xl font-black text-white">{percent(gpa)}</div><div className="text-xs text-slate-400">التقدير: {shown(grade)}</div></div>
      <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800"><GraduationCap className="w-5 h-5 text-blue-400"/><div className="text-xs text-slate-400 mt-3">الحضور</div><div className="text-2xl font-black text-white">{percent(attendanceSummary?.attendanceRate)}</div><div className="text-xs text-slate-400">الحضور: {shown(attendanceSummary?.presentDays)} من {shown(attendanceSummary?.totalDays)}</div></div>
      <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800"><Award className="w-5 h-5 text-amber-400"/><div className="text-xs text-slate-400 mt-3">السلوك</div><div className="text-2xl font-black text-white">{shown(behaviorPoints)}</div><div className="text-xs text-slate-400">{dossier?.behaviorRecords ? behaviorRecords.length : '—'} سجلات</div></div>
      <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800"><BookOpen className="w-5 h-5 text-purple-400"/><div className="text-xs text-slate-400 mt-3">المقررات</div><div className="text-2xl font-black text-white">{performance ? courses.length : '—'}</div><div className="text-xs text-slate-400">مقررات لها بيانات أداء</div></div>
    </div>

    <div className="flex gap-2 overflow-x-auto border-b border-slate-800 pb-2">{([['academics','المقررات والدرجات'],['attendance','الحضور'],['behavior','السلوك'],['sis_profile','الملف SIS']] as const).map(([key,label]) => <button key={key} onClick={() => { if (isCurrentControl()) setActiveTab(key); }} className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap ${activeTab === key ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'}`}>{label}</button>)}</div>

    {activeTab === 'academics' && <section className="space-y-3">{performanceFailed ? <p className="text-xs text-slate-400">أعد تحميل بيانات الطالب لعرض المقررات والدرجات.</p> : courses.length === 0 ? <div className="p-8 rounded-2xl bg-slate-900/40 border border-slate-800 text-center text-slate-400 text-xs">لا توجد بيانات درجات متاحة حاليًا.</div> : courses.map((course: any) => <div key={course.courseId} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800"><div className="flex justify-between gap-4"><div><h4 className="font-bold text-slate-100">{course.courseTitle || course.subjectName}</h4><p className="text-xs text-slate-400">{shown(course.teacherName)} · {shown(course.classroomName)}</p></div><div className="text-end"><div className="font-black text-emerald-400">{percent(course.percentage)}</div><div className="text-xs text-slate-400">{shown(course.letterGrade)}</div></div></div></div>)}</section>}

    {activeTab === 'attendance' && <section className="grid grid-cols-2 sm:grid-cols-4 gap-4">{[['إجمالي الأيام', attendanceSummary?.totalDays],['حضور', attendanceSummary?.presentDays],['غياب', attendanceSummary?.absentDays],['تأخر', attendanceSummary?.lateDays]].map(([label,value]) => <div key={String(label)} className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 text-center"><div className="text-xs text-slate-400">{label}</div><div className="text-2xl font-black text-white mt-1">{shown(value)}</div></div>)}</section>}

    {activeTab === 'behavior' && <section className="space-y-3">{dossierFailed ? <p className="text-xs text-slate-400">تعذر تحميل السجلات السلوكية.</p> : behaviorRecords.length === 0 ? <div className="p-8 rounded-2xl bg-slate-900/40 border border-slate-800 text-center text-slate-400 text-xs">لا توجد سجلات سلوكية متاحة حاليًا.</div> : behaviorRecords.map(recordItem => <div key={recordItem.id} className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800"><div className="flex justify-between"><h4 className="font-bold text-slate-100">{recordItem.title}</h4><span className="text-xs text-slate-400">{recordItem.incidentDate}</span></div><p className="text-xs text-slate-300 mt-2">{recordItem.description}</p>{recordItem.actionTaken && <p className="text-xs text-slate-400 mt-2">الإجراء: {recordItem.actionTaken}</p>}</div>)}</section>}

    {activeTab === 'sis_profile' && <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-5"><div className="flex items-center gap-2"><UserCheck className="w-5 h-5 text-emerald-400"/><h4 className="font-bold text-white">البيانات المسجلة في نظام المدرسة</h4></div><div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">{[
      ['رقم الهوية / الإقامة', record?.nationalId],['تاريخ الميلاد', record?.dateOfBirth],['الجنسية', record?.nationality],['فصيلة الدم', record?.bloodType],['جهة اتصال الطوارئ', record?.emergencyContactName],['هاتف الطوارئ', record?.emergencyContactPhone],['تاريخ القبول', record?.admissionDate]
    ].map(([label,value]) => <div key={String(label)} className="p-3.5 rounded-xl bg-slate-950 border border-slate-800"><span className="text-slate-400 block">{label}</span><span className="font-bold text-slate-200 text-sm">{shown(value)}</span></div>)}</div>{(record?.medicalConditions || record?.allergies) && <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-slate-300">{record?.medicalConditions && <p>الحالات الصحية: {record.medicalConditions}</p>}{record?.allergies && <p>الحساسية: {record.allergies}</p>}</div>}</section>}
  </div>;
};
