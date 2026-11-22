import { sanitizeString } from './security.ts';
import type { CreateStudentBehaviorInput } from './studentPersistence.ts';
import type { StudentBehaviorType, StudentBehaviorRecord } from './types.ts';

const BEHAVIOR_TYPES: readonly StudentBehaviorType[] = [
  'POSITIVE_PRAISE', 'MERIT', 'MINOR_INFRACTION',
  'MAJOR_INFRACTION', 'COUNSELING_REFERRAL', 'SUSPENSION_NOTICE',
];
type BehaviorStatus = StudentBehaviorRecord['status'];
const STATUSES: readonly BehaviorStatus[] = ['OPEN', 'RESOLVED', 'UNDER_REVIEW'];
type Body = Record<string, unknown>;
const isBody = (value: unknown): value is Body =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isValidDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const isValidPoints = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isBehaviorType = (value: unknown): value is StudentBehaviorType =>
  BEHAVIOR_TYPES.includes(value as StudentBehaviorType);
const isBehaviorStatus = (value: unknown): value is BehaviorStatus =>
  STATUSES.includes(value as BehaviorStatus);
const isOptionalValue = (value: unknown, validate: (value: unknown) => boolean): boolean =>
  value === undefined || validate(value);
const isActionText = (value: unknown): value is string => typeof value === 'string';

const hasValidOptionalIncidentFields = (data: Body): boolean => [
  isOptionalValue(data.points, isValidPoints),
  isOptionalValue(data.actionTaken, isActionText),
  isOptionalValue(data.incidentDate, isValidDate),
].every(Boolean);

export type BehaviorInputResult =
  | { ok: true; value: CreateStudentBehaviorInput }
  | { ok: false; error: 'MISSING_FIELDS' | 'INVALID_TYPE' | 'INVALID_BEHAVIOR_INPUT' };

const hasRequiredIncidentFields = (data: Body): boolean =>
  Boolean(sanitizeString(data.title) && sanitizeString(data.description) && data.type);

const validateIncident = (data: Body): 'MISSING_FIELDS' | 'INVALID_TYPE' | 'INVALID_BEHAVIOR_INPUT' | undefined => {
  if (!hasRequiredIncidentFields(data)) return 'MISSING_FIELDS';
  if (!isBehaviorType(data.type)) return 'INVALID_TYPE';
  if (!hasValidOptionalIncidentFields(data)) return 'INVALID_BEHAVIOR_INPUT';
  return undefined;
};

type BehaviorContext = { organizationId: string; studentId: string; recordedBy: string };
const normalizeIncident = (body: Body, context: BehaviorContext): CreateStudentBehaviorInput => ({
  ...context,
  type: body.type as StudentBehaviorType,
  title: sanitizeString(body.title),
  description: sanitizeString(body.description),
  points: (body.points as number | undefined) ?? 0,
  actionTaken: body.actionTaken === undefined ? undefined : sanitizeString(body.actionTaken),
  incidentDate: (body.incidentDate as string | undefined) ?? new Date().toISOString().slice(0, 10),
  status: 'OPEN',
});

export const parseStudentBehaviorInput = (
  body: unknown,
  context: BehaviorContext,
): BehaviorInputResult => {
  if (!isBody(body)) return { ok: false, error: 'INVALID_BEHAVIOR_INPUT' };
  const error = validateIncident(body);
  if (error) return { ok: false, error };
  return { ok: true, value: normalizeIncident(body, context) };
};

export type BehaviorPatchResult =
  | { ok: true; value: { status?: BehaviorStatus; actionTaken?: string } }
  | { ok: false; error: 'INVALID_BEHAVIOR_PATCH' };

const hasOnlyPatchFields = (data: Body): boolean => {
  const keys = Object.keys(data);
  return keys.length > 0 && keys.every(key => ['status', 'actionTaken'].includes(key));
};
const isValidPatch = (data: Body): boolean => [
  hasOnlyPatchFields(data),
  isOptionalValue(data.status, isBehaviorStatus),
  isOptionalValue(data.actionTaken, isActionText),
  data.status !== undefined || data.actionTaken !== undefined,
].every(Boolean);

export const parseStudentBehaviorPatch = (body: unknown): BehaviorPatchResult => {
  if (!isBody(body) || !isValidPatch(body)) return { ok: false, error: 'INVALID_BEHAVIOR_PATCH' };
  return { ok: true, value: {
    ...(body.status === undefined ? {} : { status: body.status as BehaviorStatus }),
    ...(body.actionTaken === undefined ? {} : { actionTaken: sanitizeString(body.actionTaken) }),
  } };
};
