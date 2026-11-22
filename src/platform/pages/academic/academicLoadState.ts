import type { AcademicData, AcademicDomain } from './academicDataLoaders';
import { emptyAcademicData } from './academicDataLoaders';

export interface AcademicLoadingState {
  loaded: boolean;
  loading: boolean;
  error: string | null;
}

export type AcademicDomainStatuses = Record<AcademicDomain, AcademicLoadingState>;
export type AcademicDomainSnapshots = Partial<Record<AcademicDomain, Partial<AcademicData>>>;

// Each domain has its own request gate; an in-flight calendar read must not be
// cancelled by a teacher assignment refresh or leave a permanently loading tab.
export function markAcademicDomainLoading(
  statuses: AcademicDomainStatuses,
  domain: AcademicDomain,
): AcademicDomainStatuses {
  return {
    ...statuses,
    [domain]: { ...statuses[domain], loading: true, error: null },
  };
}

// Snapshots are kept separate because calendar, enrollment and teaching
// domains share reference collections such as years and terms. A late result
// from one must never overwrite another domain's newer reference data.
export function storeAcademicDomainSnapshot(
  snapshots: AcademicDomainSnapshots,
  domain: AcademicDomain,
  snapshot: Partial<AcademicData>,
): AcademicDomainSnapshots {
  return { ...snapshots, [domain]: snapshot };
}

export function selectAcademicDomainSnapshot(
  snapshots: AcademicDomainSnapshots,
  domain: AcademicDomain,
): AcademicData {
  return { ...emptyAcademicData(), ...snapshots[domain] };
}
