import type { ClientBase } from 'pg';

export interface IdentityPreflightCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface IdentityPreflightReport {
  ok: boolean;
  checks: IdentityPreflightCheck[];
}

const targetRoles = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'GUEST', 'PENDING'];
const targetStatuses = ['ACTIVE', 'PENDING', 'PENDING_APPROVAL', 'INVITED', 'SUSPENDED', 'REVOKED'];

/** Read-only compatibility gate for the exact migration-002 -> migration-003 path. */
export async function runIdentityMigrationPreflight(
  client: Pick<ClientBase, 'query'>,
  options: { manageTransaction?: boolean } = {},
): Promise<IdentityPreflightReport> {
  const checks: IdentityPreflightCheck[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  const manageTransaction = options.manageTransaction !== false;
  if (manageTransaction) await client.query('BEGIN READ ONLY');
  try {
    const duplicates = await client.query(`
      SELECT lower(btrim(email)) AS value, count(*)::int AS count
      FROM users GROUP BY lower(btrim(email)) HAVING count(*) > 1 ORDER BY value LIMIT 20
    `);
    add('duplicate_normalized_emails', duplicates.rowCount === 0,
      duplicates.rowCount ? `${duplicates.rowCount} duplicate normalized-email group(s); values redacted` : 'none');

    const googleDuplicates = await client.query(`
      SELECT btrim(google_id) AS value, count(*)::int AS count
      FROM users WHERE google_id IS NOT NULL AND btrim(google_id) <> ''
      GROUP BY btrim(google_id) HAVING count(*) > 1 ORDER BY btrim(google_id) LIMIT 20
    `);
    add('duplicate_google_ids', googleDuplicates.rowCount === 0,
      googleDuplicates.rowCount ? `${googleDuplicates.rowCount} duplicate non-empty Google subject group(s)` : 'none');

    const emptyGoogle = await client.query(`SELECT count(*)::int AS count FROM users WHERE google_id IS NOT NULL AND btrim(google_id) = ''`);
    add('empty_google_ids', emptyGoogle.rows[0].count === 0,
      emptyGoogle.rows[0].count ? `${emptyGoogle.rows[0].count} row(s) must be reconciled` : 'none');

    const noncanonicalGoogle = await client.query(`SELECT count(*)::int AS count FROM users WHERE google_id IS NOT NULL AND google_id <> btrim(google_id)`);
    add('noncanonical_google_ids', noncanonicalGoogle.rows[0].count === 0,
      noncanonicalGoogle.rows[0].count ? `${noncanonicalGoogle.rows[0].count} row(s) contain surrounding whitespace` : 'none');

    const migrationHistory = await client.query(`
      SELECT version FROM _schema_migrations
      WHERE version IN ('001_initial_schema','002_universal_identity_and_sis','003_durable_identity')
    `);
    const appliedVersions = new Set(migrationHistory.rows.map((row) => row.version));
    const migrationHistoryOk = appliedVersions.has('001_initial_schema')
      && appliedVersions.has('002_universal_identity_and_sis')
      && !appliedVersions.has('003_durable_identity');
    add('expected_migration_history', migrationHistoryOk,
      migrationHistoryOk
        ? '001 and 002 recorded; 003 not recorded'
        : 'expected recorded 001/002 and absent 003 marker');

    const invalidRoles = await client.query(`SELECT role, count(*)::int AS count FROM users WHERE NOT (role = ANY($1::text[])) GROUP BY role`, [targetRoles]);
    add('valid_user_roles', invalidRoles.rowCount === 0,
      invalidRoles.rowCount ? `invalid values: ${invalidRoles.rows.map((row) => `${row.role} (${row.count})`).join(', ')}` : 'all roles supported');

    const invalidStatuses = await client.query(`SELECT status, count(*)::int AS count FROM organization_memberships WHERE NOT (status = ANY($1::text[])) GROUP BY status`, [targetStatuses]);
    add('valid_membership_statuses', invalidStatuses.rowCount === 0,
      invalidStatuses.rowCount ? `invalid values: ${invalidStatuses.rows.map((row) => `${row.status} (${row.count})`).join(', ')}` : 'all statuses supported');

    const columns = await client.query(`
      SELECT table_name,column_name,data_type,character_maximum_length,is_nullable,column_default
      FROM information_schema.columns
      WHERE table_schema=current_schema() AND (table_name,column_name) IN (
        ('users','organization_id'),('users','email'),('users','password_hash'),('users','full_name'),
        ('users','role'),('users','google_id'),('users','auth_providers'),('users','email_verified'),('users','is_active'),
        ('organization_memberships','user_id'),('organization_memberships','organization_id'),
        ('organization_memberships','role'),('organization_memberships','status'),('organization_memberships','is_default'),
        ('organization_memberships','classroom_id'),('password_reset_tokens','token_hash'),
        ('email_verification_tokens','token_hash'))
    `);
    const byName = new Map(columns.rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
    const expected = [
      ['users.organization_id', 'character varying', 64, 'NO'],
      ['users.email', 'character varying', 255, 'NO'],
      ['users.password_hash', 'character varying', 255, 'YES'],
      ['users.full_name', 'character varying', 255, 'NO'],
      ['users.role', 'character varying', 32, 'NO'],
      ['users.google_id', 'character varying', 128, 'YES'],
      ['users.auth_providers', 'jsonb', null, 'NO'],
      ['users.email_verified', 'boolean', null, 'NO'],
      ['users.is_active', 'boolean', null, 'NO'],
      ['organization_memberships.user_id', 'character varying', 64, 'NO'],
      ['organization_memberships.organization_id', 'character varying', 64, 'NO'],
      ['organization_memberships.role', 'character varying', 32, 'NO'],
      ['organization_memberships.status', 'character varying', 32, 'NO'],
      ['organization_memberships.is_default', 'boolean', null, 'NO'],
      ['organization_memberships.classroom_id', 'character varying', 64, 'YES'],
      ['password_reset_tokens.token_hash', 'character varying', 255, 'NO'],
      ['email_verification_tokens.token_hash', 'character varying', 255, 'NO'],
    ] as const;
    const columnProblems = expected.flatMap(([name, type, length, nullable]) => {
      const row = byName.get(name);
      return !row || row.data_type !== type || row.character_maximum_length !== length || row.is_nullable !== nullable
        ? [`${name} expected ${type}(${length}) nullable=${nullable}`]
        : [];
    });
    const statusDefault = byName.get('organization_memberships.status')?.column_default || '';
    if (!statusDefault.includes('ACTIVE')) columnProblems.push('organization_memberships.status default must be ACTIVE');
    if (!(byName.get('users.auth_providers')?.column_default || '').includes('["email"]')) columnProblems.push('users.auth_providers default must contain email');
    if (!(byName.get('users.email_verified')?.column_default || '').includes('false')) columnProblems.push('users.email_verified default must be false');
    if (!(byName.get('users.is_active')?.column_default || '').includes('true')) columnProblems.push('users.is_active default must be true');
    if (!(byName.get('organization_memberships.is_default')?.column_default || '').includes('false')) columnProblems.push('organization_memberships.is_default default must be false');
    add('expected_column_definitions', columnProblems.length === 0,
      columnProblems.length ? columnProblems.join('; ') : 'migration-002 column definitions match');

    const fk = await client.query(`
      SELECT constraint_row.conname,constraint_row.confdeltype,
             constraint_row.confrelid='organizations'::regclass AS targets_organizations
      FROM pg_constraint constraint_row
      JOIN pg_attribute attribute_row ON attribute_row.attrelid=constraint_row.conrelid AND attribute_row.attnum=ANY(constraint_row.conkey)
      WHERE constraint_row.conrelid='users'::regclass AND constraint_row.contype='f' AND attribute_row.attname='organization_id'
    `);
    add('users_organization_fk', fk.rowCount === 1 && fk.rows[0].targets_organizations && fk.rows[0].confdeltype === 'c',
      fk.rowCount === 1 ? `${fk.rows[0].conname} delete_action=${fk.rows[0].confdeltype}` : `expected exactly one FK, found ${fk.rowCount}`);

    const constraints = await client.query(`
      SELECT conname,contype,convalidated,pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE conrelid IN ('users'::regclass,'organization_memberships'::regclass)
        AND conname IN ('users_role_check','organization_memberships_status_check','uq_users_org_email','uq_memberships_user_org')
    `);
    const constraintMap = new Map(constraints.rows.map((row) => [row.conname, row]));
    const roleDefinition = constraintMap.get('users_role_check')?.definition || '';
    const statusDefinition = constraintMap.get('organization_memberships_status_check')?.definition || '';
    const quotedValues = (definition: string) => [...definition.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
    const sameValues = (actual: string[], expectedValues: string[]) => actual.length === expectedValues.length
      && actual.every((value, index) => value === [...expectedValues].sort()[index]);
    const normalizedConstraint = (definition: string) => definition.replace(/\s+/g, '').toLowerCase();
    const constraintsOk = sameValues(quotedValues(roleDefinition), ['SUPER_ADMIN','ORG_ADMIN','TEACHER','STUDENT','PARENT'])
      && sameValues(quotedValues(statusDefinition), ['ACTIVE','PENDING','REVOKED'])
      && constraintMap.get('uq_users_org_email')?.contype === 'u'
      && normalizedConstraint(constraintMap.get('uq_users_org_email')?.definition || '').includes('unique(organization_id,email)')
      && constraintMap.get('uq_memberships_user_org')?.contype === 'u'
      && normalizedConstraint(constraintMap.get('uq_memberships_user_org')?.definition || '').includes('unique(user_id,organization_id)')
      && [...constraintMap.values()].every((row) => row.convalidated);
    add('expected_constraint_definitions', constraintsOk,
      constraintsOk ? 'role/status/unique constraints match migration-002 contract' : 'one or more baseline constraints are missing, unvalidated, or incompatible');

    const baselineObjects = await client.query(`
      SELECT c.relname,pg_get_indexdef(c.oid) AS definition
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=current_schema() AND c.relname IN ('uq_users_org_email','idx_users_google_id')
    `);
    const baselineNames = new Set(baselineObjects.rows.map((row) => row.relname));
    const orgEmailDefinition = baselineObjects.rows.find((row) => row.relname === 'uq_users_org_email')?.definition || '';
    const googleDefinition = baselineObjects.rows.find((row) => row.relname === 'idx_users_google_id')?.definition || '';
    const baselineIndexesOk = baselineNames.has('uq_users_org_email') && baselineNames.has('idx_users_google_id')
      && orgEmailDefinition.includes('UNIQUE') && orgEmailDefinition.includes('(organization_id, email)')
      && !googleDefinition.includes('UNIQUE') && googleDefinition.includes('(google_id)');
    add('expected_baseline_indexes', baselineIndexesOk,
      `found: ${[...baselineNames].sort().join(', ') || 'none'}`);

    const targetDrift = await client.query(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=current_schema() AND c.relname IN (
        'uq_users_normalized_email','uq_users_google_identity',
        'uq_password_reset_token_lookup','uq_email_verification_token_lookup','oauth_states')
    `);
    const targetColumns = await client.query(`
      SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema=current_schema() AND ((table_name='users' AND column_name IN ('timezone','auth_version'))
        OR (table_name IN ('password_reset_tokens','email_verification_tokens') AND column_name='token_lookup_hash'))
    `);
    add('no_preexisting_003_object_drift', targetDrift.rowCount === 0 && targetColumns.rowCount === 0,
      targetDrift.rowCount || targetColumns.rowCount
        ? `unexpected migration-003 objects: ${[...targetDrift.rows.map((row) => row.relname), ...targetColumns.rows.map((row) => `${row.table_name}.${row.column_name}`)].join(', ')}`
        : 'none');
  } catch (error) {
    add('preflight_execution', false, error instanceof Error ? error.message : String(error));
  } finally {
    if (manageTransaction) await client.query('ROLLBACK');
  }
  return { ok: checks.every((check) => check.ok), checks };
}
