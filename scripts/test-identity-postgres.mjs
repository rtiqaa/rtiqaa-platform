import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import pg from "pg";

const quizTests = [
  "test/quiz_schema_postgres.test.ts",
  "test/quiz_gradebook_guards_postgres.test.ts",
  "test/quiz_authoring_postgres.test.ts",
  "test/quiz_attempts_postgres.test.ts",
  "test/quiz_review_postgres.test.ts",
  "test/quiz_routes_postgres.test.ts",
  "test/quiz_journey_postgres.test.ts",
];

const knownFlags = [
  "--quizzes",
  "--quiz-guards",
  "--ai-usage-membership-migration",
  "--identity",
  "--gradebook",
  "--rbac",
  "--attendance",
  "--attendance-preflight",
  "--lessons",
  "--assignment-storage",
  "--ai-context",
  "--ai-persistence",
  "--ai-usage",
  "--rls",
];

const args = process.argv.slice(2);
let testFiles;

if (args.length === 1 && args[0].startsWith("--")) {
  if (!knownFlags.includes(args[0])) {
    throw new Error(`Usage: node scripts/test-identity-postgres.mjs [${knownFlags.join("|")}|<test-file-path>...]`);
  }
  testFiles =
    args[0] === "--rls"
      ? ["test/isolated/postgres_tenant_rls_isolation.test.ts"]
      : args[0] === "--quiz-guards"
      ? ["test/quiz_gradebook_guards_postgres.test.ts"]
      : args[0] === "--quizzes"
      ? quizTests
      : args[0] === "--assignment-storage"
      ? ["test/assignment_submission_storage_postgres.test.ts"]
      : args[0] === "--ai-usage-membership-migration"
      ? ["test/ai_usage_membership_migration_postgres.test.ts"]
      : args[0] === "--identity"
      ? ["test/membership_lifecycle.test.ts", "test/durable_identity.test.ts", "test/rbac_integrity_postgres.test.ts"]
      : args[0] === "--ai-usage"
      ? ["test/ai_usage_persistence_postgres.test.ts", "test/ai_usage_persistence.test.ts"]
      : args[0] === "--ai-persistence"
      ? ["test/ai_conversation_api_postgres.test.ts", "test/ai_conversation_persistence_postgres.test.ts", "test/ai_conversation_persistence.test.ts"]
      : args[0] === "--ai-context"
      ? ["test/ai_academic_context_postgres.test.ts", "test/course_teacher_integrity_postgres.test.ts", "test/lesson_content_postgres.test.ts"]
      : args[0] === "--lessons"
      ? ["test/lesson_content_postgres.test.ts"]
      : args[0] === "--attendance-preflight"
      ? ["test/attendance_preflight_postgres.test.ts"]
      : args[0] === "--attendance"
      ? ["test/attendance_migration_postgres.test.ts", "test/attendance_migration_005_rollout_postgres.test.ts", "test/attendance_integrity_postgres.test.ts"]
      : [args[0] === "--rbac" ? "test/rbac_integrity_postgres.test.ts" : "test/gradebook_integrity_postgres.test.ts"];
} else if (args.length > 0) {
  for (const file of args) {
    if (!existsSync(file) || (!file.endsWith(".test.ts") && !file.endsWith(".test.js") && !file.endsWith(".mjs"))) {
      throw new Error(`Invalid test file path: "${file}". Must be an existing test file.`);
    }
  }
  testFiles = args;
} else {
  testFiles = [
      ...quizTests,
       "test/personal_learning_postgres.test.ts",
       "test/personal_learning_preflight_postgres.test.ts",
       "test/migration_readiness_postgres.test.ts",
       "test/notification_persistence_postgres.test.ts",
       "test/organization_settings_audit_postgres.test.ts",
      "test/ai_usage_membership_migration_postgres.test.ts",
      "test/membership_lifecycle.test.ts",
      "test/durable_identity.test.ts",
      "test/parent_student_integrity_postgres.test.ts",
      "test/student_dashboard_persistence_postgres.test.ts",
      "test/academic_structure_persistence.test.ts",
      "test/academic_calendar_postgres_integrity.test.ts",
      "test/parent_links_persistence_postgres.test.ts",
      "test/course_teacher_integrity_postgres.test.ts",
      "test/student_enrollment_postgres.test.ts",
      "test/student_lifecycle_postgres.test.ts",
      "test/gradebook_integrity_postgres.test.ts",
      "test/rbac_integrity_postgres.test.ts",
      "test/attendance_migration_postgres.test.ts",
      "test/attendance_migration_005_rollout_postgres.test.ts",
      "test/attendance_integrity_postgres.test.ts",
      "test/attendance_preflight_postgres.test.ts",
      "test/lesson_content_postgres.test.ts",
      "test/personal_learning_progress_postgres.test.ts",
      "test/assignment_submission_storage_postgres.test.ts",
      "test/ai_academic_context_postgres.test.ts",
      "test/ai_conversation_persistence_postgres.test.ts",
      "test/ai_conversation_api_postgres.test.ts",
      "test/ai_usage_persistence_postgres.test.ts",
      "test/isolated/tenant_relationship_migration_postgres.test.ts",
      "test/isolated/academic_core_tenant_relationships_postgres.test.ts",
      "test/isolated/identity_sis_tenant_relationships_postgres.test.ts",
    ];
}

// Only a new, disposable loopback container is used. Never reuse deployment URLs.
const name = `rtiqa-identity-tests-${randomUUID()}`;
const password = randomBytes(32).toString("hex");
const image =
  "ghcr.io/jonathanmcohen/pgvector:17-0.8.6";
let created = false;
function docker(args, env = process.env) {
  const result = spawnSync("docker", args, { env, encoding: "utf8" });
  if (result.status !== 0) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
    throw new Error(`Isolated test container operation failed: ${args[0]}${detail ? `\n${detail}` : ""}`);
  }
  return result.stdout.trim();
}
try {
  docker(
    [
      "run",
      "-d",
      "--name",
      name,
      "-e",
      "POSTGRES_PASSWORD",
      "-e",
      "POSTGRES_DB=rtiqa_identity_test",
      "-p",
      "127.0.0.1::5432",
      image,
    ],
    { ...process.env, POSTGRES_PASSWORD: password },
  );
  created = true;
  const bindings = JSON.parse(
    docker(["inspect", "--format", "{{json .NetworkSettings.Ports}}", name]),
  );
  const port = bindings["5432/tcp"][0].HostPort;
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/rtiqa_identity_test`;
  const pool = new pg.Pool({
    connectionString: url,
    connectionTimeoutMillis: 1000,
  });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        await pool.query("SELECT 1");
        ready = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (!ready) throw new Error("Isolated PostgreSQL did not become ready");
  } finally {
    await pool.end();
  }
  const env = {
    ...process.env,
    NODE_ENV: "test",
    AUTH_SECRET: randomBytes(32).toString("hex"),
    RTIQA_IDENTITY_TEST_DATABASE_URL: url,
    RUN_MIGRATIONS: "false",
  };
  for (const key of [
    "DATABASE_URL",
    "DIRECT_DATABASE_URL",
    "TEST_DATABASE_URL",
    "PGHOST",
    "PGPORT",
    "PGUSER",
    "PGPASSWORD",
    "PGDATABASE",
    "PGSSLMODE",
    "DATABASE_CA_CERT",
    "POSTGRES_CA_CERT",
    "NODE_EXTRA_CA_CERTS",
    "NODE_TLS_REJECT_UNAUTHORIZED",
  ])
    delete env[key];
  console.log(
    "Running isolated identity and academic persistence regressions against disposable PostgreSQL 17.",
  );
  for (const testFile of testFiles) {
    const result = spawnSync(
      process.execPath,
      [
        "node_modules/tsx/dist/cli.mjs",
        "--test",
        "--test-concurrency=1",
        // Identity regressions must not invoke the all-pending migration runner.
        // That separate workflow would execute unapproved 005 alongside 006.
        ...(args[0] === "--identity" && testFile === "test/durable_identity.test.ts"
          ? ["--test-skip-pattern=^supported migration runner applies all schema migrations atomically and repeat run is a no-op$"]
          : []),
        testFile,
      ],
      { env, stdio: "inherit" },
    );
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (created) docker(["rm", "-f", "-v", name]);
}
