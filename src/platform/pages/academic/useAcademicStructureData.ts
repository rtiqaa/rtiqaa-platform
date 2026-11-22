import { useCallback, useEffect, useState } from 'react';
import {
  readAcademicDomain, type AcademicDomain,
} from './academicDataLoaders';
import { AcademicRequestGate, currentAcademicRequestScope } from './academicRequestGate';
import {
  markAcademicDomainLoading, selectAcademicDomainSnapshot, storeAcademicDomainSnapshot,
  type AcademicDomainSnapshots, type AcademicDomainStatuses,
} from './academicLoadState';

const initialStatus = () => ({ loaded: false, loading: false, error: null });

const initialStatuses = (): AcademicDomainStatuses => ({
  calendar: initialStatus(),
  grades_classrooms: initialStatus(),
  subjects: initialStatus(),
  teacher_assignments: initialStatus(),
  student_enrollments: initialStatus(),
  parent_links: initialStatus(),
});

const createGates = (): Record<AcademicDomain, AcademicRequestGate> => ({
  calendar: new AcademicRequestGate(currentAcademicRequestScope),
  grades_classrooms: new AcademicRequestGate(currentAcademicRequestScope),
  subjects: new AcademicRequestGate(currentAcademicRequestScope),
  teacher_assignments: new AcademicRequestGate(currentAcademicRequestScope),
  student_enrollments: new AcademicRequestGate(currentAcademicRequestScope),
  parent_links: new AcademicRequestGate(currentAcademicRequestScope),
});

export function useAcademicStructureData() {
  const [snapshots, setSnapshots] = useState<AcademicDomainSnapshots>({});
  const [statuses, setStatuses] = useState(initialStatuses);
  const [requestGates] = useState(createGates);

  useEffect(() => {
    const gates = Object.values(requestGates);
    gates.forEach((gate) => gate.activate());
    return () => gates.forEach((gate) => gate.invalidate());
  }, []);

  const refresh = useCallback(async (domain: AcademicDomain): Promise<void> => {
    const isCurrent = requestGates[domain].begin();
    if (!isCurrent()) return; // unmounted or changed account/tenant
    setStatuses((previous) => markAcademicDomainLoading(previous, domain));
    try {
      const snapshot = await readAcademicDomain(domain);
      if (!isCurrent()) return; // superseded read for this domain or changed context
      setSnapshots((previous) => storeAcademicDomainSnapshot(previous, domain, snapshot));
      setStatuses((previous) => ({
        ...previous,
        [domain]: { loaded: true, loading: false, error: null },
      }));
    } catch (error) {
      if (!isCurrent()) return;
      setStatuses((previous) => ({
        ...previous,
        [domain]: {
          ...previous[domain], loading: false,
          error: 'تعذر تحميل بيانات القسم. تحقق من الاتصال ثم أعد المحاولة.',
        },
      }));
      throw error; // post-write refresh failures must be visible to the caller
    }
  }, []);

  const dataFor = useCallback(
    (domain: AcademicDomain) => selectAcademicDomainSnapshot(snapshots, domain),
    [snapshots],
  );
  return { dataFor, statuses, refresh };
}
