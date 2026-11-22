import React, { useEffect, useRef, useState } from 'react';
import { Award, RefreshCw, Trash2, X } from 'lucide-react';
import { platformApi } from '../services/api';
import { studentBehaviorApi, type StudentBehaviorStatus } from '../services/studentBehaviorApi';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import type { StudentBehaviorRecord } from '../types';

const STATUS_LABELS: Record<StudentBehaviorStatus, string> = {
  OPEN: 'مفتوحة',
  UNDER_REVIEW: 'قيد المراجعة',
  RESOLVED: 'تمت المعالجة',
};

type BehaviorAuth = ReturnType<typeof usePlatformAuth>;

const canManageBehavior = ({ user, activeContext }: BehaviorAuth, isAdmin: boolean, role: string | undefined) =>
  Boolean(user) && Boolean(activeContext?.organizationId) && (isAdmin || role === 'TEACHER');

const refreshDisabled = (studentId: string, loading: boolean, savingId: string | null) =>
  !studentId || loading || Boolean(savingId);

const behaviorAccess = (auth: BehaviorAuth) => {
  const { user, activeContext } = auth;
  const role = activeContext?.type === 'ORGANIZATION' ? activeContext.role : undefined;
  const isAdmin = Boolean(user) && ['ORG_ADMIN', 'SUPER_ADMIN'].includes(role || '');
  const canManage = canManageBehavior(auth, isAdmin, role);
  return { isAdmin, canManage, role };
};

const behaviorScopeKey = ({ user, activeContext }: BehaviorAuth, role: string | undefined) =>
  JSON.stringify([user?.id, activeContext?.type, activeContext?.organizationId, activeContext?.membershipId, role]);

const behaviorError = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback;
const recordAction = (record: StudentBehaviorRecord) => record.actionTaken || '';

const renderBehaviorHeader = (closeDialog: () => void) => <div className="flex items-center justify-between gap-3">
  <div><h2 className="font-black text-white">إدارة حالات السلوك</h2><p className="text-xs text-slate-400">تحديث الحالة والإجراء المتخذ. الحذف متاح للإدارة فقط.</p></div>
  <button type="button" aria-label="إغلاق إدارة حالات السلوك" onClick={closeDialog} className="rounded-xl border border-slate-800 p-2 text-slate-300"><X className="h-4 w-4" /></button>
</div>;

const renderStudentSelector = (options: {
  studentId: string;
  students: Array<{ id: string; fullName: string }>;
  selectStudent: (id: string) => void;
  refreshDisabled: boolean;
  refresh: () => void;
}) => <div className="flex gap-2">
  <select aria-label="الطالب" value={options.studentId} onChange={event => options.selectStudent(event.target.value)} className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 p-3 text-sm text-white">
    <option value="">اختر الطالب</option>{options.students.map(student => <option key={student.id} value={student.id}>{student.fullName}</option>)}
  </select>
  <button type="button" aria-label="تحديث سجل السلوك" disabled={options.refreshDisabled} onClick={options.refresh} className="rounded-xl border border-slate-800 px-3 text-slate-300"><RefreshCw className="h-4 w-4" /></button>
</div>;

type BehaviorRowProps = {
  record: StudentBehaviorRecord;
  disabled: boolean;
  isAdmin: boolean;
  onSave: (record: StudentBehaviorRecord, status: StudentBehaviorStatus, actionTaken: string) => Promise<void>;
  onDelete: (recordId: string) => Promise<void>;
};

const BehaviorRow: React.FC<BehaviorRowProps> = ({ record, disabled, isAdmin, onSave, onDelete }) => {
  const [status, setStatus] = useState<StudentBehaviorStatus>(record.status);
  const [actionTaken, setActionTaken] = useState(recordAction(record));
  useEffect(() => { setStatus(record.status); setActionTaken(recordAction(record)); }, [record.id, record.status, record.actionTaken]);
  const changed = status !== record.status || actionTaken !== recordAction(record);
  return <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold text-slate-100">{record.title}</h3><p className="mt-1 text-xs text-slate-400">{record.description}</p></div><span className="text-[11px] text-slate-500">{record.incidentDate}</span></div>
    <div className="grid gap-3 md:grid-cols-[180px_1fr_auto]">
      <select aria-label="حالة الملاحظة" value={status} disabled={disabled} onChange={event => setStatus(event.target.value as StudentBehaviorStatus)} className="rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white">
        {(Object.keys(STATUS_LABELS) as StudentBehaviorStatus[]).map(value => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
      </select>
      <input aria-label="الإجراء المتخذ" value={actionTaken} disabled={disabled} onChange={event => setActionTaken(event.target.value)} placeholder="الإجراء المتخذ" className="rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white" />
      <button type="button" disabled={disabled || !changed} onClick={() => { onSave(record, status, actionTaken); }} className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-40">حفظ</button>
    </div>
    {isAdmin && <button type="button" disabled={disabled} onClick={() => { onDelete(record.id); }} className="text-xs text-rose-300 disabled:opacity-40"><Trash2 className="inline-block h-3.5 w-3.5 ms-1" /> حذف السجل</button>}
  </div>;
};

const renderBehaviorRecords = ({ loading, records, ...rowProps }: Omit<BehaviorRowProps, 'record'> & {
  loading: boolean;
  records: StudentBehaviorRecord[];
}) => {
  if (loading) return <p className="text-sm text-slate-400">جاري تحميل السجل...</p>;
  if (records.length === 0) return <p className="rounded-xl border border-slate-800 p-5 text-center text-sm text-slate-500">لا توجد سجلات سلوكية لهذا الطالب.</p>;
  return <div className="space-y-3">{records.map(record => <BehaviorRow key={record.id} record={record} {...rowProps} />)}</div>;
};

export const StudentBehaviorManager: React.FC = () => {
  const auth = usePlatformAuth();
  const { isAdmin, canManage, role } = behaviorAccess(auth);
  const scopeKey = behaviorScopeKey(auth, role);
  const currentScope = useRef(scopeKey);
  currentScope.current = scopeKey;
  const [viewScope, setViewScope] = useState(scopeKey);
  const scopeMatches = viewScope === scopeKey;
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState<Array<{ id: string; fullName: string }>>([]);
  const [studentId, setStudentId] = useState('');
  const [records, setRecords] = useState<StudentBehaviorRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const selectedStudent = useRef('');
  const mutationInFlight = useRef(false);

  useEffect(() => {
    ++requestId.current;
    selectedStudent.current = '';
    mutationInFlight.current = false;
    setOpen(false);
    setStudents([]);
    setStudentId('');
    setRecords([]);
    setLoading(false);
    setSavingId(null);
    setError(null);
    setViewScope(scopeKey);
  }, [scopeKey]);

  const selectStudent = (id: string) => {
    if (scopeKey !== currentScope.current) return;
    ++requestId.current;
    selectedStudent.current = id;
    setStudentId(id);
    setRecords([]);
    setError(null);
    setLoading(false);
  };

  const closeDialog = () => {
    ++requestId.current;
    selectedStudent.current = '';
    setRecords([]);
    setLoading(false);
    setError(null);
    setOpen(false);
  };

  const forCurrentRequest = (current: number, apply: () => void) => {
    if (current === requestId.current) apply();
  };

  const loadRecords = async (targetStudentId = studentId) => {
    if (!canManage || scopeKey !== currentScope.current) return;
    const current = ++requestId.current;
    selectedStudent.current = targetStudentId;
    setRecords([]);
    if (!targetStudentId) { setLoading(false); return; }
    setLoading(true);
    setError(null);
    try {
      const response = await platformApi.getStudentBehavior(targetStudentId);
      forCurrentRequest(current, () => setRecords(response.data || []));
    } catch (cause) {
      forCurrentRequest(current, () => setError(behaviorError(cause, 'تعذر تحميل سجل السلوك')));
    } finally {
      forCurrentRequest(current, () => setLoading(false));
    }
  };

  useEffect(() => {
    let active = true;
    if (open && canManage && scopeMatches) {
      platformApi.getStudents(new URLSearchParams()).then(response => {
        if (!active) return;
        const next = (response.data || []).map(student => ({ id: student.id, fullName: student.fullName }));
        setStudents(next);
        setStudentId(current => current || next[0]?.id || '');
      }).catch(cause => {
        if (active) setError(behaviorError(cause, 'تعذر تحميل الطلاب'));
      });
    }
    return () => { active = false; };
  }, [open, canManage, scopeKey, scopeMatches]);

  useEffect(() => {
    if (open && canManage && scopeMatches) loadRecords(studentId);
    return () => { ++requestId.current; };
  }, [open, studentId, canManage, scopeKey, scopeMatches]);

  const isCurrentSelection = (record: StudentBehaviorRecord | undefined) =>
    scopeKey === currentScope.current && !mutationInFlight.current && record?.studentId === selectedStudent.current;

  const beginMutation = (record: StudentBehaviorRecord | undefined, allowed: boolean) => {
    if (!record || !allowed || !isCurrentSelection(record)) return undefined;
    mutationInFlight.current = true;
    setSavingId(record.id);
    setError(null);
    return requestId.current;
  };

  const finishMutation = () => {
    if (scopeKey !== currentScope.current) return;
    mutationInFlight.current = false;
    setSavingId(null);
  };

  const runMutation = async (
    record: StudentBehaviorRecord | undefined,
    allowed: boolean,
    operation: () => Promise<(current: StudentBehaviorRecord[]) => StudentBehaviorRecord[]>,
    failureMessage: string,
  ) => {
    const currentRequest = beginMutation(record, allowed);
    if (currentRequest === undefined) return;
    try {
      const update = await operation();
      if (currentRequest === requestId.current) setRecords(update);
    } catch (cause) {
      if (currentRequest === requestId.current) setError(behaviorError(cause, failureMessage));
    } finally {
      finishMutation();
    }
  };

  const updateRecord = (record: StudentBehaviorRecord, status: StudentBehaviorStatus, actionTaken: string) =>
    runMutation(record, canManage, async () => {
      const response = await studentBehaviorApi.updateStudentBehavior(record.id, { status, actionTaken });
      if (response.data.studentId !== record.studentId || response.data.organizationId !== record.organizationId) {
        throw new Error('INVALID_RESPONSE');
      }
      return current => current.map(item => item.id === record.id ? response.data : item);
    }, 'تعذر تحديث الملاحظة السلوكية');

  const deleteRecord = (recordId: string) =>
    runMutation(records.find(item => item.id === recordId), isAdmin, async () => {
      await studentBehaviorApi.deleteStudentBehavior(recordId);
      return current => current.filter(item => item.id !== recordId);
    }, 'تعذر حذف الملاحظة السلوكية');

  if (!canManage || !scopeMatches) return null;

  return <>
    <button type="button" onClick={() => setOpen(true)} className="fixed bottom-5 left-5 z-30 rounded-2xl border border-purple-500/30 bg-slate-950 px-4 py-3 text-xs font-bold text-purple-200 shadow-2xl">
      <Award className="inline-block h-4 w-4 ms-2" /> إدارة حالات السلوك
    </button>
    {open && <div className="fixed inset-0 z-50 bg-slate-950/80 p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="إدارة حالات السلوك">
      <div className="mx-auto max-w-4xl rounded-3xl border border-slate-800 bg-slate-950 p-5 space-y-4">
        {renderBehaviorHeader(closeDialog)}
        {renderStudentSelector({ studentId, students, selectStudent,
          refreshDisabled: refreshDisabled(studentId, loading, savingId),
          refresh: () => { if (!mutationInFlight.current) loadRecords(); },
        })}
        {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</div>}
        {renderBehaviorRecords({ loading, records, disabled: Boolean(savingId), isAdmin, onSave: updateRecord, onDelete: deleteRecord })}
      </div>
    </div>}
  </>;
};
