import React, { useEffect, useState } from 'react';
import { Award } from 'lucide-react';
import { platformApi } from '../services/api';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import type { ParentStudentLink, StudentBehaviorRecord } from '../types';

const STATUS_LABELS: Record<StudentBehaviorRecord['status'], string> = {
  OPEN: 'مفتوحة',
  UNDER_REVIEW: 'قيد المراجعة',
  RESOLVED: 'تمت المعالجة',
};

type ChildBehavior = { link: ParentStudentLink; records: StudentBehaviorRecord[]; failed: boolean };

type ParentAuth = ReturnType<typeof usePlatformAuth>;

const canViewBehavior = ({ user, activeContext }: ParentAuth) =>
  Boolean(user) && activeContext?.type === 'ORGANIZATION' && Boolean(activeContext.organizationId) && activeContext.role === 'PARENT';

const parentBehaviorScope = ({ user, activeContext }: ParentAuth) =>
  JSON.stringify([user?.id, activeContext?.type, activeContext?.organizationId, activeContext?.membershipId, activeContext?.role]);

const loadChildBehavior = async (link: ParentStudentLink): Promise<ChildBehavior> => {
  try {
    const dossier = await platformApi.getStudentDossier(link.studentId);
    return { link, records: dossier.data?.behaviorRecords || [], failed: false };
  } catch {
    return { link, records: [], failed: true };
  }
};

const renderBehaviorNote = (record: StudentBehaviorRecord) => <div key={record.id} className="rounded-xl border border-slate-800 p-3">
  <div className="flex flex-wrap justify-between gap-2"><span className="text-xs font-bold text-slate-200">{record.title}</span><span className="rounded-full border border-slate-700 px-2 py-1 text-[10px] text-slate-300">{STATUS_LABELS[record.status]} ({record.status})</span></div>
  {record.actionTaken && <p className="mt-2 text-[11px] text-slate-400">الإجراء المتخذ: {record.actionTaken}</p>}
</div>;

const renderChildRecords = (child: ChildBehavior) => {
  if (child.failed) return <p className="mt-2 text-xs text-rose-300">تعذر تحميل السجل لهذا الطالب.</p>;
  if (child.records.length === 0) return <p className="mt-2 text-xs text-slate-500">لا توجد ملاحظات سلوكية.</p>;
  return <div className="mt-3 space-y-2">{child.records.map(renderBehaviorNote)}</div>;
};

const renderChildBehavior = (child: ChildBehavior) => <div key={child.link.id} className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
  <h4 className="text-sm font-bold text-slate-100">{child.link.studentName || 'طالب'}</h4>
  {renderChildRecords(child)}
</div>;

const renderBehaviorContent = (loading: boolean, error: string | null, children: ChildBehavior[]) => {
  if (loading) return <p className="text-xs text-slate-400">جاري تحميل الحالات...</p>;
  if (error) return <p role="alert" className="text-xs text-rose-300">{error}</p>;
  if (children.length === 0) return <p className="text-xs text-slate-500">لا يوجد أبناء مرتبطون بالحساب.</p>;
  return <div className="space-y-4">{children.map(renderChildBehavior)}</div>;
};

export const ParentBehaviorStatusPanel: React.FC = () => {
  const auth = usePlatformAuth();
  const canView = canViewBehavior(auth);
  const scopeKey = parentBehaviorScope(auth);
  const [children, setChildren] = useState<ChildBehavior[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedScope, setLoadedScope] = useState(scopeKey);

  useEffect(() => {
    // A new school/account or effect replay must never reactivate an old request.
    let active = true;
    const cancel = () => { active = false; };
    const whileActive = (apply: () => void) => { if (active) apply(); };
    setChildren([]);
    setError(null);
    setLoadedScope(scopeKey);
    if (!canView) { setLoading(false); return cancel; }
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const linksResponse = await platformApi.getParentStudentLinks();
        if (!active) return;
        const links = linksResponse.data || [];
        const next = await Promise.all(links.map(loadChildBehavior));
        whileActive(() => setChildren(next));
      } catch {
        whileActive(() => setError('تعذر تحميل حالات السلوك.'));
      } finally {
        whileActive(() => setLoading(false));
      }
    };
    load();
    return cancel;
  }, [scopeKey, canView]);

  if (!canView) return null;

  return <section className="mt-6 rounded-3xl border border-slate-800 bg-slate-900/70 p-5 space-y-4" aria-label="حالات السلوك للأبناء">
    <div className="flex items-center gap-2"><Award className="h-5 w-5 text-amber-400" /><div><h3 className="font-bold text-white">حالة الملاحظات السلوكية</h3><p className="text-xs text-slate-400">الحالة الحالية كما سجلتها المدرسة، للعرض فقط.</p></div></div>
    {renderBehaviorContent(loading || loadedScope !== scopeKey, error, children)}
  </section>;
};
