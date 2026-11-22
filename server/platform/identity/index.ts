import { getPostgresInitializationDiagnostic, getPostgresPool } from "../../../src/db/postgres.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { verifyOtp } from "../security.ts";
import { db } from "../db.ts";
import { PostgresIdentityRepository, type IdentityConnection } from "./postgresRepository.ts";

export type IdentityRepository = Pick<
  PostgresIdentityRepository,
  | "createAcademicYear"
  | "createTerm"
  | "createGradeLevel"
  | "createClassroom"
  | "createSubject"
  | "updateOrganization"
  | "isClassroomInOrg"
  | "getOrganizationById"
  | "getOrganizationBySlug"
  | "getAllOrganizations"
  | "createOrganization"
  | "getUserById"
  | "findUserByEmail"
  | "findUserByPhone"
  | "findUserByGoogleId"
  | "getUsersByOrg"
  | "createUser"
  | "updateUser"
  | "deleteUser"
  | "linkAccountProvider"
  | "unlinkAccountProvider"
  | "getMembershipsByUserId"
  | "getMembershipById"
  | "getMembership"
  | "addMembership"
  | "createMembership"
  | "updateMembership"
  | "removeMembership"
  | "consumePasswordReset"
  | "consumeEmailVerification"
  | "createPasswordResetToken"
  | "createEmailVerificationToken"
  | "getActivePasswordResetTokens"
  | "getActiveEmailVerificationTokens"
  | "markPasswordResetTokenUsed"
  | "markEmailVerificationTokenUsed"
  | "createPhoneOtp"
  | "getLatestActivePhoneOtp"
  | "incrementPhoneOtpAttempts"
  | "markPhoneOtpUsed"
  | "createInvitation"
  | "getInvitationByCode"
  | "getInvitationByCodeForUpdate"
  | "getPendingInvitationsByEmail"
  | "getPendingInvitationByEmailForUpdate"
  | "getInvitationsByOrg"
  | "revokeInvitation"
  | "markInvitationUsed"
  | "createOAuthState"
  | "consumeOAuthState"
>;
const scope = new AsyncLocalStorage<IdentityRepository>();
const postgres = new PostgresIdentityRepository();
const asAsync = (work: (...args: never[]) => unknown) =>
  (...args: never[]) => Promise.resolve().then(() => work(...args));
// The synchronous Map implementation is a development/test adapter only.
const memory = new Proxy({} as IdentityRepository, {
  get(_, key: string) {
    if (key === "updateUser")
      return asAsync((
        userId: string,
        organizationId: string | undefined,
        updates: Record<string, any> = {},
      ) => {
        if (!organizationId) {
          const current = db.getUserById(userId);
          if (!current) return undefined;
          const { authVersion: _ignoredAuthVersion, ...safeUpdates } = updates;
          // Match durable PostgreSQL: credential or verified-email changes
          // invalidate already issued sessions. Caller-provided authVersion
          // must never override the repository's security counter.
          const invalidatesTokens =
            Object.hasOwn(safeUpdates, "passwordHash") ||
            (typeof safeUpdates.email === "string" &&
              safeUpdates.email.trim().toLowerCase() !== current.email.trim().toLowerCase()) ||
            (safeUpdates.emailVerified === true && !current.emailVerified);
          return db.updateUser(userId, undefined, {
            ...safeUpdates,
            ...(invalidatesTokens ? { authVersion: (current.authVersion || 0) + 1 } : {}),
          });
        }
        const allowed = new Set([
          "role",
          "classroomId",
          "studentIdNumber",
          "teacherSpecialization",
          "isActive",
        ]);
        if (Object.keys(updates).some((field) => !allowed.has(field)))
          throw new Error("IDENTITY_FIELD_REQUIRES_OWNER_VERIFICATION");
        const member = db.getMembership(userId, organizationId);
        if (!member) return undefined;
        db.updateMembership(member.id, {
          ...(Object.hasOwn(updates, "role") ? { role: updates.role } : {}),
          ...(Object.hasOwn(updates, "classroomId")
            ? { classroomId: updates.classroomId }
            : {}),
          ...(Object.hasOwn(updates, "studentIdNumber")
            ? { studentIdNumber: updates.studentIdNumber }
            : {}),
          ...(Object.hasOwn(updates, "teacherSpecialization")
            ? { teacherSpecialization: updates.teacherSpecialization }
            : {}),
          ...(Object.hasOwn(updates, "isActive")
            ? { status: updates.isActive ? "ACTIVE" : "SUSPENDED" }
            : {}),
        });
        return db.getUserById(userId, organizationId);
      });
    if (key === "consumePasswordReset")
      return asAsync((token: string, passwordHash: string) => {
        const record = db.getActivePasswordResetTokens().find((t) => verifyOtp(token, t.tokenHash));
        if (!record) return undefined;
        const current = db.getUserById(record.userId);
        if (!current) return undefined;
        const user = db.updateUser(record.userId, undefined, {
          passwordHash,
          authVersion: (current.authVersion || 0) + 1,
        });
        db.invalidatePasswordResetTokensForUser(record.userId);
        return user;
      });
    if (key === "consumeEmailVerification")
      return asAsync((token: string) => {
        const record = db.getActiveEmailVerificationTokens().find((t) => verifyOtp(token, t.tokenHash));
        const current = record ? db.getUserById(record.userId) : undefined;
        if (!record || !current || current.email !== record.email)
          return undefined;
        const user = db.updateUser(record.userId, undefined, {
          emailVerified: true,
          // Match PostgreSQL: only the first successful ownership proof
          // revokes existing bearer tokens.
          ...(current.emailVerified ? {} : { authVersion: (current.authVersion || 0) + 1 }),
        });
        db.markEmailVerificationTokenUsed(record.id);
        return user;
      });
    if (key === "getActivePasswordResetTokens")
      return asAsync(() => db.getActivePasswordResetTokens());
    if (key === "getActiveEmailVerificationTokens")
      return asAsync(() => db.getActiveEmailVerificationTokens());
    const method = (db as unknown as Record<string, (...args: unknown[]) => unknown>)[key];
    return asAsync((...args: unknown[]) => Reflect.apply(method, db, args));
  },
});
function current(): IdentityRepository {
  return (
    scope.getStore() ||
    (process.env.NODE_ENV === "production" || getPostgresPool() ? postgres : memory)
  );
}
export function withIdentityRepository<T>(
  repository: IdentityRepository,
  work: () => T,
): T {
  return scope.run(repository, work);
}
export const identity = new Proxy(
  {} as IdentityRepository & {
    transaction<T>(
      work: (connection?: IdentityConnection) => Promise<T>,
      tenantId?: string,
      userId?: string,
    ): Promise<T>;
  },
  {
    get(_, key: string) {
      if (key === "transaction")
        return async <T>(
          work: (connection?: IdentityConnection) => Promise<T>,
          tenantId?: string,
          userId?: string,
        ) => {
          const repository = current();
          return repository instanceof PostgresIdentityRepository
            ? repository.transaction((tx, connection) => scope.run(tx, () => work(connection)), tenantId, userId)
            : work(undefined);
        };
      return (...args: any[]) => (current() as any)[key](...args);
    },
  },
);

const requireIdentityPool = () => {
  const pool = getPostgresPool();
  if (pool) return pool;

  const diagnosticCode = getPostgresInitializationDiagnostic();
  if (diagnosticCode) console.error("[Identity Database Unavailable]:", diagnosticCode);
  throw new Error("IDENTITY_DATABASE_UNAVAILABLE");
};

export const assertProductionIdentitySchema = async (): Promise<void> => {
  if (process.env.NODE_ENV !== "production") return;
  const pool = requireIdentityPool();
  const result = await pool.query(`
    SELECT
      EXISTS (SELECT 1 FROM _schema_migrations WHERE version='003_durable_identity') AS marker,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='users' AND column_name='auth_version' AND data_type='integer' AND is_nullable='NO') AS auth_version,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='password_reset_tokens' AND column_name='token_lookup_hash' AND character_maximum_length=64) AS reset_lookup,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='email_verification_tokens' AND column_name='token_lookup_hash' AND character_maximum_length=64) AS email_lookup,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='oauth_states' AND column_name='trusted_origin' AND is_nullable='NO') AS oauth_states,
      1 = (
        SELECT count(*) FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
        WHERE c.conrelid='users'::regclass AND c.contype='f' AND a.attname='organization_id'
      ) AND EXISTS (
        SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
        WHERE c.conrelid='users'::regclass AND c.contype='f' AND a.attname='organization_id'
          AND c.confrelid='organizations'::regclass AND c.confdeltype='n'
      ) AS safe_organization_fk,
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND indexname='uq_users_normalized_email' AND indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%lower(btrim((email)::text))%') AS normalized_email_index,
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND indexname='uq_users_google_identity' AND indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%USING btree (btrim((google_id)::text))%' AND indexdef LIKE '%google_id IS NOT NULL%') AS google_identity_index,
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND indexname='uq_password_reset_token_lookup' AND indexdef LIKE '%UNIQUE%') AS reset_lookup_index,
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND indexname='uq_email_verification_token_lookup' AND indexdef LIKE '%UNIQUE%') AS email_lookup_index
  `);
  const state = result.rows[0] || {};
  if (!Object.values(state).every(Boolean)) throw new Error("IDENTITY_MIGRATION_REQUIRED_OR_DRIFTED");
};
