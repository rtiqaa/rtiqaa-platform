import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { db } from '../server/platform/db.ts';
import { canViewLibraryResource } from '../server/platform/libraryResourceSecurity.ts';
import {
  PostgresLibraryRepository,
  type LibraryResourceInput,
  type LibraryQueryable,
  type TenantTransaction,
} from '../server/platform/libraryPersistence.ts';

describe('PostgreSQL library persistence', () => {
  const pg = new PGlite();
  const withTenant: TenantTransaction = async (organizationId, callback) =>
    pg.transaction(async (transaction) => {
      await transaction.query('SET LOCAL ROLE library_test_user');
      await transaction.query(
        "SELECT set_config('app.current_tenant_id', $1, true)",
        [organizationId],
      );
      return callback(transaction as LibraryQueryable);
    });
  let repository: PostgresLibraryRepository;

  before(async () => {
    repository = new PostgresLibraryRepository(withTenant);
    await pg.exec(`
      CREATE ROLE library_test_user NOSUPERUSER NOBYPASSRLS;
      CREATE TABLE courses (id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, title varchar(255) NOT NULL);
      CREATE TABLE subjects (id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, name varchar(255) NOT NULL);
      CREATE TABLE grade_levels (id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, name varchar(255) NOT NULL);
      CREATE TABLE lessons (id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, course_id varchar(64) NOT NULL, title varchar(255) NOT NULL);
      CREATE TABLE storage_objects (
        id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, uploaded_by varchar(64) NOT NULL,
        status varchar(32) NOT NULL, resource_type varchar(64) NOT NULL
      );
      CREATE TABLE curriculum_units (
        id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, course_id varchar(64) NOT NULL,
        title varchar(255) NOT NULL, description text, order_index integer NOT NULL, is_published boolean NOT NULL,
        created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE library_resources (
        id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, title varchar(255) NOT NULL,
        description text, resource_type varchar(32) NOT NULL, format varchar(64) NOT NULL,
        subject_id varchar(64), grade_level_id varchar(64), course_id varchar(64), unit_id varchar(64), lesson_id varchar(64),
        storage_object_id varchar(64), external_url text, file_size bigint DEFAULT 0, file_type varchar(128),
        tags jsonb DEFAULT '[]'::jsonb, uploaded_by varchar(64) NOT NULL, author_name varchar(255),
        visibility varchar(32) NOT NULL, status varchar(32) NOT NULL, view_count integer DEFAULT 0 NOT NULL,
        download_count integer DEFAULT 0 NOT NULL, completion_count integer DEFAULT 0 NOT NULL,
        ai_searchable boolean DEFAULT true NOT NULL, ai_summary text,
        created_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL
      );
      CREATE TABLE resource_activities (
        id varchar(64) PRIMARY KEY, organization_id varchar(64) NOT NULL, resource_id varchar(64) NOT NULL,
        user_id varchar(64) NOT NULL, user_role varchar(32) NOT NULL, action varchar(32) NOT NULL,
        course_id varchar(64), lesson_id varchar(64), timestamp timestamptz DEFAULT CURRENT_TIMESTAMP NOT NULL
      );
      ALTER TABLE curriculum_units ENABLE ROW LEVEL SECURITY;
      ALTER TABLE library_resources ENABLE ROW LEVEL SECURITY;
      ALTER TABLE resource_activities ENABLE ROW LEVEL SECURITY;
      ALTER TABLE curriculum_units FORCE ROW LEVEL SECURITY;
      ALTER TABLE library_resources FORCE ROW LEVEL SECURITY;
      ALTER TABLE resource_activities FORCE ROW LEVEL SECURITY;
      CREATE POLICY library_units_tenant ON curriculum_units
        USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''))
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''));
      CREATE POLICY library_resources_tenant ON library_resources
        USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''))
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''));
      CREATE POLICY library_activities_tenant ON resource_activities
        USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''))
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''));
      GRANT SELECT ON courses, subjects, grade_levels, lessons, storage_objects TO library_test_user;
      -- PostgreSQL requires UPDATE privilege for SELECT ... FOR UPDATE.
      GRANT UPDATE (status) ON storage_objects TO library_test_user;
      GRANT SELECT, INSERT, UPDATE, DELETE ON curriculum_units, library_resources, resource_activities TO library_test_user;
      INSERT INTO courses (id, organization_id, title) VALUES
        ('course-a', 'tenant-a', 'Course A'), ('course-b', 'tenant-b', 'Course B');
      INSERT INTO subjects (id, organization_id, name) VALUES ('subject-a', 'tenant-a', 'Math');
      INSERT INTO grade_levels (id, organization_id, name) VALUES ('grade-a', 'tenant-a', 'Grade 6');
      INSERT INTO storage_objects (id, organization_id, uploaded_by, status, resource_type)
        VALUES ('file-a', 'tenant-a', 'teacher-a', 'UPLOADED', 'curriculum_document');
    `);
  });

  after(async () => {
    await pg.close();
  });

  it('keeps units and resources readable after creating a fresh repository instance', async () => {
    const unit = await repository.createUnit({
      organizationId: 'tenant-a',
      courseId: 'course-a',
      title: 'Fractions',
      orderIndex: 1,
      isPublished: true,
    });
    const resource = await repository.createResource({
      organizationId: 'tenant-a',
      title: 'Private worksheet',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      subjectId: 'subject-a',
      gradeLevelId: 'grade-a',
      courseId: 'course-a',
      unitId: unit.id,
      tags: ['fractions'],
      uploadedBy: 'teacher-a',
      visibility: 'PRIVATE',
      status: 'DRAFT',
      aiSearchable: false,
    });

    const restartedRepository = new PostgresLibraryRepository(withTenant);
    const readUnit = await restartedRepository.getUnit(unit.id, 'tenant-a');
    const readResource = await restartedRepository.getResource(resource.id, 'tenant-a');

    assert.equal(readUnit?.courseTitle, 'Course A');
    assert.equal(readResource?.title, 'Private worksheet');
    assert.deepEqual(readResource?.tags, ['fractions']);
    assert.equal(readResource?.status, 'DRAFT');
    const filtered = await restartedRepository.listResources('tenant-a', {
      courseId: 'course-a',
      search: 'Private worksheet',
    });
    assert.deepEqual(filtered.map((item) => item.id), [resource.id]);
  });

  it('isolates resources and units by tenant, including filtered resource lists', async () => {
    const resource = await repository.createResource({
      organizationId: 'tenant-a',
      title: 'Tenant A resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      tags: [],
      uploadedBy: 'teacher-a',
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      aiSearchable: true,
    });

    assert.equal(await repository.getResource(resource.id, 'tenant-b'), undefined);
    assert.deepEqual(await repository.listUnits('tenant-b', 'course-a'), []);
    assert.deepEqual(
      await repository.listResources('tenant-b', { mine: true, userId: 'teacher-a' }),
      [],
    );
    const unscoped = await withTenant('tenant-b', (client) =>
      client.query('SELECT id FROM library_resources'),
    );
    assert.deepEqual(unscoped.rows, []);
    const unscopedUnits = await withTenant('tenant-b', (client) =>
      client.query('SELECT id FROM curriculum_units'),
    );
    assert.deepEqual(unscopedUnits.rows, []);
  });

  it('matches memory, PostgreSQL and detail visibility for course and grade scopes', async () => {
    const organizationId = 'library-parity-a';
    const otherOrganizationId = 'library-parity-b';
    const base: LibraryResourceInput = {
      organizationId,
      title: 'general',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      uploadedBy: 'parity-teacher',
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      tags: [],
      aiSearchable: true,
    };
    const variants: Partial<LibraryResourceInput>[] = [
      { title: 'general' },
      { title: 'course-grade-match', courseId: 'course-a', gradeLevelId: 'grade-a' },
      { title: 'course-grade-wrong-grade', courseId: 'course-a', gradeLevelId: 'grade-b' },
      { title: 'course-grade-wrong-course', courseId: 'course-b', gradeLevelId: 'grade-a' },
      { title: 'course-only', courseId: 'course-a' },
      { title: 'grade-only', gradeLevelId: 'grade-a' },
      { title: 'wrong-grade-only', gradeLevelId: 'grade-b' },
      { title: 'course-student', courseId: 'course-a', gradeLevelId: 'grade-b', visibility: 'COURSE_STUDENTS' },
      { title: 'draft', status: 'DRAFT' },
    ];
    for (const variant of variants) {
      const input = { ...base, ...variant };
      db.createLibraryResource(input);
      await repository.createResource(input);
    }
    const foreign = { ...base, organizationId: otherOrganizationId, title: 'foreign' };
    const foreignMemory = db.createLibraryResource(foreign);
    const foreignPostgres = await repository.createResource(foreign);
    assert.equal(typeof db.getLibraryResourceById(foreignMemory.id, organizationId), 'undefined');
    assert.equal(typeof await repository.getResource(foreignPostgres.id, organizationId), 'undefined');
    const names = (items: Array<{ title: string }>) => items.map((item) => item.title).sort();

    const cases = [
      {
        courseIds: ['course-a'], gradeIds: ['grade-a'], active: true,
        expected: ['general', 'course-grade-match', 'course-only', 'grade-only', 'course-student'],
      },
      { courseIds: [], gradeIds: ['grade-a'], active: true, expected: ['general', 'grade-only'] },
      {
        courseIds: ['course-a'], gradeIds: [], active: true,
        expected: ['general', 'course-grade-match', 'course-grade-wrong-grade', 'course-only',
          'grade-only', 'wrong-grade-only', 'course-student'],
      },
      { courseIds: ['course-a'], gradeIds: ['grade-a'], active: false, expected: [] },
    ];
    for (const role of ['STUDENT', 'PARENT']) {
      for (const { courseIds, gradeIds, active, expected } of cases) {
        const filter = {
          role, enrolledCourseIds: courseIds, enrolledGradeLevelIds: gradeIds, hasActiveEnrollment: active,
        };
        const memory = db.getLibraryResources(organizationId, filter);
        const postgres = await repository.listResources(organizationId, filter);
        assert.deepEqual(names(memory), [...expected].sort());
        assert.deepEqual(names(postgres), [...expected].sort());
        const scope = {
          enrolledCourseIds: new Set(courseIds), enrolledGradeLevelIds: new Set(gradeIds), hasActiveEnrollment: active,
        };
        const allResources = await repository.listResources(organizationId);
        assert.deepEqual(
          names(allResources.filter((resource) => canViewLibraryResource(resource, { id: 'viewer', role }, scope))),
          [...expected].sort(),
        );
        assert.deepEqual(await repository.listResources(otherOrganizationId, { ...filter, search: 'course-grade-match' }), []);
      }
      const missingCourseScope = { role, enrolledGradeLevelIds: ['grade-a'], hasActiveEnrollment: true };
      assert.deepEqual(
        names(db.getLibraryResources(organizationId, missingCourseScope)),
        ['general', 'grade-only'],
      );
      assert.deepEqual(
        names(await repository.listResources(organizationId, missingCourseScope)),
        ['general', 'grade-only'],
      );
    }
  });

  it('filters My Resources to the authenticated uploader and includes that uploader’s drafts', async () => {
    await repository.createResource({
      organizationId: 'tenant-a',
      title: 'Mine draft',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      tags: [],
      uploadedBy: 'teacher-a',
      visibility: 'PRIVATE',
      status: 'DRAFT',
      aiSearchable: true,
    });
    await repository.createResource({
      organizationId: 'tenant-a',
      title: 'Colleague resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      tags: [],
      uploadedBy: 'teacher-b',
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      aiSearchable: true,
    });

    const mine = await repository.listResources('tenant-a', {
      mine: true,
      role: 'TEACHER',
      userId: 'teacher-a',
    });

    assert.ok(mine.some((resource) => resource.title === 'Mine draft'));
    assert.ok(mine.every((resource) => resource.uploadedBy === 'teacher-a'));
  });

  it('validates same-tenant references and rejects another tenant’s course or storage object', async () => {
    assert.equal(
      await repository.validateReferences('tenant-a', { courseId: 'course-a', storageObjectId: 'file-a', uploadedBy: 'teacher-a' }),
      true,
    );
    assert.equal(await repository.validateReferences('tenant-a', { courseId: 'course-b' }), false);
    assert.equal(await repository.validateReferences('tenant-b', { storageObjectId: 'file-a' }), false);
    assert.equal(await repository.getResourceByStorageObjectId('file-a', 'tenant-b'), undefined);
  });

  for (const replacement of ['external link', 'detached file']) {
    it('clears attachment metadata once when switching to ' + replacement, async () => {
      const resource = await repository.createResource({
        organizationId: 'tenant-a', title: 'Attached file', resourceType: 'DOCUMENT', format: 'pdf',
        storageObjectId: 'file-a', fileSize: 123, fileType: 'application/pdf',
        tags: [], uploadedBy: 'teacher-a', visibility: 'PRIVATE', status: 'DRAFT', aiSearchable: false,
      });
      const updated = await repository.updateResource(resource.id, 'tenant-a', {
        fileSize: 0, ...(replacement === 'external link' ? {externalUrl:'https://example.com/resource'} : {}),
      }, true);
      assert.equal(updated?.storageObjectId, undefined);
      assert.equal(updated?.fileSize, 0);
      assert.equal(updated?.fileType, undefined);
      if (replacement === 'external link') assert.equal(updated?.externalUrl, 'https://example.com/resource');
    });
  }

  it('allows only one resource to claim the same uploaded file across concurrent writes', async () => {
    await pg.exec("INSERT INTO storage_objects(id,organization_id,uploaded_by,status,resource_type) VALUES('claim-file','tenant-a','teacher-a','UPLOADED','curriculum_document')");
    const input = {organizationId:'tenant-a',title:'Claim',resourceType:'DOCUMENT' as const,format:'pdf',
      storageObjectId:'claim-file',uploadedBy:'teacher-a',visibility:'PRIVATE' as const,status:'DRAFT' as const,tags:[],aiSearchable:false};
    const results = await Promise.allSettled([repository.createResource(input),repository.createResource(input)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length,1);
    assert.equal(results.filter(result => result.status === 'rejected').length,1);
  });

  it('persists activity counters and supports update/delete', async () => {
    const { resource, activity } = await repository.createResourceWithActivity({
      organizationId: 'tenant-a',
      title: 'Lifecycle resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      tags: [],
      uploadedBy: 'teacher-a',
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      aiSearchable: true,
    }, {
      userId: 'teacher-a',
      userRole: 'TEACHER',
      action: 'ATTACHED',
    });

    assert.equal(activity.action, 'ATTACHED');
    const savedActivity = await pg.query(
      `SELECT id FROM resource_activities
       WHERE id = $1 AND resource_id = $2 AND action = 'ATTACHED'`,
      [activity.id, resource.id],
    );
    assert.equal(savedActivity.rows.length, 1);

    await repository.recordActivity({
      organizationId: 'tenant-a',
      resourceId: resource.id,
      userId: 'student-a',
      userRole: 'STUDENT',
      action: 'VIEWED',
    });
    const updated = await repository.updateResource(resource.id, 'tenant-a', { title: 'Updated resource' });
    assert.equal(updated?.title, 'Updated resource');
    assert.equal(updated?.viewCount, 1);
    const stats = await repository.getStats('tenant-a');
    assert.ok(stats.totalResources > 0);
    assert.ok(stats.totalViews > 0);
    assert.equal(await repository.deleteResource(resource.id, 'tenant-a'), true);
    assert.equal(await repository.getResource(resource.id, 'tenant-a'), undefined);
  });
});
