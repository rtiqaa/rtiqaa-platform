import { platformApi } from './api';
import type { StudentBehaviorRecord } from '../types';

export type StudentBehaviorStatus = StudentBehaviorRecord['status'];
export type StudentBehaviorUpdate = { status?: StudentBehaviorStatus; actionTaken?: string };

export const studentBehaviorApi = {
  updateStudentBehavior(behaviorId: string, update: StudentBehaviorUpdate) {
    return platformApi.updateStudentBehavior(behaviorId, update);
  },

  deleteStudentBehavior(behaviorId: string) {
    return platformApi.deleteStudentBehavior(behaviorId);
  },
};
