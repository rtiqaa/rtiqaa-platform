import type { StudentBehaviorRecord } from '../types';

export const isStudentBehaviorRecord = (value: unknown): value is StudentBehaviorRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const textFields = ['id', 'organizationId', 'studentId', 'type', 'title', 'description', 'incidentDate', 'recordedBy', 'createdAt'];
  return [
    textFields.every(field => typeof record[field] === 'string'),
    Boolean(record.id), Boolean(record.organizationId), Boolean(record.studentId),
    Number.isFinite(record.points),
    ['OPEN', 'UNDER_REVIEW', 'RESOLVED'].includes(String(record.status)),
    ['POSITIVE_PRAISE', 'MERIT', 'MINOR_INFRACTION', 'MAJOR_INFRACTION', 'COUNSELING_REFERRAL', 'SUSPENSION_NOTICE'].includes(String(record.type)),
    record.actionTaken === undefined || typeof record.actionTaken === 'string',
  ].every(Boolean);
};
