import React, { useState, useEffect, useRef } from 'react';
import { platformApi } from '../services/api';
import { Classroom, Course, User, AttendanceSession, AttendanceRecord, ParentStudentLink } from '../types';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { Badge } from '../components/Badge';
import {
  Calendar,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
  Save,
  Users,
  Check,
  Plus,
  Trash2,
  X,
  History,
} from 'lucide-react';

interface AttendancePageProps {
  initialStudentId?: string;
  onStudentChange?: (studentId: string) => void;
}

export const AttendancePage: React.FC<AttendancePageProps> = ({ initialStudentId, onStudentChange } = {}) => {
  const { user, activeContext } = usePlatformAuth();
  const isParent = user?.role === 'PARENT';
  const isStudentOrParent = user?.role === 'STUDENT' || user?.role === 'PARENT';
  const scopeKey = JSON.stringify([
    activeContext?.organizationId || user?.organizationId, user?.id, user?.role,
    activeContext?.type, activeContext?.membershipId, activeContext?.role,
  ]);

  // Teacher / Admin State
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [selectedClassroomId, setSelectedClassroomId] = useState<string>('');
  const [selectedDate, setSelectedDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [students, setStudents] = useState<Array<Pick<User, 'id' | 'fullName' | 'studentIdNumber'>>>([]);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED'>>({});
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // New Session Modal State
  const [showSessionModal, setShowSessionModal] = useState(false);
  const [sessionTitle, setSessionTitle] = useState('طابور الصباح والحضور اليومي');
  const [sessionPeriod, setSessionPeriod] = useState<number>(1);
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Student Attendance Summary State
  const [studentSummary, setStudentSummary] = useState<any>(null);
  const [parentLinks, setParentLinks] = useState<ParentStudentLink[]>([]);
  const [selectedChildId, setSelectedChildId] = useState(initialStudentId || '');
  const selectedChildRef = useRef(initialStudentId || '');

  const mountedRef = useRef(true);
  const scopeRef = useRef(scopeKey);
  const scopeGeneration = useRef(0);
  const filterGeneration = useRef(0);
  const initialRequest = useRef(0);
  const selectedDateRef = useRef(selectedDate);
  const selectedClassroomRef = useRef('');
  const activeSessionRef = useRef('');
  scopeRef.current = scopeKey;
  const rosterRequest = useRef(0);
  const sessionsRequest = useRef(0);
  const summaryRequest = useRef(0);
  const saveInFlightRef = useRef(false);
  const createInFlightRef = useRef(false);
  const saveOperationRef = useRef(0);
  const createOperationRef = useRef(0);
  const successTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const renderedScopeGeneration = scopeGeneration.current;
  const renderedFilter = filterGeneration.current;
  const renderedSessionsRequest = sessionsRequest.current;
  const renderedRosterRequest = rosterRequest.current;
  const isCurrentScope = (expectedScope: string, generation: number) =>
    mountedRef.current && scopeRef.current === expectedScope && generation === scopeGeneration.current;
  const selectClassroom = (id: string) => {
    selectedClassroomRef.current = id;
    setSelectedClassroomId(id);
  };
  const selectSession = (id: string) => {
    activeSessionRef.current = id;
    setActiveSessionId(id);
  };
  const readOnly = !activeSessionId || sessions.find(s => s.id === activeSessionId)?.status !== 'OPEN';

  const clearRoster = () => {
    setStudents([]);
    setAttendanceMap({});
    setNotesMap({});
  };

  const loadRoster = async (sessionId: string) => {
    if (!mountedRef.current || scopeRef.current !== scopeKey || sessionId !== activeSessionRef.current) return;
    const filter = filterGeneration.current;
    const expectedScope = scopeKey;
    const expectedGeneration = scopeGeneration.current;
    const request = ++rosterRequest.current;
    clearRoster();
    if (!sessionId) {
      if (isCurrentScope(expectedScope, expectedGeneration) && request === rosterRequest.current && filter === filterGeneration.current) setIsLoading(false);
      return;
    }
    setReadError(null);
    setIsLoading(true);
    try {
      const { data } = await platformApi.getAttendanceSessionById(sessionId);
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== rosterRequest.current || filter !== filterGeneration.current) return;
      setSessions(prev => prev.map(s => s.id === sessionId ? data.session : s));
      setStudents(data.roster.map(s => ({ id: s.studentId, fullName: s.studentName, studentIdNumber: s.studentIdNumber })));
      const map: Record<string, 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED'> = {};
      const notes: Record<string, string> = {};
      data.roster.forEach(s => {
        map[s.studentId] = ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].includes(s.status)
          ? s.status as 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED' : 'PRESENT';
        notes[s.studentId] = s.notes || '';
      });
      setAttendanceMap(map);
      setNotesMap(notes);
    } catch {
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== rosterRequest.current || filter !== filterGeneration.current) return;
      setReadError('تعذر تحميل كشف الحضور. حاول مرة أخرى.');
    } finally {
      if (isCurrentScope(expectedScope, expectedGeneration) && request === rosterRequest.current && filter === filterGeneration.current) setIsLoading(false);
    }
  };

  const loadSessions = async (classroomId: string, date: string, preferredSessionId?: string) => {
    if (!mountedRef.current || scopeRef.current !== scopeKey ||
        classroomId !== selectedClassroomRef.current || date !== selectedDateRef.current) return;
    const filter = filterGeneration.current;
    const expectedScope = scopeKey;
    const expectedGeneration = scopeGeneration.current;
    const request = ++sessionsRequest.current;
    rosterRequest.current++;
    setSessions([]);
    selectSession('');
    clearRoster();
    setReadError(null);
    setIsLoading(true);
    try {
      const res = await platformApi.getAttendanceSessions({ classroomId, date });
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== sessionsRequest.current || filter !== filterGeneration.current) return;
      setSessions(res.data);
      if (res.data.length > 0) {
        const nextSessionId = preferredSessionId && res.data.some(session => session.id === preferredSessionId)
          ? preferredSessionId
          : res.data[0].id;
        selectSession(nextSessionId);
        await loadRoster(nextSessionId);
      } else {
        selectSession('');
        clearRoster();
        setIsLoading(false);
      }
    } catch {
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== sessionsRequest.current || filter !== filterGeneration.current) return;
      setSessions([]);
      selectSession('');
      clearRoster();
      setReadError('تعذر تحميل جلسات الحضور. حاول مرة أخرى.');
      setIsLoading(false);
    }
  };

  const loadTeacherInitial = async () => {
    const expectedScope = scopeKey;
    const expectedGeneration = scopeGeneration.current;
    const request = ++initialRequest.current;
    setReadError(null);
    setIsLoading(true);
    try {
      const classRes = await platformApi.getClassrooms();
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== initialRequest.current) return;
      setClassrooms(classRes.data);
      if (classRes.data.length > 0) {
        const initialClassId = classRes.data[0].id;
        selectClassroom(initialClassId);
        await loadSessions(initialClassId, selectedDateRef.current);
      } else {
        selectClassroom('');
        setSessions([]);
        selectSession('');
        clearRoster();
        setIsLoading(false);
      }
    } catch {
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== initialRequest.current) return;
      setClassrooms([]);
      selectClassroom('');
      setSessions([]);
      selectSession('');
      clearRoster();
      setReadError('تعذر تحميل بيانات الحضور. حاول مرة أخرى.');
      setIsLoading(false);
    }
  };

  const loadStudentAttendance = async (requestedChildId = selectedChildRef.current) => {
    if (!mountedRef.current) return;
    const expectedScope = scopeKey;
    const expectedGeneration = scopeGeneration.current;
    const request = ++summaryRequest.current;
    setStudentSummary(null);
    setReadError(null);
    setIsLoading(true);
    try {
      let childId = requestedChildId;
      if (isParent) {
        const response = await platformApi.getParentStudentLinks();
        if (!isCurrentScope(expectedScope, expectedGeneration) || request !== summaryRequest.current) return;
        if (!Array.isArray(response.data)) throw new Error('INVALID_PARENT_LINKS');
        const links = response.data.filter(link => link && link.studentId && link.studentId !== user?.id);
        setParentLinks(links);
        if (childId && !links.some(link => link.studentId === childId)) {
          setReadError('الطالب المطلوب غير مرتبط بحسابك في هذه المؤسسة. اختر طالبًا مرتبطًا أو أعد المحاولة.');
          return;
        }
        if (!links.length) return;
        childId = childId || links[0].studentId;
        selectedChildRef.current = childId;
        setSelectedChildId(childId);
      }
      const res = isParent
        ? await platformApi.getAttendanceSummary(childId)
        : await platformApi.getStudentAttendanceSummary(user?.id || '');
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== summaryRequest.current) return;
      setStudentSummary(res.data);
    } catch {
      if (!isCurrentScope(expectedScope, expectedGeneration) || request !== summaryRequest.current) return;
      setStudentSummary(null);
      setReadError('تعذر تحميل سجل الحضور. حاول مرة أخرى.');
    } finally {
      if (isCurrentScope(expectedScope, expectedGeneration) && request === summaryRequest.current) setIsLoading(false);
    }
  };

  const handleChildChange = async (childId: string) => {
    if (!isParent || !isCurrentScope(scopeKey, renderedScopeGeneration) ||
      !parentLinks.some(link => link.studentId === childId)) return;
    if (onStudentChange) {
      onStudentChange(childId);
      return;
    }
    selectedChildRef.current = childId;
    setSelectedChildId(childId);
    await loadStudentAttendance(childId);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scopeGeneration.current++;
      filterGeneration.current++;
      initialRequest.current++;
      sessionsRequest.current++;
      rosterRequest.current++;
      summaryRequest.current++;
      saveOperationRef.current++;
      createOperationRef.current++;
      if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    scopeRef.current = scopeKey;
    scopeGeneration.current++;
    filterGeneration.current++;
    initialRequest.current++;
    sessionsRequest.current++;
    rosterRequest.current++;
    summaryRequest.current++;
    saveOperationRef.current++;
    createOperationRef.current++;
    saveInFlightRef.current = false;
    createInFlightRef.current = false;
    if (successTimeoutRef.current) {
      clearTimeout(successTimeoutRef.current);
      successTimeoutRef.current = null;
    }
    setClassrooms([]);
    selectClassroom('');
    setSessions([]);
    selectSession('');
    clearRoster();
    setStudentSummary(null);
    setParentLinks([]);
    selectedChildRef.current = initialStudentId || '';
    setSelectedChildId(initialStudentId || '');
    setReadError(null);
    setSaveError(null);
    setCreateError(null);
    setSavedSuccess(false);
    setIsSaving(false);
    setIsCreatingSession(false);
    setShowSessionModal(false);

    if (isStudentOrParent) void loadStudentAttendance(initialStudentId || '');
    else void loadTeacherInitial();
  }, [scopeKey, isStudentOrParent, initialStudentId]);

  const handleRetryRead = async () => {
    if (!isCurrentScope(scopeKey, renderedScopeGeneration)) return;
    if (isStudentOrParent) {
      await loadStudentAttendance();
    } else if (activeSessionId) {
      await loadRoster(activeSessionId);
    } else if (selectedClassroomId) {
      await loadSessions(selectedClassroomId, selectedDate);
    } else {
      await loadTeacherInitial();
    }
  };

  const handleClassChange = async (cId: string) => {
    if (saveInFlightRef.current || createInFlightRef.current) return;
    filterGeneration.current++;
    initialRequest.current++;
    setSavedSuccess(false);
    sessionsRequest.current++;
    rosterRequest.current++;
    setReadError(null);
    setSaveError(null);
    selectClassroom(cId);
    selectSession('');
    clearRoster();
    await loadSessions(cId, selectedDateRef.current);
  };

  const handleDateChange = async (date: string) => {
    if (saveInFlightRef.current || createInFlightRef.current) return;
    filterGeneration.current++;
    selectedDateRef.current = date;
    setSavedSuccess(false);
    setSessions([]);
    sessionsRequest.current++;
    rosterRequest.current++;
    setReadError(null);
    setSaveError(null);
    setSelectedDate(date);
    selectSession('');
    clearRoster();
    if (selectedClassroomRef.current) await loadSessions(selectedClassroomRef.current, date);
    else setIsLoading(false);
  };

  const handleSessionChange = (id: string) => {
    if (saveInFlightRef.current || createInFlightRef.current || isLoading ||
        scopeRef.current !== scopeKey || renderedFilter !== filterGeneration.current ||
        renderedSessionsRequest !== sessionsRequest.current || renderedRosterRequest !== rosterRequest.current ||
        !sessions.some(session => session.id === id)) return;
    filterGeneration.current++;
    setSaveError(null);
    setSavedSuccess(false);
    selectSession(id);
    void loadRoster(id);
  };

  const setStudentStatus = (studentId: string, status: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED') => {
    if (readOnly || isLoading || saveInFlightRef.current) return;
    setSaveError(null);
    setAttendanceMap((prev) => ({ ...prev, [studentId]: status }));
  };

  const handleMarkAll = (status: 'PRESENT' | 'ABSENT') => {
    if (readOnly || isLoading || saveInFlightRef.current) return;
    setSaveError(null);
    const updated: Record<string, any> = {};
    students.forEach((s) => {
      updated[s.id] = status;
    });
    setAttendanceMap(updated);
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClassroomId || createInFlightRef.current) return;
    const expectedScope = scopeKey;
    const expectedGeneration = scopeGeneration.current;
    const classroomId = selectedClassroomId;
    const date = selectedDate;
    const operation = ++createOperationRef.current;
    const filter = filterGeneration.current;
    const isCurrent = () => isCurrentScope(expectedScope, expectedGeneration) &&
      operation === createOperationRef.current && filter === filterGeneration.current;
    createInFlightRef.current = true;
    setCreateError(null);
    setIsCreatingSession(true);
    try {
      const res = await platformApi.createAttendanceSession({
        classroomId,
        date,
        title: sessionTitle,
        periodNumber: sessionPeriod,
      });
      if (!isCurrent()) return;
      await loadSessions(classroomId, date, res.data.id);
      if (!isCurrent()) return;
      setShowSessionModal(false);
    } catch {
      if (isCurrent()) setCreateError('تعذر إنشاء جلسة الحضور. حاول مرة أخرى.');
    } finally {
      if (operation === createOperationRef.current) {
        createInFlightRef.current = false;
        if (isCurrentScope(expectedScope, expectedGeneration)) setIsCreatingSession(false);
      }
    }
  };

  const handleSaveAttendance = async () => {
    if (!selectedClassroomId || !selectedDate || readOnly || isLoading || saveInFlightRef.current) return;
    const expectedScope = scopeKey;
    const expectedGeneration = scopeGeneration.current;
    const sessionId = activeSessionId;
    const operation = ++saveOperationRef.current;
    const filter = filterGeneration.current;
    const isCurrent = () => isCurrentScope(expectedScope, expectedGeneration) &&
      operation === saveOperationRef.current && filter === filterGeneration.current && sessionId === activeSessionRef.current;
    saveInFlightRef.current = true;
    setIsSaving(true);
    setSavedSuccess(false);
    setSaveError(null);
    try {
      const records = Object.entries(attendanceMap).map(([studentId, status]) => ({
        studentId,
        status: status as string,
        notes: notesMap[studentId] || undefined,
      }));

      await platformApi.submitSessionRollCall(sessionId, records);
      if (!isCurrent()) return;
      await loadRoster(sessionId);
      if (!isCurrent()) return;
      setSavedSuccess(true);
      if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
      successTimeoutRef.current = setTimeout(() => {
        if (isCurrent()) setSavedSuccess(false);
      }, 3000);
    } catch {
      if (isCurrent()) setSaveError('تعذر حفظ سجل الحضور. لم نفقد التعديلات، حاول مرة أخرى.');
    } finally {
      if (operation === saveOperationRef.current) {
        saveInFlightRef.current = false;
        if (isCurrentScope(expectedScope, expectedGeneration)) setIsSaving(false);
      }
    }
  };

  if (isStudentOrParent) {
    return (
      <div className="space-y-6">
        {readError && (
          <div role="alert" className="p-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs flex items-center justify-between gap-3">
            <span>{readError}</span>
            <button onClick={handleRetryRead} disabled={isLoading} className="px-3 py-1.5 rounded-xl bg-slate-900 border border-rose-500/30 font-bold shrink-0">
              إعادة المحاولة
            </button>
          </div>
        )}

        {isParent && parentLinks.length > 0 && (
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
            <label htmlFor="attendance-child" className="block text-xs font-bold text-slate-200">اختر الابن / الطالب لعرض حضوره</label>
            <select
              id="attendance-child"
              aria-label="اختر الطالب"
              value={parentLinks.some(link => link.studentId === selectedChildId) ? selectedChildId : ''}
              onChange={event => void handleChildChange(event.target.value)}
              className="px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
            >
              <option value="" disabled>اختر الطالب</option>
              {parentLinks.map(link => <option key={link.id} value={link.studentId}>{link.studentName || 'طالب'}</option>)}
            </select>
          </div>
        )}
        {isParent && !isLoading && !readError && !parentLinks.length && (
          <p className="p-5 rounded-2xl border border-slate-800 text-sm text-slate-300">لا يوجد أبناء مرتبطون بحسابك في هذه المؤسسة. راجع إدارة المدرسة لربط الطالب.</p>
        )}

        {/* Student Attendance Header */}
        <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-emerald-950/50 via-slate-900/80 to-slate-950/80 border border-emerald-500/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <Badge variant="emerald">سجل الحضور والانضباط المدرسي</Badge>
            <h2 className="text-xl sm:text-2xl font-black text-white">تقرير الحضور والغياب اليومي</h2>
            <p className="text-xs sm:text-sm text-slate-300">
              {isParent
                ? `متابعة حضور الطالب: ${parentLinks.find(link => link.studentId === selectedChildId)?.studentName || 'اختر الطالب'}`
                : 'متابعة دقيقة لنسبة حضورك وانضباطك، وأيام التأخير والأعذار المعتمدة.'}
            </p>
          </div>

          <div className="flex items-center gap-4 bg-slate-900/90 border border-emerald-500/30 p-4 rounded-2xl">
            <div className="text-center">
              <span className="text-[11px] text-slate-400 block">نسبة الحضور</span>
              <span className="text-2xl font-black text-emerald-400">
                {studentSummary?.attendanceRate != null ? `${studentSummary.attendanceRate}%` : '—'}
              </span>
            </div>
            <div className="h-8 w-px bg-slate-800" />
            <div className="text-center">
              <span className="text-[11px] text-slate-400 block">إجمالي الجلسات</span>
              <span className="text-2xl font-black text-white">
                {studentSummary?.totalDays ?? '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-slate-900/60 border border-emerald-500/20 text-center space-y-1">
            <span className="text-xs text-slate-400 font-semibold">حضور</span>
            <span className="text-xl font-bold text-emerald-400 block">{studentSummary?.presentDays ?? '—'} جلسة</span>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 border border-rose-500/20 text-center space-y-1">
            <span className="text-xs text-slate-400 font-semibold">غياب بدون عذر</span>
            <span className="text-xl font-bold text-rose-400 block">{studentSummary?.absentDays ?? '—'} جلسة</span>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 border border-amber-500/20 text-center space-y-1">
            <span className="text-xs text-slate-400 font-semibold">تأخر</span>
            <span className="text-xl font-bold text-amber-400 block">{studentSummary?.lateDays ?? '—'} جلسة</span>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 border border-blue-500/20 text-center space-y-1">
            <span className="text-xs text-slate-400 font-semibold">غياب بعذر معتمد</span>
            <span className="text-xl font-bold text-blue-400 block">{studentSummary?.excusedDays ?? '—'} جلسة</span>
          </div>
        </div>

        {/* Attendance Log Table */}
        {(studentSummary || isLoading) && (
        <div className="rounded-3xl bg-slate-900/60 border border-slate-800 overflow-hidden">
          <div className="p-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between">
            <span className="font-bold text-xs text-slate-200 flex items-center gap-2">
              <History className="w-4 h-4 text-emerald-400" />
              سجل جلسات الحضور
            </span>
          </div>

          <div className="divide-y divide-slate-800/60">
            {isLoading ? <div role="status" className="p-6 text-xs text-slate-400">جاري تحميل سجل الحضور...</div> : studentSummary?.records && studentSummary.records.length > 0 ? (
              studentSummary.records.map((rec: AttendanceRecord) => (
                <div key={rec.id} className="p-4 flex items-center justify-between hover:bg-slate-800/30 text-xs">
                  <div className="space-y-0.5">
                    <span className="font-bold text-slate-200 block">{rec.date}</span>
                    {rec.notes && <span className="text-[11px] text-slate-400">{rec.notes}</span>}
                  </div>

                  <Badge
                    variant={
                      rec.status === 'PRESENT'
                        ? 'emerald'
                        : rec.status === 'LATE'
                        ? 'amber'
                        : rec.status === 'EXCUSED'
                        ? 'blue'
                        : 'rose'
                    }
                  >
                    {rec.status === 'PRESENT'
                      ? 'حاضر'
                      : rec.status === 'LATE'
                      ? 'متأخر'
                      : rec.status === 'EXCUSED'
                      ? 'مستأذن'
                      : 'غائب'}
                  </Badge>
                </div>
              ))
            ) : (
              <div className="text-center py-10 text-slate-500 text-xs">
                لا توجد سجلات حضور مسجلة حتى الآن.
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    );
  }

  // Teacher / Admin View
  const presentCount = Object.values(attendanceMap).filter((s) => s === 'PRESENT').length;
  const absentCount = Object.values(attendanceMap).filter((s) => s === 'ABSENT').length;
  const lateCount = Object.values(attendanceMap).filter((s) => s === 'LATE').length;
  const excusedCount = Object.values(attendanceMap).filter((s) => s === 'EXCUSED').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white">رصد الحضور والغياب اليومي</h2>
          <p className="text-xs sm:text-sm text-slate-400">
            جلسات النداء الصباحي، الحصص الدراسية، تسجيل التأخير والأعذار، وحفظ السجلات فورياً.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <input
            type="date"
            value={selectedDate}
            disabled={isSaving || isCreatingSession}
            onChange={(e) => handleDateChange(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-mono font-semibold text-slate-200 focus:border-emerald-500 focus:outline-none"
          />

          <select
            value={selectedClassroomId}
            disabled={isSaving || isCreatingSession}
            onChange={(e) => handleClassChange(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <button
            disabled={isSaving || isCreatingSession}
            onClick={() => { setCreateError(null); setShowSessionModal(true); }}
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-emerald-500/30 hover:border-emerald-400 text-emerald-300 font-bold text-xs transition flex items-center gap-1.5 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            جلسة نداء / حصة
          </button>
        </div>
      </div>

      {readError && (
        <div role="alert" className="p-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs flex items-center justify-between gap-3">
          <span>{readError}</span>
          <button onClick={handleRetryRead} disabled={isLoading} className="px-3 py-1.5 rounded-xl bg-slate-900 border border-rose-500/30 font-bold shrink-0">
            إعادة المحاولة
          </button>
        </div>
      )}

      {saveError && (
        <div role="alert" className="p-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs">
          {saveError}
        </div>
      )}

      {/* Sessions Bar */}
      {sessions.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {sessions.map((sess) => (
            <button
              key={sess.id}
              disabled={isLoading || isSaving || isCreatingSession}
              onClick={() => handleSessionChange(sess.id)}
              className={`px-4 py-2 rounded-2xl text-xs font-bold transition flex items-center gap-2 shrink-0 ${
                activeSessionId === sess.id
                  ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
                  : 'bg-slate-900/80 border border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              <span>{sess.title || `حصة ${sess.periodNumber || 1}`}</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-lg font-mono ${
                activeSessionId === sess.id ? 'bg-slate-950/30 text-slate-950' : 'bg-slate-800 text-slate-400'
              }`}>
                {sess.presentCount}/{sess.totalStudents}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Summary Chips + Quick Actions Bar */}
      <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-xs overflow-x-auto w-full md:w-auto">
          <span className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 font-bold">
            حاضر: {presentCount}
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 font-bold">
            غائب: {absentCount}
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 font-bold">
            متأخر: {lateCount}
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-300 font-bold">
            مستأذن: {excusedCount}
          </span>
        </div>

        <div className="flex items-center gap-2.5 w-full md:w-auto justify-end">
          <button
            onClick={() => handleMarkAll('PRESENT')}
            disabled={readOnly || isLoading || isSaving}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
          >
            تحديد الجميع حاضر
          </button>
          <button
            onClick={handleSaveAttendance}
            disabled={isSaving || isLoading || readOnly || !students.length}
            className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-emerald-500/20 flex items-center gap-1.5"
          >
            {savedSuccess ? (
              <>
                <Check className="w-4 h-4" />
                تم الحفظ بنجاح
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                {isSaving ? 'جاري الحفظ...' : readOnly && activeSessionId ? 'جلسة معتمدة' : 'حفظ واعتماد الكشف'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Roll Call Roster List */}
      <div className="rounded-3xl bg-slate-900/60 border border-slate-800 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs text-slate-300">
            <thead className="bg-slate-950/80 border-b border-slate-800 text-slate-400 font-bold uppercase">
              <tr>
                <th className="px-6 py-4 text-start">اسم الطالب</th>
                <th className="px-6 py-4 text-start">الرقم الأكاديمي</th>
                <th className="px-6 py-4 text-center">حالة الحضور</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-medium">
              {isLoading ? (
                <tr>
                  <td colSpan={3} className="text-center py-12">
                    <div className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin mx-auto" />
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={3} className="text-center py-12 text-slate-500">
                    {activeSessionId ? 'لا يوجد طلاب مؤهلون لهذه الجلسة' : 'افتح جلسة لعرض كشف الحضور'}
                  </td>
                </tr>
              ) : (
                students.map((student) => {
                  const status = attendanceMap[student.id] || 'PRESENT';
                  return (
                    <tr key={student.id} className="hover:bg-slate-800/30 transition">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-slate-300">
                            {student.fullName.charAt(0)}
                          </div>
                          <div>
                            <span className="font-bold text-slate-100 block">{student.fullName}</span>
                            <span className="text-[11px] text-slate-500">{student.studentIdNumber || '—'}</span>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 font-mono text-slate-400">{student.studentIdNumber || '—'}</td>
                      <td className="px-6 py-4">
                        <div className="flex items-center justify-center gap-1.5">
                          {/* Present */}
                          <button
                            disabled={readOnly || isLoading || isSaving}
                            onClick={() => setStudentStatus(student.id, 'PRESENT')}
                            className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1 ${
                              status === 'PRESENT'
                                ? 'bg-emerald-500 text-slate-950 shadow'
                                : 'bg-slate-950 text-slate-400 hover:text-emerald-300'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            حاضر
                          </button>

                          {/* Late */}
                          <button
                            disabled={readOnly || isLoading || isSaving}
                            onClick={() => setStudentStatus(student.id, 'LATE')}
                            className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1 ${
                              status === 'LATE'
                                ? 'bg-amber-500 text-slate-950 shadow'
                                : 'bg-slate-950 text-slate-400 hover:text-amber-300'
                            }`}
                          >
                            <Clock className="w-3.5 h-3.5" />
                            متأخر
                          </button>

                          {/* Absent */}
                          <button
                            disabled={readOnly || isLoading || isSaving}
                            onClick={() => setStudentStatus(student.id, 'ABSENT')}
                            className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1 ${
                              status === 'ABSENT'
                                ? 'bg-rose-500 text-white shadow'
                                : 'bg-slate-950 text-slate-400 hover:text-rose-300'
                            }`}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            غائب
                          </button>

                          {/* Excused */}
                          <button
                            disabled={readOnly || isLoading || isSaving}
                            onClick={() => setStudentStatus(student.id, 'EXCUSED')}
                            className={`px-3 py-1.5 rounded-xl font-bold transition flex items-center gap-1 ${
                              status === 'EXCUSED'
                                ? 'bg-blue-500 text-white shadow'
                                : 'bg-slate-950 text-slate-400 hover:text-blue-300'
                            }`}
                          >
                            <AlertCircle className="w-3.5 h-3.5" />
                            مستأذن
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Session Modal */}
      {showSessionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md p-6 rounded-3xl bg-slate-900 border border-slate-800 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                إنشاء جلسة نداء / رصد حصة
              </h3>
              <button disabled={isCreatingSession} onClick={() => { setCreateError(null); setShowSessionModal(false); }} className="text-slate-400 hover:text-white disabled:opacity-50">
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div role="alert" className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateSession} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="text-slate-300 font-semibold">عنوان الجلسة</label>
                <input
                  type="text"
                  required
                  disabled={isCreatingSession}
                  placeholder="مثال: طابور الصباح أو الحصة الأولى"
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300 font-semibold">رقم الحصة / الفترة</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  disabled={isCreatingSession}
                  value={sessionPeriod}
                  onChange={(e) => setSessionPeriod(Number(e.target.value))}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none font-mono"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isCreatingSession}
                  onClick={() => { setCreateError(null); setShowSessionModal(false); }}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold hover:bg-slate-700 transition disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isCreatingSession}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition"
                >
                  {isCreatingSession ? 'جاري الإنشاء...' : 'إنشاء الجلسة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
