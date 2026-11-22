import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { generateToken } from '../server/platform/auth.ts';
import { getStudentLibraryScope } from '../server/platform/rbacPersistence.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { readApiResponse } from '../src/platform/services/apiResponse.ts';
import { getStorageService } from '../server/platform/storage/service.ts';

describe('Learning library API', () => {
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>['listen']>;
  let baseUrl: string;
  let adminToken: string;
  let teacherToken: string;
  let studentToken: string;
  let otherTenantToken: string;

  const savedDatabaseUrl = process.env.DATABASE_URL;
  const savedPgHost = process.env.PGHOST;

  before(async () => {
    await closePostgresPool();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = '';
    process.env.PGHOST = '';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026';
    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabaseUrl;
    if (savedPgHost === undefined) delete process.env.PGHOST;
    else process.env.PGHOST = savedPgHost;
  });

  beforeEach(async () => {
    db.resetData();
    const tokenFor = async (persona: string, tenantSlug: string): Promise<string> => {
      const response = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ persona, tenantSlug }),
      });
      assert.equal(response.status, 200);
      const body = await response.json() as { token: string };
      return body.token;
    };
    [adminToken, teacherToken, studentToken, otherTenantToken] = await Promise.all([
      tokenFor('admin', 'horizon'),
      tokenFor('teacher', 'horizon'),
      tokenFor('student', 'horizon'),
      tokenFor('teacher', 'elite'),
    ]);
  });

  function request(path: string, token?: string, method = 'GET', body?: unknown) {
    return fetch(`${baseUrl}/api/v1/library${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  it('requires authentication and denies My Resources to non-managers', async () => {
    assert.equal((await request('/resources')).status, 401);
    assert.equal((await request('/resources?mine=true', studentToken)).status, 403);
  });

  it('does not expose institutional library resources in a personal context', async () => {
    const organization = db.getOrganizationBySlug('horizon');
    assert.ok(organization);
    const student = db.getUsersByOrg(organization.id, 'STUDENT')[0];
    assert.ok(student);
    const personalToken = generateToken(student, undefined, undefined, undefined, 'PERSONAL');
    assert.equal((await request('/resources', personalToken)).status, 403);
    assert.equal((await request('/resources', studentToken)).status, 200);
    const catalog = await fetch(`${baseUrl}/api/v1/learning/catalog`, {
      headers: { Authorization: `Bearer ${personalToken}` },
    });
    assert.equal(catalog.status, 200);
  });

  it('keeps list, detail and activity access consistent for course and grade restrictions', async () => {
    const organization = db.getOrganizationBySlug('horizon');
    assert.ok(organization);
    const student = db.getUserById('usr_horizon_s_omar', organization.id);
    assert.ok(student);
    const scope = await getStudentLibraryScope(organization.id, student.id);
    const courseId = [...scope.courseIds][0];
    const gradeLevelId = [...scope.gradeLevelIds][0];
    assert.ok(scope.hasActiveEnrollment && courseId && gradeLevelId);
    const otherGrade = db.createGradeLevel({
      organizationId: organization.id, name: 'Synthetic other grade', sequenceOrder: 99,
    });
    const createResource = async (title: string, gradeId: string) => {
      const response = await request('/resources', adminToken, 'POST', {
        title, resourceType: 'DOCUMENT', format: 'pdf', visibility: 'PUBLIC_SCHOOL',
        courseId, gradeLevelId: gradeId,
      });
      assert.equal(response.status, 201);
      return (await response.json() as { resource: { id: string } }).resource.id;
    };
    const allowed = await createResource('Synthetic allowed grade', gradeLevelId);
    const denied = await createResource('Synthetic other grade', otherGrade.id);
    const listed = await request('/resources', studentToken);
    assert.equal(listed.status, 200);
    const ids = (await listed.json() as { resources: Array<{ id: string }> }).resources.map(item => item.id);
    assert.ok(ids.includes(allowed));
    assert.ok(!ids.includes(denied));
    assert.equal((await request(`/resources/${allowed}`, studentToken)).status, 200);
    assert.equal((await request(`/resources/${denied}`, studentToken)).status, 403);
    assert.equal((await request(`/resources/${denied}/activity`, studentToken, 'POST', { action: 'VIEWED' })).status, 403);
    assert.equal((await request(`/resources/${denied}`, otherTenantToken)).status, 404);
  });

  it('returns resource responses in the envelope required by the platform API client', async () => {
    const stats = await readApiResponse<{ success: true; stats: { totalResources: number } }>(
      await request('/resources/stats', teacherToken),
    );
    assert.equal(stats.success, true);

    const listed = await readApiResponse<{ success: true; resources: unknown[] }>(
      await request('/resources', teacherToken),
    );
    assert.equal(listed.success, true);

    const created = await readApiResponse<{ success: true; resource: { id: string } }>(
      await request('/resources', teacherToken, 'POST', {
        title: 'Envelope contract resource',
        resourceType: 'DOCUMENT',
        format: 'pdf',
      }),
    );
    assert.equal(created.success, true);

    const detail = await readApiResponse<{ success: true; resource: { id: string } }>(
      await request(`/resources/${created.resource.id}`, teacherToken),
    );
    assert.equal(detail.resource.id, created.resource.id);

    const updated = await readApiResponse<{ success: true; resource: { title: string } }>(
      await request(`/resources/${created.resource.id}`, teacherToken, 'PUT', { title: 'Updated resource' }),
    );
    assert.equal(updated.resource.title, 'Updated resource');

    const activity = await readApiResponse<{ success: true; activity: { action: string } }>(
      await request(`/resources/${created.resource.id}/activity`, teacherToken, 'POST', { action: 'VIEWED' }),
    );
    assert.equal(activity.activity.action, 'VIEWED');

    const deleted = await readApiResponse<{ success: true }>(
      await request(`/resources/${created.resource.id}`, teacherToken, 'DELETE'),
    );
    assert.equal(deleted.success, true);
  });

  it('filters resources by the academic term of their linked course', async () => {
    const organization = db.getOrganizationBySlug('horizon');
    assert.ok(organization);
    const course = db.getCourses(organization.id)[0];
    assert.ok(course.termId);

    const courseResource = await request('/resources', adminToken, 'POST', {
      title: 'Term-scoped resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: course.id,
    });
    assert.equal(courseResource.status, 201);
    const courseResourceBody = await courseResource.json() as { resource: { id: string } };

    const generalResource = await request('/resources', adminToken, 'POST', {
      title: 'Organization-wide resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
    });
    assert.equal(generalResource.status, 201);
    const generalResourceBody = await generalResource.json() as { resource: { id: string } };

    const filtered = await readApiResponse<{ resources: Array<{ id: string }> }>(
      await request(`/resources?termId=${encodeURIComponent(course.termId)}`, adminToken),
    );
    const ids = filtered.resources.map((resource) => resource.id);
    assert.ok(ids.includes(courseResourceBody.resource.id));
    assert.ok(!ids.includes(generalResourceBody.resource.id));
  });

  it('rejects a lesson linked to a different unit in the same course', async () => {
    const organization = db.getOrganizationBySlug('horizon');
    assert.ok(organization);
    const course = db.getCourses(organization.id)[0];
    const unitA = db.createUnit({
      organizationId: organization.id,
      courseId: course.id,
      title: 'Unit A',
      orderIndex: 1,
      isPublished: true,
    });
    const unitB = db.createUnit({
      organizationId: organization.id,
      courseId: course.id,
      title: 'Unit B',
      orderIndex: 2,
      isPublished: true,
    });
    const lesson = db.createLesson({
      organizationId: organization.id,
      courseId: course.id,
      unitId: unitB.id,
      title: 'Lesson in Unit B',
      contentHtml: '',
      orderIndex: 1,
      isPublished: true,
    });

    const response = await request('/resources', adminToken, 'POST', {
      title: 'Mismatched lesson resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: course.id,
      unitId: unitA.id,
      lessonId: lesson.id,
    });
    assert.equal(response.status, 400);
  });

  it('creates, updates, filters, and deletes resources linked to lessons in the memory store', async () => {
    const organization = db.getOrganizationBySlug('horizon');
    assert.ok(organization);
    const course = db.getCourses(organization.id)[0];
    const unitA = db.createUnit({
      organizationId: organization.id,
      courseId: course.id,
      title: 'Linked Unit A',
      orderIndex: 1,
      isPublished: true,
    });
    const unitB = db.createUnit({
      organizationId: organization.id,
      courseId: course.id,
      title: 'Linked Unit B',
      orderIndex: 2,
      isPublished: true,
    });
    const lessonA = db.createLesson({
      organizationId: organization.id,
      courseId: course.id,
      unitId: unitA.id,
      title: 'Linked Lesson A',
      contentHtml: '',
      orderIndex: 1,
      isPublished: true,
    });
    const lessonB = db.createLesson({
      organizationId: organization.id,
      courseId: course.id,
      unitId: unitB.id,
      title: 'Linked Lesson B',
      contentHtml: '',
      orderIndex: 2,
      isPublished: true,
    });

    const createdResponse = await request('/resources', adminToken, 'POST', {
      title: 'Lesson-linked resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: course.id,
      unitId: unitA.id,
      lessonId: lessonA.id,
    });
    assert.equal(createdResponse.status, 201);
    const created = (await createdResponse.json() as { resource: { id: string; courseId: string; unitId: string; lessonId: string } }).resource;
    assert.deepEqual(
      { courseId: created.courseId, unitId: created.unitId, lessonId: created.lessonId },
      { courseId: course.id, unitId: unitA.id, lessonId: lessonA.id },
    );

    const updatedResponse = await request(`/resources/${created.id}`, adminToken, 'PUT', {
      unitId: unitB.id,
      lessonId: lessonB.id,
    });
    assert.equal(updatedResponse.status, 200);
    const updated = (await updatedResponse.json() as { resource: { courseId: string; unitId: string; lessonId: string } }).resource;
    assert.deepEqual(
      { courseId: updated.courseId, unitId: updated.unitId, lessonId: updated.lessonId },
      { courseId: course.id, unitId: unitB.id, lessonId: lessonB.id },
    );

    const filtered = await readApiResponse<{ resources: Array<{ id: string }> }>(
      await request(`/resources?lessonId=${encodeURIComponent(lessonB.id)}`, adminToken),
    );
    assert.deepEqual(filtered.resources.map((resource) => resource.id), [created.id]);
    assert.equal((await request(`/resources/${created.id}`, adminToken, 'DELETE')).status, 200);
    assert.deepEqual(
      (await readApiResponse<{ resources: Array<{ id: string }> }>(
        await request(`/resources?lessonId=${encodeURIComponent(lessonB.id)}`, adminToken),
      )).resources,
      [],
    );
  });

  it('creates resources, filters My Resources by authenticated uploader, and supports CRUD', async () => {
    const createdResponse = await request('/resources', teacherToken, 'POST', {
      title: 'Resource owned by teacher',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      visibility: 'PRIVATE',
    });
    assert.equal(createdResponse.status, 201);
    const createdBody = await createdResponse.json() as { resource: { id: string; uploadedBy: string } };
    const resourceId = createdBody.resource.id;
    assert.equal(createdBody.resource.uploadedBy, db.findUserByEmail('teacher@horizon.edu.sa')?.id);

    const mineResponse = await request('/resources?mine=true', teacherToken);
    assert.equal(mineResponse.status, 200);
    const mineBody = await mineResponse.json() as { resources: Array<{ id: string; uploadedBy: string }> };
    assert.ok(mineBody.resources.some((resource) => resource.id === resourceId));
    assert.ok(mineBody.resources.every((resource) => resource.uploadedBy === createdBody.resource.uploadedBy));

    const updatedResponse = await request(`/resources/${resourceId}`, teacherToken, 'PUT', {
      title: 'Updated teacher resource',
    });
    assert.equal(updatedResponse.status, 200);
    assert.equal((await updatedResponse.json() as { resource: { title: string } }).resource.title, 'Updated teacher resource');

    const externalLinkResponse = await request(`/resources/${resourceId}`, teacherToken, 'PUT', {
      externalUrl: 'https://example.edu/resource',
    });
    assert.equal(externalLinkResponse.status, 200);
    const clearedLinkResponse = await request(`/resources/${resourceId}`, teacherToken, 'PUT', {
      externalUrl: '',
    });
    assert.equal(clearedLinkResponse.status, 200);
    assert.equal(
      (await clearedLinkResponse.json() as { resource: { externalUrl?: string } }).resource.externalUrl,
      undefined,
    );

    const activityResponse = await request(`/resources/${resourceId}/activity`, teacherToken, 'POST', {
      action: 'VIEWED',
    });
    assert.equal(activityResponse.status, 200);
    assert.equal((await activityResponse.json() as { resource: { viewCount: number } }).resource.viewCount, 1);

    assert.equal((await request(`/resources/${resourceId}`, teacherToken, 'DELETE')).status, 200);
    assert.equal((await request(`/resources/${resourceId}`, teacherToken)).status, 404);
  });

  it('prevents cross-tenant reads and access to another user’s private resources', async () => {
    const createdResponse = await request('/resources', adminToken, 'POST', {
      title: 'Private administrator resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      visibility: 'PRIVATE',
    });
    assert.equal(createdResponse.status, 201);
    const { resource } = await createdResponse.json() as { resource: { id: string } };

    assert.equal((await request(`/resources/${resource.id}`, teacherToken)).status, 403);
    assert.equal((await request(`/resources/${resource.id}`, otherTenantToken)).status, 404);
    assert.equal((await request(`/resources/${resource.id}`, teacherToken, 'PUT', { title: 'Overwritten' })).status, 403);
    assert.equal((await request(`/resources/${resource.id}`, teacherToken, 'DELETE')).status, 403);
  });

  it('rejects invalid resource values and references from another tenant', async () => {
    const invalidStatus = await request('/resources', teacherToken, 'POST', {
      title: 'Invalid status',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      status: 'UNKNOWN',
    });
    assert.equal(invalidStatus.status, 400);

    const missingCourse = await request('/resources', teacherToken, 'POST', {
      title: 'Unscoped course resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      visibility: 'COURSE_STUDENTS',
    });
    assert.equal(missingCourse.status, 400);

    const eliteOrganization = db.getOrganizationBySlug('elite');
    assert.ok(eliteOrganization, 'elite organization fixture must exist');
    const foreignCourse = db.getCourses(eliteOrganization.id)[0];
    assert.ok(foreignCourse, 'elite course fixture must exist');
    const foreignCourseId = foreignCourse.id;
    const foreignReference = await request('/resources', teacherToken, 'POST', {
      title: 'Foreign course resource',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: foreignCourseId,
    });
    assert.equal(foreignReference.status, 400);
  });

  it('loads units independently and supports unit CRUD within the tenant', async () => {
    const horizonOrganization = db.getOrganizationBySlug('horizon');
    assert.ok(horizonOrganization, 'horizon organization fixture must exist');
    const course = db.getCourses(horizonOrganization.id)[0];
    assert.ok(course, 'horizon course fixture must exist');
    const createResponse = await request('/units', teacherToken, 'POST', {
      courseId: course.id,
      title: 'Independent unit',
      description: 'Loaded from the units endpoint',
    });
    assert.equal(createResponse.status, 201);
    const { unit } = await createResponse.json() as { unit: { id: string; title: string } };

    const listResponse = await request('/units', teacherToken);
    assert.equal(listResponse.status, 200);
    const listed = await listResponse.json() as { units: Array<{ id: string }> };
    assert.ok(listed.units.some((listedUnit) => listedUnit.id === unit.id));

    const updateResponse = await request(`/units/${unit.id}`, teacherToken, 'PUT', {
      title: 'Updated independent unit',
    });
    assert.equal(updateResponse.status, 200);
    assert.equal((await updateResponse.json() as { unit: { title: string } }).unit.title, 'Updated independent unit');
    assert.equal((await request(`/units/${unit.id}`, teacherToken, 'DELETE')).status, 200);
    assert.equal((await request(`/units/${unit.id}`, teacherToken)).status, 404);
  });
  it('rejects removing a course while a unit or lesson link remains attached', async () => {
    const organization = db.getOrganizationBySlug('horizon');
    assert.ok(organization);
    const course = db.getCourses(organization.id)[0];
    const unit = db.createUnit({
      organizationId: organization.id,
      courseId: course.id,
      title: 'Keep valid course reference',
      orderIndex: 1,
      isPublished: true,
    });
    const created = await request('/resources', adminToken, 'POST', {
      title: 'Linked resource', resourceType: 'DOCUMENT', format: 'pdf',
      courseId: course.id, unitId: unit.id, visibility: 'PUBLIC_SCHOOL',
    });
    assert.equal(created.status, 201);
    const resource = (await created.json() as { resource: { id: string } }).resource;
    const invalid = await request(`/resources/${resource.id}`, adminToken, 'PUT', { courseId: null });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json() as { error: string }).error, 'INVALID_RESOURCE_REFERENCE');
    const unchanged = await request(`/resources/${resource.id}`, adminToken);
    assert.equal(unchanged.status, 200);
    const body = await unchanged.json() as { resource: { courseId: string; unitId: string } };
    assert.equal(body.resource.courseId, course.id);
    assert.equal(body.resource.unitId, unit.id);
  });

  it('reports resource deletion as successful with a warning when detached file cleanup fails', async () => {
    const organization = db.getOrganizationBySlug('horizon');
    assert.ok(organization);
    const resource = db.createLibraryResource({
      organizationId: organization.id,
      title: 'Cleanup failure fixture',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      uploadedBy: 'usr_horizon_admin',
      visibility: 'PRIVATE',
      status: 'PUBLISHED',
      storageObjectId: 'synthetic-detached-file',
    });
    const storage = getStorageService();
    const originalDelete = storage.deleteObject;
    storage.deleteObject = async () => { throw new Error('synthetic storage failure'); };
    try {
      const response = await request(`/resources/${resource.id}`, adminToken, 'DELETE');
      assert.equal(response.status, 200);
      const body = await response.json() as { success: boolean; cleanupWarning?: string };
      assert.equal(body.success, true);
      assert.match(body.cleanupWarning ?? '', /تنظيف ملفه/);
      assert.equal((await request(`/resources/${resource.id}`, adminToken)).status, 404);
    } finally {
      storage.deleteObject = originalDelete;
    }
  });

});
