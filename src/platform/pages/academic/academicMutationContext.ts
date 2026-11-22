import { useEffect, useRef } from 'react';
import {
  currentAcademicRequestScope, sameAcademicRequestScope,
  type AcademicRequestScope,
} from './academicRequestGate';

// An old account/tenant's response must not display an alert in a new workspace.
// The HTTP request itself was already sent with its original authorization.
export const canReportAcademicMutation = (
  started: AcademicRequestScope,
  now: AcademicRequestScope,
  stillMounted: boolean,
): boolean => stillMounted && sameAcademicRequestScope(started, now);

export function useAcademicMutationContext(): () => () => boolean {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  return () => {
    const started = currentAcademicRequestScope();
    return () => canReportAcademicMutation(
      started, currentAcademicRequestScope(), mounted.current,
    );
  };
}
