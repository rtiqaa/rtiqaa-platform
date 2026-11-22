import type { ClientBase } from 'pg';

export interface IdentityVerificationCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface IdentityVerificationReport {
  ok: boolean;
  checks: IdentityVerificationCheck[];
}

const targetRoles = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'GUEST', 'PENDING'];
const targetStatuses = ['ACTIVE', 'PENDING', 'PENDING_APPROVAL', 'INVITED', 'SUSPENDED', 'REVOKED'];

/** Read-only assertion that migration 003 and its marker are complete and consistent. */
export async function runIdentityMigrationVerification(
  client: Pick<ClientBase, 'query'>,
  options: { manageTransaction?: boolean } = {},
): Promise<IdentityVerificationReport> {
  const checks: IdentityVerificationCheck[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  const manageTransaction = options.manageTransaction !== false;
  if (manageTransaction) await client.query('BEGIN READ ONLY');
  try {
    const marker = await client.query(`
      SELECT count(*)::int AS count FROM _schema_migrations
      WHERE version='003_durable_identity'
    `);
    add('migration_003_marker', marker.rows[0].count === 1,
      marker.rows[0].count === 1 ? 'recorded exactly once' : 'missing or duplicated');

    const columns = await client.query(`
      SELECT table_name,column_name,data_type,character_maximum_length,is_nullable,column_default
      FROM information_schema.columns
      WHERE table_schema=current_schema() AND (
        (table_name='users' AND column_name IN ('organization_id','timezone','auth_version'))
        OR (table_name IN ('password_reset_tokens','email_verification_tokens') AND column_name='token_lookup_hash')
        OR (table_name='oauth_states' AND column_name IN
          ('id','flow_id','state_hash','tenant_slug','trusted_origin','expires_at','consumed_at','created_at'))
      )
    `);
    const byName = new Map(columns.rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
    const expected = [
      ['users.organization_id', 'character varying', 64, 'YES'],
      ['users.timezone', 'character varying', 64, 'YES'],
      ['users.auth_version', 'integer', null, 'NO'],
      ['password_reset_tokens.token_lookup_hash', 'character varying', 64, 'YES'],
      ['email_verification_tokens.token_lookup_hash', 'character varying', 64, 'YES'],
      ['oauth_states.id', 'character varying', 64, 'NO'],
      ['oauth_states.flow_id', 'character varying', 64, 'NO'],
      ['oauth_states.state_hash', 'character varying', 64, 'NO'],
      ['oauth_states.tenant_slug', 'character varying', 128, 'YES'],
      ['oauth_states.trusted_origin', 'text', null, 'NO'],
      ['oauth_states.expires_at', 'timestamp with time zone', null, 'NO'],
      ['oauth_states.consumed_at', 'timestamp with time zone', null, 'YES'],
      ['oauth_states.created_at', 'timestamp with time zone', null, 'NO'],
    ] as const;
    const columnProblems: string[] = expected.flatMap(([name, type, length, nullable]) => {
      const row = byName.get(name);
      return !row || row.data_type !== type || row.character_maximum_length !== length || row.is_nullable !== nullable
        ? [name]
        : [];
    });
    if (!(byName.get('users.auth_version')?.column_default || '').includes('0')) columnProblems.push('users.auth_version default');
    add('migration_003_columns', columnProblems.length === 0,
      columnProblems.length ? `missing or incompatible: ${columnProblems.join(', ')}` : 'all expected columns match');

    const indexes = await client.query(`
      SELECT indexname,indexdef FROM pg_indexes
      WHERE schemaname=current_schema() AND indexname IN (
        'uq_users_normalized_email','uq_users_google_identity',
        'uq_password_reset_token_lookup','uq_email_verification_token_lookup',
        'idx_oauth_states_expiry'
      )
    `);
    const indexMap = new Map(indexes.rows.map((row) => [row.indexname, row.indexdef.replace(/\s+/g, ' ').toLowerCase()]));
    const normalizedEmail = indexMap.get('uq_users_normalized_email') || '';
    const googleIdentity = indexMap.get('uq_users_google_identity') || '';
    const resetLookup = indexMap.get('uq_password_reset_token_lookup') || '';
    const emailLookup = indexMap.get('uq_email_verification_token_lookup') || '';
    const oauthExpiry = indexMap.get('idx_oauth_states_expiry') || '';
    const indexesOk = normalizedEmail.includes('unique') && normalizedEmail.includes('lower(btrim((email)::text))')
      && googleIdentity.includes('unique') && googleIdentity.includes('btrim((google_id)::text)') && googleIdentity.includes('where')
      && resetLookup.includes('unique') && resetLookup.includes('(token_lookup_hash)') && resetLookup.includes('where')
      && emailLookup.includes('unique') && emailLookup.includes('(token_lookup_hash)') && emailLookup.includes('where')
      && oauthExpiry.includes('(expires_at)') && !oauthExpiry.includes('unique');
    add('migration_003_indexes', indexesOk,
      indexesOk ? 'all expected index definitions match' : 'one or more expected indexes are missing or incompatible');

    const constraints = await client.query(`
      SELECT conname,contype,convalidated,pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE (conrelid='users'::regclass AND conname IN ('users_role_check','users_google_id_nonempty_check'))
         OR (conrelid='organization_memberships'::regclass AND conname='organization_memberships_status_check')
         OR (conrelid='oauth_states'::regclass AND conname IN ('oauth_states_pkey','oauth_states_flow_id_key','oauth_states_state_hash_key'))
    `);
    const constraintMap = new Map(constraints.rows.map((row) => [row.conname, row]));
    const quotedValues = (definition: string) => [...definition.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
    const sameValues = (actual: string[], expectedValues: string[]) => actual.length === expectedValues.length
      && actual.every((value, index) => value === [...expectedValues].sort()[index]);
    const roleDefinition = constraintMap.get('users_role_check')?.definition || '';
    const statusDefinition = constraintMap.get('organization_memberships_status_check')?.definition || '';
    const constraintsOk = sameValues(quotedValues(roleDefinition), targetRoles)
      && sameValues(quotedValues(statusDefinition), targetStatuses)
      && (constraintMap.get('users_google_id_nonempty_check')?.definition || '').includes('btrim')
      && constraintMap.get('oauth_states_pkey')?.contype === 'p'
      && constraintMap.get('oauth_states_flow_id_key')?.contype === 'u'
      && constraintMap.get('oauth_states_state_hash_key')?.contype === 'u'
      && constraintMap.size === 6
      && [...constraintMap.values()].every((row) => row.convalidated);
    add('migration_003_constraints', constraintsOk,
      constraintsOk ? 'role/status/Google/OAuth constraints match' : 'one or more expected constraints are missing or incompatible');

    const foreignKeys = await client.query(`
      SELECT constraint_row.confdeltype,
             constraint_row.confrelid='organizations'::regclass AS targets_organizations
      FROM pg_constraint constraint_row
      JOIN pg_attribute attribute_row
        ON attribute_row.attrelid=constraint_row.conrelid
       AND attribute_row.attnum=ANY(constraint_row.conkey)
      WHERE constraint_row.conrelid='users'::regclass
        AND constraint_row.contype='f'
        AND attribute_row.attname='organization_id'
    `);
    const safeFk = foreignKeys.rowCount === 1
      && foreignKeys.rows[0].targets_organizations && foreignKeys.rows[0].confdeltype === 'n';
    add('users_organization_set_null_fk', safeFk,
      safeFk ? 'exactly one ON DELETE SET NULL organizations FK' : 'missing, duplicate, or incompatible organization FK');

    const oauthTable = await client.query(`
      SELECT c.relrowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=current_schema() AND c.relname='oauth_states' AND c.relkind='r'
    `);
    const safeOauthTable = oauthTable.rowCount === 1 && oauthTable.rows[0].relrowsecurity === true;
    add('oauth_states_table', safeOauthTable,
      safeOauthTable ? 'table exists with RLS enabled' : 'table missing, ambiguous, or RLS disabled');
  } catch (error) {
    add('verification_execution', false, error instanceof Error ? error.message : String(error));
  } finally {
    if (manageTransaction) await client.query('ROLLBACK');
  }
  return { ok: checks.every((check) => check.ok), checks };
}
