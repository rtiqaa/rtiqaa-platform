import type { Request, Response } from 'express';
import { getPostgresPool } from '../../src/db/postgres.ts';

export interface FeatureInterestInput {
  featureId: string;
  email: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FEATURE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Explicit public-interest allowlist: a syntactically valid slug is not a valid service.
// Contract test prevents drift against planned entries in FeatureRegistry.
export const FEATURE_INTEREST_ELIGIBLE_IDS: ReadonlySet<string> = new Set([
  'parent-portal',
  'learning-paths',
  'skills-portfolio',
  'lifelong-learning',
  'offline-learning',
  'learning-analytics',
  'game-center',
  'challenges',
  'leaderboards',
  'competitions',
  'tournaments',
  'smart-tutor',
  'content-creator-ai',
  'certificates',
  'badges',
  'community',
  'study-groups',
  'content-studio',
  'institutions',
  'corporate-training',
  'university-programs',
  'institution-timetables',
  'institution-operations',
  'global-curricula',
  'subscriptions',
  'store',
  'integrations',
  'achievements',
  'family-safety',
  'help-center',
  'service-status',
  'global-admin',
]);

const consentedBody = (payload: unknown): Record<string, unknown> | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;
  return body.consent === true ? body : null;
};

const hasTextFields = (body: Record<string, unknown>): body is Record<string, unknown> & FeatureInterestInput =>
  typeof body.featureId === 'string' && typeof body.email === 'string';

const isEligibleInterestId = (featureId: string): boolean =>
  featureId.length <= 64 && FEATURE_PATTERN.test(featureId) && FEATURE_INTEREST_ELIGIBLE_IDS.has(featureId);

const isValidInterestEmail = (email: string): boolean =>
  email.length <= 254 && EMAIL_PATTERN.test(email);

export const parseFeatureInterest = (payload: unknown): FeatureInterestInput | null => {
  const body = consentedBody(payload);
  if (!body || !hasTextFields(body)) return null;
  const featureId = body.featureId.trim();
  const email = body.email.trim().toLowerCase();
  return isEligibleInterestId(featureId) && isValidInterestEmail(email)
    ? { featureId, email }
    : null;
};

export interface InsertResult {
  rowCount: number | null;
}

export const saveFeatureInterest = async (
  input: FeatureInterestInput,
  query: (sql: string, values: unknown[]) => Promise<InsertResult>,
): Promise<'CREATED' | 'ALREADY_REGISTERED'> => {
  const result = await query(
    'INSERT INTO global_feature_interest (feature_id, email) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [input.featureId, input.email],
  );
  return result.rowCount === 1 ? 'CREATED' : 'ALREADY_REGISTERED';
};

/** Public opt-in with durable PostgreSQL only; fail closed when not configured. */
export const submitFeatureInterest = async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store');
  const input = parseFeatureInterest(req.body);
  if (!input) {
    res.status(400).json({ success: false, error: 'INVALID_INTEREST_OR_CONSENT' });
    return;
  }
  const pool = getPostgresPool();
  if (!pool) {
    res.status(503).json({ success: false, error: 'FEATURE_INTEREST_STORAGE_UNAVAILABLE' });
    return;
  }
  try {
    await saveFeatureInterest(input, (sql, values) => pool.query(sql, values));
    // Return one identical success envelope for new and duplicate registrations.
    // Public responses must not reveal whether a specific address already opted in.
    res.status(200).json({ success: true, status: 'INTEREST_RECORDED' });
  } catch {
    // Never acknowledge a registration that has not been stored.
    res.status(503).json({ success: false, error: 'FEATURE_INTEREST_STORAGE_UNAVAILABLE' });
  }
};
