import crypto from "node:crypto";
import { tokenLookupHash, verifyOtp } from "../security.ts";
import type { Pool, PoolClient } from "pg";
import { getPostgresPool } from "../../../src/db/postgres.ts";
import type {
  User,
  Organization,
  OrganizationMembership,
  UserRole,
  AuthProviderType,
  Invitation,
  PasswordResetToken,
  EmailVerificationToken,
  PhoneVerificationOtp,
  AcademicYear,
  Term,
  GradeLevel,
  Classroom,
  Subject,
  OAuthState,
} from "../types.ts";

export type IdentityConnection = Pick<PoolClient, "query">;
export type IdentityPool = Pick<Pool, "query" | "connect">;
const id = (prefix: string) =>
  `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const normalize = (email: string) => email.trim().toLowerCase();
const toColumn = (key: string) =>
  key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
function record<T>(row: Record<string, any> | undefined): T | undefined {
  if (!row) return undefined;
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
      value instanceof Date
        ? value.toISOString()
        : value === null
          ? undefined
          : value,
    ]),
  ) as T;
}
const userFields = [
  "id",
  "organizationId",
  "email",
  "passwordHash",
  "authVersion",
  "fullName",
  "role",
  "avatarUrl",
  "phone",
  "studentIdNumber",
  "teacherSpecialization",
  "classroomId",
  "emailVerified",
  "phoneVerified",
  "authProviders",
  "googleId",
  "timezone",
  "isActive",
  "createdAt",
  "updatedAt",
];
const orgFields = [
  "id",
  "slug",
  "name",
  "legalName",
  "countryCode",
  "timezone",
  "locale",
  "logoUrl",
  "isActive",
  "createdAt",
  "updatedAt",
];
const membershipFields = [
  "id",
  "userId",
  "organizationId",
  "role",
  "isDefault",
  "status",
  "studentProfileId",
  "classroomId",
  "studentIdNumber",
  "teacherSpecialization",
  "joinedAt",
];
const invitationFields = [
  "id",
  "organizationId",
  "email",
  "role",
  "inviteCode",
  "fullName",
  "classroomId",
  "teacherSpecialization",
  "studentIdNumber",
  "createdBy",
  "expiresAt",
  "usedAt",
  "isUsed",
  "createdAt",
];
const oauthStateFields = [
  "id",
  "flowId",
  "stateHash",
  "tenantSlug",
  "trustedOrigin",
  "expiresAt",
  "consumedAt",
  "createdAt",
];

/** Server-only identity repository. Database errors propagate; no memory fallback.
 * Pre-tenant authentication needs the existing trusted backend DB role (e.g.
 * Supabase postgres). Never expose this connection to browsers or tenant clients.
 * Tenant mutations bind app.current_tenant_id/current_user_id transaction-locally.
 */
type UserDirectoryPage = {
  classroomId?: string;
  search?: string;
  limit: number;
  offset: number;
};

const buildUserDirectoryQuery = (
  organizationId: string,
  role: UserRole | undefined,
  page: UserDirectoryPage | undefined,
) => {
  const filters = [
    { column: 'm.role', value: role },
    { column: 'm.classroom_id', value: page?.classroomId },
  ].filter(filter => filter.value !== undefined && filter.value !== '');
  const params: unknown[] = [organizationId, ...filters.map(filter => filter.value), page?.search ?? ''];
  const searchParameterIndex = params.length;
  const where = [
    "m.organization_id=$1",
    "m.status <> 'REVOKED'",
    ...filters.map((filter, index) => `${filter.column}=$${index + 2}`),
    `(POSITION($${searchParameterIndex} IN LOWER(COALESCE(u.full_name, ''))) > 0 OR POSITION($${searchParameterIndex} IN LOWER(COALESCE(u.email, ''))) > 0 OR POSITION($${searchParameterIndex} IN LOWER(COALESCE(m.student_id_number, ''))) > 0)`,
  ].join(' AND ');
  return { where, params };
};

export class PostgresIdentityRepository {
  constructor(
    private readonly poolProvider: () => IdentityPool = () => {
      const pool = getPostgresPool();
      if (!pool) throw new Error("IDENTITY_DATABASE_UNAVAILABLE");
      return pool;
    },
    private readonly connection?: IdentityConnection,
  ) {}

  private get sql(): IdentityConnection {
    return this.connection || this.poolProvider();
  }
  private async withTransactionScope<T>(
    connection: IdentityConnection,
    work: (repository: PostgresIdentityRepository, connection: IdentityConnection) => Promise<T>,
  ): Promise<T> {
    let active = true;
    const closed = () => new Error("IDENTITY_TRANSACTION_CLOSED");
    const scopedConnection: IdentityConnection = {
      query: ((...args: any[]) => {
        if (!active) {
          const error = closed();
          const callback = args.at(-1);
          if (typeof callback === "function") {
            queueMicrotask(() => callback(error));
            return;
          }
          return Promise.reject(error);
        }
        return Reflect.apply(connection.query, connection, args);
      }) as IdentityConnection["query"],
    };
    const scopedRepository = new Proxy(
      new PostgresIdentityRepository(this.poolProvider, scopedConnection),
      {
        get(target, key) {
          const value = Reflect.get(target, key);
          if (typeof value !== "function") return value;
          return (...args: any[]) => active
            ? Reflect.apply(value, target, args)
            : Promise.reject(closed());
        },
      },
    );
    try {
      return await work(scopedRepository, scopedConnection);
    } finally {
      // End access before commit/rollback and before the client can return to the pool.
      active = false;
    }
  }
  async transaction<T>(
    work: (repository: PostgresIdentityRepository, connection: IdentityConnection) => Promise<T>,
    tenantId?: string,
    userId?: string,
  ): Promise<T> {
    if (this.connection) {
      if (!tenantId && !userId) return this.withTransactionScope(this.connection, work);
      const previous = (
        await this.connection.query(
          "SELECT current_setting('app.current_tenant_id',true) AS tenant, current_setting('app.current_user_id',true) AS actor",
        )
      ).rows[0];
      await this.connection.query(
        "SELECT set_config('app.current_tenant_id',$1,true),set_config('app.current_user_id',$2,true)",
        [tenantId || previous.tenant || "", userId || previous.actor || ""],
      );
      try {
        return await this.withTransactionScope(this.connection, work);
      } finally {
        await this.connection
          .query(
            "SELECT set_config('app.current_tenant_id',$1,true),set_config('app.current_user_id',$2,true)",
            [previous.tenant || "", previous.actor || ""],
          )
          .catch(() => {});
      }
    }
    const client = await this.poolProvider().connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.current_tenant_id', $1, true), set_config('app.current_user_id', $2, true)",
        [tenantId || "", userId || ""],
      );
      const result = await this.withTransactionScope(client, work);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  private async one<T>(
    query: string,
    params: any[] = [],
  ): Promise<T | undefined> {
    return record<T>((await this.sql.query(query, params)).rows[0]);
  }
  private async many<T>(query: string, params: any[] = []): Promise<T[]> {
    return (await this.sql.query(query, params)).rows.map(
      (row) => record<T>(row)!,
    );
  }
  // Table/field names below are internal allowlists; only values come from requests.
  private async insert<T>(
    table: string,
    fields: string[],
    data: Record<string, any>,
  ): Promise<T> {
    const keys = fields.filter((key) => data[key] !== undefined);
    const values = keys.map((key) =>
      key === "authProviders" ? JSON.stringify(data[key]) : data[key],
    );
    return (await this.one<T>(
      `INSERT INTO ${table} (${keys.map(toColumn).join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
      values,
    ))!;
  }
  private async patch<T>(
    table: string,
    fields: string[],
    key: string,
    updates: Record<string, any>,
    tenantId?: string,
  ): Promise<T | undefined> {
    const keys = fields.filter(
      (field) =>
        !["id", "createdAt", "joinedAt"].includes(field) &&
        Object.hasOwn(updates, field),
    );
    if (!keys.length)
      return this.one<T>(
        `SELECT * FROM ${table} WHERE id=$1${tenantId ? " AND organization_id=$2" : ""}`,
        tenantId ? [key, tenantId] : [key],
      );
    const values = keys.map((field) =>
      field === "authProviders"
        ? JSON.stringify(updates[field])
        : (updates[field] ?? null),
    );
    values.push(key);
    if (tenantId) values.push(tenantId);
    return this.one<T>(
      `UPDATE ${table} SET ${keys.map((field, i) => `${toColumn(field)}=$${i + 1}`).join(",")} WHERE id=$${keys.length + 1}${tenantId ? ` AND organization_id=$${keys.length + 2}` : ""} RETURNING *`,
      values,
    );
  }
  async isClassroomInOrg(
    classroomId: string,
    organizationId: string,
  ): Promise<boolean> {
    return Boolean(
      await this.one(
        "SELECT id FROM classrooms WHERE id=$1 AND organization_id=$2",
        [classroomId, organizationId],
      ),
    );
  }
  private async validateClassroom(
    classroomId: string | undefined,
    organizationId: string | undefined,
  ) {
    if (
      classroomId &&
      (!organizationId ||
        !(await this.isClassroomInOrg(classroomId, organizationId)))
    )
      throw new Error("INVALID_TENANT_CLASSROOM");
  }
  async getOrganizationById(key: string) {
    return this.one<Organization>("SELECT * FROM organizations WHERE id=$1", [
      key,
    ]);
  }
  async getOrganizationBySlug(slug: string) {
    return this.one<Organization>(
      "SELECT * FROM organizations WHERE slug=$1 OR id=$1",
      [slug],
    );
  }
  async updateOrganization(key: string, updates: Partial<Organization>) {
    return this.transaction(
      (repo) =>
        repo.patch<Organization>("organizations", orgFields, key, {
          ...updates,
          updatedAt: new Date().toISOString(),
        }),
      key,
    );
  }
  async getAllOrganizations() {
    return this.many<Organization>("SELECT * FROM organizations ORDER BY id");
  }
  async createOrganization(
    data: Omit<Organization, "id" | "createdAt" | "updatedAt">,
  ) {
    return this.transaction((repo) =>
      repo.insert<Organization>("organizations", orgFields, {
        ...data,
        id: id("org"),
      }),
    );
  }
  async getUserById(key: string, organizationId?: string) {
    const user = await this.one<User>("SELECT * FROM users WHERE id=$1", [key]);
    if (!user) return undefined;
    if (!organizationId) return user;
    const membership = await this.getMembership(user.id, organizationId);
    return membership
      ? {
          ...user,
          organizationId,
          role: membership.role,
          isActive: user.isActive && membership.status === "ACTIVE",
          membershipStatus: membership.status,
          globalAccountActive: user.isActive,
          classroomId: membership.classroomId,
          studentIdNumber: membership.studentIdNumber,
          teacherSpecialization: membership.teacherSpecialization,
        }
      : undefined;
  }
  async findUserByEmail(email: string, organizationId?: string) {
    const user = await this.one<User>(
      "SELECT * FROM users WHERE lower(btrim(email))=$1",
      [normalize(email)],
    );
    if (!user) return undefined;
    if (!organizationId) return user;
    const membership = await this.getMembership(user.id, organizationId);
    return membership
      ? {
          ...user,
          organizationId,
          role: membership.role,
          isActive: user.isActive && membership.status === "ACTIVE",
          membershipStatus: membership.status,
          globalAccountActive: user.isActive,
          classroomId: membership.classroomId,
          studentIdNumber: membership.studentIdNumber,
          teacherSpecialization: membership.teacherSpecialization,
        }
      : undefined;
  }
  async findUserByPhone(phone: string, organizationId?: string) {
    const users = await this.many<User>("SELECT * FROM users WHERE phone=$1", [
      phone.trim(),
    ]);
    // Ambiguous phone identities must not choose a random account.
    if (users.length !== 1) return undefined;
    const user = users[0];
    return organizationId ? this.getUserById(user.id, organizationId) : user;
  }
  async findUserByGoogleId(googleId: string) {
    return this.one<User>("SELECT * FROM users WHERE google_id=$1", [
      googleId.trim(),
    ]);
  }
  getUsersByOrg(organizationId: string, role?: UserRole): Promise<User[]>;
  getUsersByOrg(
    organizationId: string,
    role: UserRole | undefined,
    page: UserDirectoryPage,
  ): Promise<{ users: User[]; total: number }>;
  getUsersByOrg(
    organizationId: string,
    role?: UserRole,
    page?: UserDirectoryPage,
  ): Promise<User[] | { users: User[]; total: number }> {
    const { where, params } = buildUserDirectoryQuery(organizationId, role, page);
    const projection = "u.*, u.is_active AS global_account_active, m.status AS membership_status, m.role, m.organization_id, m.classroom_id, m.student_id_number, m.teacher_specialization, (u.is_active AND m.status='ACTIVE') AS is_active";
    if (!page) {
      return this.many<User>(
        `SELECT ${projection} FROM users u JOIN organization_memberships m ON m.user_id=u.id WHERE ${where}`,
        params,
      );
    }
    return this.getPagedUsersByOrg(where, params, projection, page);
  }
  private async getPagedUsersByOrg(
    where: string,
    params: unknown[],
    projection: string,
    page: UserDirectoryPage,
  ): Promise<{ users: User[]; total: number }> {
    const count = await this.one<{ total: string | number }>(
      `SELECT COUNT(*) AS total FROM users u JOIN organization_memberships m ON m.user_id=u.id WHERE ${where}`,
      params,
    );
    const total = Number(count?.total ?? 0);
    const lastPageOffset = Math.floor(Math.max(0, total - 1) / page.limit) * page.limit;
    const safeOffset = Math.min(page.offset, lastPageOffset);
    const pageParams = [...params, page.limit, safeOffset];
    const users = await this.many<User>(
      `SELECT ${projection} FROM users u JOIN organization_memberships m ON m.user_id=u.id WHERE ${where} ORDER BY LOWER(u.full_name), u.id LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
      pageParams,
    );
    return { users, total };
  }
  async createUser(
    data: Omit<User, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ) {
    return this.transaction(async (repo) => {
      await repo.validateClassroom(data.classroomId, data.organizationId);
      const user = await repo.insert<User>("users", userFields, {
        ...data,
        id: data.id || id("usr"),
        email: normalize(data.email),
        emailVerified: data.emailVerified ?? false,
        phoneVerified: data.phoneVerified ?? false,
        authProviders: data.authProviders || ["email"],
      });
      if (user.organizationId)
        await repo.addMembership({
          userId: user.id,
          organizationId: user.organizationId,
          role: user.role,
          isDefault: true,
          status: "ACTIVE",
          classroomId: user.classroomId,
          studentIdNumber: user.studentIdNumber,
          teacherSpecialization: user.teacherSpecialization,
        });
      return user;
    }, data.organizationId);
  }
  async updateUser(
    key: string,
    organizationId: string | undefined,
    updates: Partial<User> = {},
  ) {
    if (organizationId) {
      const tenantFields = new Set([
        "role",
        "classroomId",
        "studentIdNumber",
        "teacherSpecialization",
        "isActive",
      ]);
      const identityFields = Object.keys(updates).filter(
        (field) => !tenantFields.has(field),
      );
      if (identityFields.length)
        throw new Error("IDENTITY_FIELD_REQUIRES_OWNER_VERIFICATION");
    }
    return this.transaction(
      async (repo) => {
        const user = await repo.getUserById(key, organizationId);
        if (!user) return undefined;
        await repo.sql.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
          key,
        ]);
        if (updates.classroomId)
          await repo.validateClassroom(
            updates.classroomId,
            organizationId || updates.organizationId || user.organizationId,
          );
        const current = await repo.getUserById(key);
        const changed = { ...updates, updatedAt: new Date().toISOString() };
        delete changed.authVersion;
        if (
          Object.hasOwn(updates, "passwordHash") ||
          (updates.email && normalize(updates.email) !== current!.email) ||
          (updates.emailVerified === true && !current!.emailVerified)
        ) {
          changed.authVersion = (current!.authVersion || 0) + 1;
        }
        if (changed.email) changed.email = normalize(changed.email);
        // Tenant roles live on memberships; global SUPER_ADMIN is never assigned by a tenant mutation.
        if (organizationId) {
          if (updates.role === "SUPER_ADMIN")
            throw new Error("INVALID_TENANT_ROLE");
          const member = await repo.getMembership(key, organizationId);
          if (member)
            await repo.updateMembership(
              member.id,
              Object.fromEntries(
                [
                  "role",
                  "classroomId",
                  "studentIdNumber",
                  "teacherSpecialization",
                ]
                  .filter((k) => Object.hasOwn(updates, k))
                  .map((k) => [k, updates[k as keyof User]]),
              ),
              organizationId,
            );
          delete changed.classroomId;
          delete changed.studentIdNumber;
          delete changed.teacherSpecialization;
          delete changed.role;
          delete changed.organizationId;
          if (updates.isActive !== undefined) {
            if (member)
              await repo.updateMembership(
                member.id,
                { status: updates.isActive ? "ACTIVE" : "SUSPENDED" },
                organizationId,
              );
            delete changed.isActive;
          }
          return repo.getUserById(key, organizationId);
        }
        await repo.patch<User>("users", userFields, key, changed);
        return repo.getUserById(key, organizationId);
      },
      organizationId,
      key,
    );
  }
  async deleteUser(key: string, organizationId: string) {
    // A tenant can remove its membership, never delete a universal identity used elsewhere.
    return this.transaction(
      async (repo) => {
        const member = await repo.getMembership(key, organizationId);
        return member ? repo.removeMembership(member.id, organizationId) : false;
      },
      organizationId,
      key,
    );
  }
  async linkAccountProvider(
    userId: string,
    provider: AuthProviderType,
    details?: { googleId?: string; phone?: string; email?: string },
  ) {
    return this.transaction(
      async (repo) => {
        const user = await repo.one<User>(
          "SELECT * FROM users WHERE id=$1 FOR UPDATE",
          [userId],
        );
        if (!user) return undefined;
        if (
          details?.googleId &&
          user.googleId &&
          user.googleId !== details.googleId
        )
          throw new Error("GOOGLE_IDENTITY_CONFLICT");
        return repo.updateUser(userId, undefined, {
          authProviders: [
            ...new Set([...(user.authProviders || []), provider]),
          ],
          ...(provider === "google" && details?.googleId
            ? { googleId: details.googleId }
            : {}),
          ...(provider === "phone" && details?.phone
            ? { phone: details.phone, phoneVerified: true }
            : {}),
          ...(provider === "email" && details?.email
            ? { email: normalize(details.email), emailVerified: true }
            : {}),
        });
      },
      undefined,
      userId,
    );
  }
  async unlinkAccountProvider(userId: string, provider: AuthProviderType) {
    return this.transaction(async (repo) => {
      const user = await repo.one<User>(
        "SELECT * FROM users WHERE id=$1 FOR UPDATE",
        [userId],
      );
      if (!user) return { success: false, error: "USER_NOT_FOUND" };
      if ((user.authProviders || ["email"]).length <= 1)
        return { success: false, error: "CANNOT_UNLINK_LAST_PROVIDER", user };
      return {
        success: true,
        user: await repo.updateUser(userId, undefined, {
          authProviders: user.authProviders!.filter((p) => p !== provider),
          ...(provider === "google" ? { googleId: undefined } : {}),
          ...(provider === "phone"
            ? { phone: undefined, phoneVerified: false }
            : {}),
          ...(provider === "email"
            ? { passwordHash: undefined }
            : {}),
        }),
      };
    });
  }
  async getMembershipsByUserId(userId: string) {
    return this.many<OrganizationMembership>(
      "SELECT m.*, o.name AS organization_name, o.slug AS organization_slug FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=$1 AND m.status <> 'REVOKED' ORDER BY m.joined_at,m.id",
      [userId],
    );
  }
  async getMembershipById(key: string) {
    return this.one<OrganizationMembership>(
      "SELECT * FROM organization_memberships WHERE id=$1 AND status <> 'REVOKED'",
      [key],
    );
  }
  async getMembership(userId: string, organizationId: string) {
    return this.one<OrganizationMembership>(
      "SELECT * FROM organization_memberships WHERE user_id=$1 AND organization_id=$2 AND status <> 'REVOKED'",
      [userId, organizationId],
    );
  }
  async addMembership(data: Omit<OrganizationMembership, "id" | "joinedAt">) {
    if (data.role === "SUPER_ADMIN") throw new Error("INVALID_TENANT_ROLE");
    return this.transaction(
      async (repo) => {
        await repo.validateClassroom(data.classroomId, data.organizationId);
        await repo.sql.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
          data.userId,
        ]);
        if (data.isDefault)
          await repo.sql.query(
            "UPDATE organization_memberships SET is_default=false WHERE user_id=$1",
            [data.userId],
          );
        const existing = await repo.one<OrganizationMembership>(
          "SELECT * FROM organization_memberships WHERE user_id=$1 AND organization_id=$2 FOR UPDATE",
          [data.userId, data.organizationId],
        );
        return existing
          ? (await repo.patch<OrganizationMembership>(
              "organization_memberships",
              membershipFields,
              existing.id,
              {
                // A new grant must not inherit the revoked membership's old context.
                ...(existing.status === "REVOKED" ? {
                  classroomId: undefined,
                  studentProfileId: undefined,
                  studentIdNumber: undefined,
                  teacherSpecialization: undefined,
                } : {}),
                ...data,
              },
              data.organizationId,
            ))!
          : repo.insert<OrganizationMembership>(
              "organization_memberships",
              membershipFields,
              { ...data, id: id("mem") },
            );
      },
      data.organizationId,
      data.userId,
    );
  }
  async createMembership(
    data: Omit<OrganizationMembership, "id" | "joinedAt">,
  ) {
    return this.addMembership(data);
  }
  async updateMembership(
    key: string,
    updates: Partial<OrganizationMembership>,
    organizationId?: string,
  ) {
    if (updates.role === "SUPER_ADMIN") throw new Error("INVALID_TENANT_ROLE");
    return this.transaction(async (repo) => {
      const member = await repo.one<OrganizationMembership>(
        `SELECT * FROM organization_memberships WHERE id=$1${organizationId ? " AND organization_id=$2" : ""} FOR UPDATE`,
        organizationId ? [key, organizationId] : [key],
      );
      if (!member) return undefined;
      if (updates.isDefault)
        await repo.sql.query(
          "UPDATE organization_memberships SET is_default=false WHERE user_id=$1",
          [member.userId],
        );
      await repo.validateClassroom(updates.classroomId, member.organizationId);
      const safe = { ...updates };
      delete safe.userId;
      delete safe.organizationId;
      return repo.patch<OrganizationMembership>(
        "organization_memberships",
        membershipFields,
        key,
        safe,
        member.organizationId,
      );
    }, organizationId);
  }
  async removeMembership(key: string, organizationId: string) {
    return (
      ((
        await this.sql.query(
          "UPDATE organization_memberships SET status='REVOKED', is_default=false WHERE id=$1 AND organization_id=$2 AND status <> 'REVOKED'",
          [key, organizationId],
        )
      ).rowCount || 0) > 0
    );
  }

  async createPasswordResetToken(
    userId: string,
    email: string,
    tokenHash: string,
    minutes = 60,
    lookupHash?: string,
  ) {
    return this.transaction(async (repo) => {
      await repo.sql.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
        userId,
      ]);
      await repo.sql.query(
        "UPDATE password_reset_tokens SET is_used=true WHERE user_id=$1",
        [userId],
      );
      return repo.insert<PasswordResetToken>(
        "password_reset_tokens",
        ["id", "userId", "email", "tokenHash", "tokenLookupHash", "expiresAt", "isUsed"],
        {
          id: id("prt"),
          userId,
          email: normalize(email),
          tokenHash,
          tokenLookupHash: lookupHash,
          expiresAt: new Date(Date.now() + minutes * 60000).toISOString(),
          isUsed: false,
        },
      );
    });
  }
  async createEmailVerificationToken(
    userId: string,
    email: string,
    tokenHash: string,
    minutes = 1440,
    lookupHash?: string,
  ) {
    return this.insert<EmailVerificationToken>(
      "email_verification_tokens",
      ["id", "userId", "email", "tokenHash", "tokenLookupHash", "expiresAt", "isUsed"],
      {
        id: id("evt"),
        userId,
        email: normalize(email),
        tokenHash,
        tokenLookupHash: lookupHash,
        expiresAt: new Date(Date.now() + minutes * 60000).toISOString(),
        isUsed: false,
      },
    );
  }
  async consumePasswordReset(rawToken: string, passwordHash: string) {
    return this.transaction(async (repo) => {
      const lookupHash = tokenLookupHash(rawToken);
      let token = await repo.one<PasswordResetToken>(
        "SELECT * FROM password_reset_tokens WHERE token_lookup_hash=$1 AND NOT is_used AND expires_at > now()",
        [lookupHash],
      );
      // Transitional compatibility for links issued before migration 003. New
      // records always use the indexed lookup hash and never scan this set.
      if (!token) {
        const legacy = await repo.many<PasswordResetToken>(
          "SELECT * FROM password_reset_tokens WHERE token_lookup_hash IS NULL AND NOT is_used AND expires_at > now()",
        );
        token = legacy.find((candidate) => verifyOtp(rawToken, candidate.tokenHash));
      }
      if (!token) return undefined;
      await repo.sql.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
        token.userId,
      ]);
      token = await repo.one<PasswordResetToken>(
        "SELECT * FROM password_reset_tokens WHERE id=$1 AND NOT is_used AND expires_at > now() FOR UPDATE",
        [token.id],
      );
      if (!token || !verifyOtp(rawToken, token.tokenHash)) return undefined;
      const claimed = await repo.sql.query(
        "UPDATE password_reset_tokens SET is_used=true,used_at=now() WHERE id=$1 AND NOT is_used RETURNING id",
        [token.id],
      );
      if (!claimed.rowCount) return undefined;
      const user = await repo.updateUser(token.userId, undefined, {
        passwordHash,
      });
      if (!user) return undefined;
      await repo.sql.query(
        "UPDATE password_reset_tokens SET is_used=true,used_at=now() WHERE user_id=$1",
        [user.id],
      );
      return user;
    });
  }
  async consumeEmailVerification(rawToken: string) {
    return this.transaction(async (repo) => {
      const lookupHash = tokenLookupHash(rawToken);
      let token = await repo.one<EmailVerificationToken>(
        "SELECT * FROM email_verification_tokens WHERE token_lookup_hash=$1 AND NOT is_used AND expires_at > now()",
        [lookupHash],
      );
      if (!token) {
        const legacy = await repo.many<EmailVerificationToken>(
          "SELECT * FROM email_verification_tokens WHERE token_lookup_hash IS NULL AND NOT is_used AND expires_at > now()",
        );
        token = legacy.find((candidate) => verifyOtp(rawToken, candidate.tokenHash));
      }
      if (!token) return undefined;
      await repo.sql.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
        token.userId,
      ]);
      token = await repo.one<EmailVerificationToken>(
        "SELECT * FROM email_verification_tokens WHERE id=$1 AND NOT is_used AND expires_at > now() FOR UPDATE",
        [token.id],
      );
      if (!token || !verifyOtp(rawToken, token.tokenHash)) return undefined;
      const user = await repo.one<User>(
        "SELECT * FROM users WHERE id=$1 AND lower(btrim(email))=$2",
        [token.userId, token.email],
      );
      if (!user) return undefined;
      const claimed = await repo.sql.query(
        "UPDATE email_verification_tokens SET is_used=true,used_at=now() WHERE id=$1 AND NOT is_used RETURNING id",
        [token.id],
      );
      if (!claimed.rowCount) return undefined;
      const updated = await repo.updateUser(user.id, undefined, {
        emailVerified: true,
      });
      return updated;
    });
  }
  async getActivePasswordResetTokens() {
    return this.many<PasswordResetToken>(
      "SELECT * FROM password_reset_tokens WHERE NOT is_used AND expires_at > now()",
    );
  }
  async getActiveEmailVerificationTokens() {
    return this.many<EmailVerificationToken>(
      "SELECT * FROM email_verification_tokens WHERE NOT is_used AND expires_at > now()",
    );
  }
  async markPasswordResetTokenUsed(key: string) {
    await this.sql.query(
      "UPDATE password_reset_tokens SET is_used=true,used_at=now() WHERE id=$1",
      [key],
    );
  }
  async markEmailVerificationTokenUsed(key: string) {
    await this.sql.query(
      "UPDATE email_verification_tokens SET is_used=true,used_at=now() WHERE id=$1",
      [key],
    );
  }
  async createPhoneOtp(
    phone: string,
    otpHash: string,
    userId?: string,
    minutes = 10,
  ) {
    return this.insert<PhoneVerificationOtp>(
      "phone_verification_otps",
      ["id", "userId", "phone", "otpHash", "expiresAt"],
      {
        id: id("otp"),
        userId,
        phone: phone.trim(),
        otpHash,
        expiresAt: new Date(Date.now() + minutes * 60000).toISOString(),
      },
    );
  }
  async getLatestActivePhoneOtp(phone: string) {
    return this.one<PhoneVerificationOtp>(
      "SELECT * FROM phone_verification_otps WHERE phone=$1 AND NOT is_used AND expires_at > now() ORDER BY created_at DESC LIMIT 1",
      [phone.trim()],
    );
  }
  async incrementPhoneOtpAttempts(key: string) {
    return (
      (
        await this.one<PhoneVerificationOtp>(
          "UPDATE phone_verification_otps SET attempts_count=attempts_count+1,is_used=(attempts_count+1 >= max_attempts) WHERE id=$1 RETURNING *",
          [key],
        )
      )?.attemptsCount || 0
    );
  }
  async markPhoneOtpUsed(key: string) {
    await this.sql.query(
      "UPDATE phone_verification_otps SET is_used=true,used_at=now() WHERE id=$1",
      [key],
    );
  }
  async createInvitation(
    data: Omit<Invitation, "id" | "createdAt" | "isUsed">,
  ) {
    return this.insert<Invitation>("invitations", invitationFields, {
      ...data,
      email: normalize(data.email),
      id: id("inv"),
      isUsed: false,
    });
  }
  async getInvitationByCode(code: string) {
    return this.one<Invitation>(
      "SELECT * FROM invitations WHERE upper(invite_code)=$1",
      [code.trim().toUpperCase()],
    );
  }
  async getInvitationByCodeForUpdate(code: string) {
    return this.one<Invitation>(
      "SELECT * FROM invitations WHERE upper(invite_code)=$1 FOR UPDATE",
      [code.trim().toUpperCase()],
    );
  }
  async getPendingInvitationsByEmail(email: string) {
    return this.many<Invitation>(
      "SELECT * FROM invitations WHERE lower(btrim(email))=$1 AND NOT is_used AND expires_at > now() ORDER BY created_at DESC",
      [normalize(email)],
    );
  }
  async getPendingInvitationByEmailForUpdate(email: string) {
    return this.one<Invitation>(
      "SELECT * FROM invitations WHERE lower(btrim(email))=$1 AND NOT is_used AND expires_at > now() ORDER BY created_at,id LIMIT 1 FOR UPDATE",
      [normalize(email)],
    );
  }
  async getInvitationsByOrg(organizationId: string) {
    return this.many<Invitation>(
      "SELECT * FROM invitations WHERE organization_id=$1 ORDER BY created_at DESC",
      [organizationId],
    );
  }
  async revokeInvitation(key: string, organizationId: string) {
    return (
      ((
        await this.sql.query(
          "DELETE FROM invitations WHERE id=$1 AND organization_id=$2",
          [key, organizationId],
        )
      ).rowCount || 0) > 0
    );
  }
  async markInvitationUsed(key: string, organizationId: string) {
    return (
      ((
        await this.sql.query(
          "UPDATE invitations SET is_used=true,used_at=now() WHERE id=$1 AND organization_id=$2 AND NOT is_used AND expires_at > now() RETURNING id",
          [key, organizationId],
        )
      ).rowCount || 0) > 0
    );
  }
  async createOAuthState(
    data: Omit<OAuthState, "id" | "createdAt" | "consumedAt">,
  ) {
    await this.sql.query(
      "DELETE FROM oauth_states WHERE id IN (SELECT id FROM oauth_states WHERE expires_at < now()-interval '1 day' ORDER BY expires_at LIMIT 100)",
    );
    return this.insert<OAuthState>("oauth_states", oauthStateFields, {
      ...data,
      id: id("oas"),
    });
  }
  async consumeOAuthState(stateHash: string) {
    return this.one<OAuthState>(
      "UPDATE oauth_states SET consumed_at=now() WHERE state_hash=$1 AND consumed_at IS NULL AND expires_at > now() RETURNING *",
      [stateHash],
    );
  }
  async createAcademicYear(data: Omit<AcademicYear, "id">) {
    return this.insert<AcademicYear>(
      "academic_years",
      ["id", "organizationId", "name", "startDate", "endDate", "isCurrent"],
      { ...data, id: id("year") },
    );
  }
  async createTerm(data: Omit<Term, "id">) {
    return this.insert<Term>(
      "terms",
      [
        "id",
        "organizationId",
        "academicYearId",
        "name",
        "startDate",
        "endDate",
        "isCurrent",
      ],
      { ...data, id: id("term") },
    );
  }
  async createGradeLevel(data: Omit<GradeLevel, "id">) {
    return this.insert<GradeLevel>(
      "grade_levels",
      ["id", "organizationId", "name", "sequenceOrder"],
      { ...data, id: id("grade") },
    );
  }
  async createClassroom(data: Omit<Classroom, "id">) {
    return this.insert<Classroom>(
      "classrooms",
      ["id", "organizationId", "gradeLevelId", "name", "capacity"],
      { ...data, id: id("cls") },
    );
  }
  async createSubject(data: Omit<Subject, "id">) {
    return this.insert<Subject>(
      "subjects",
      ["id", "organizationId", "name", "code", "color", "description"],
      { ...data, id: id("subj") },
    );
  }
}
