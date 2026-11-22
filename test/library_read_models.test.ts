import assert from 'node:assert/strict';
import { it } from 'node:test';
import { db } from '../server/platform/db.ts';
import type { LibraryResource } from '../server/platform/types.ts';

let next = 0;
const fixture = () => {
  const org = `library-read-${++next}`;
  const create = (overrides: Partial<LibraryResource> = {}) => {
    const resource = db.createLibraryResource({
      organizationId: org, title: 'Synthetic Algebra', resourceType: 'DOCUMENT', format: 'pdf',
      uploadedBy: 'fixture-teacher', visibility: 'PUBLIC_SCHOOL', status: 'PUBLISHED',
      ...overrides,
    });
    // Public resource objects are live references in the existing memory engine.
    Object.assign(resource, overrides);
    return resource;
  };
  return { org, create };
};
const ids = (resources: LibraryResource[]) => resources.map(resource => resource.id);

it('library reads combine every metadata filter without changing returned resource identity', () => {
  const { org, create } = fixture();
  const match = create({ subjectId: 'subject-a', gradeLevelId: 'grade-a', courseId: 'course-a',
    unitId: 'unit-a', lessonId: 'lesson-a', tags: ['Algebra'], visibility: 'COURSE_STUDENTS' });
  create({ subjectId: 'subject-b' });
  const filter = { subjectId: 'subject-a', gradeLevelId: 'grade-a', courseId: 'course-a',
    unitId: 'unit-a', lessonId: 'lesson-a', resourceType: 'DOCUMENT' as const,
    status: 'PUBLISHED' as const, visibility: 'COURSE_STUDENTS' as const, search: '  ALGEBRA  ' };
  assert.deepEqual(ids(db.getLibraryResources(org, filter)), [match.id]);
  assert.strictEqual(db.getLibraryResources(org, filter)[0], match);
  for (const key of ['subjectId', 'gradeLevelId', 'courseId', 'unitId', 'lessonId', 'resourceType', 'status', 'visibility'] as const) {
    assert.deepEqual(db.getLibraryResources(org, { ...filter, [key]: 'missing' } as typeof filter), [], key);
  }
});

it('library search covers title, description, tags and author and treats blank search as absent', () => {
  const { org, create } = fixture();
  const title = create({ title: 'NEEDLE title', createdAt: '2026-01-04T00:00:00Z' });
  const description = create({ description: 'Needle description', createdAt: '2026-01-03T00:00:00Z' });
  const tags = create({ tags: ['needle'], createdAt: '2026-01-02T00:00:00Z' });
  const author = create({ authorName: 'Needle Author', createdAt: '2026-01-01T00:00:00Z' });
  create({ title: 'No match', createdAt: '2025-01-01T00:00:00Z' });
  assert.deepEqual(ids(db.getLibraryResources(org, { search: '  NeEdLe  ' })), [title.id, description.id, tags.id, author.id]);
  assert.equal(db.getLibraryResources(org, { search: '   ' }).length, 5);
  assert.deepEqual(db.getLibraryResources(org, { search: 'not present' }), []);
});

it('library ordering stays newest-first and stable for ties without mutating stored insertion order', () => {
  const { org, create } = fixture();
  const old = create({ createdAt: '2026-01-01T00:00:00Z' });
  const recent = create({ createdAt: '2026-01-02T00:00:00Z' });
  const tie = create({ createdAt: '2026-01-02T00:00:00Z' });
  assert.deepEqual(ids(db.getLibraryResources(org)), [recent.id, tie.id, old.id]);
  assert.deepEqual(ids(db.getLibraryResources(org)), [recent.id, tie.id, old.id]);
  assert.equal(old.createdAt, '2026-01-01T00:00:00Z');
});

it('library reads retain tenant, role and enrollment gates before metadata/search filtering', () => {
  const { org, create } = fixture();
  const publicResource = create();
  const courseResource = create({ visibility: 'COURSE_STUDENTS', courseId: 'course-a' });
  const own = create({ visibility: 'PRIVATE', uploadedBy: 'teacher-a' });
  const other = create({ visibility: 'PRIVATE', uploadedBy: 'teacher-b' });
  const draft = create({ status: 'DRAFT' });
  const foreign = create({ organizationId: 'foreign-tenant' });
  assert.ok(!ids(db.getLibraryResources(org)).includes(foreign.id));
  assert.deepEqual(new Set(ids(db.getLibraryResources(org, { role: 'TEACHER', userId: 'teacher-a', search: 'algebra' }))),
    new Set([publicResource.id, courseResource.id, own.id, draft.id]));
  for (const role of ['STUDENT', 'PARENT']) {
    const filter = { role, enrolledCourseIds: ['course-a'], hasActiveEnrollment: true, search: 'algebra' };
    assert.deepEqual(new Set(ids(db.getLibraryResources(org, filter))), new Set([publicResource.id, courseResource.id]));
    assert.deepEqual(db.getLibraryResources(org, { ...filter, hasActiveEnrollment: false }), []);
    assert.deepEqual(ids(db.getLibraryResources(org, { ...filter, enrolledCourseIds: [] })), [publicResource.id]);
  }
  assert.ok(db.getLibraryResourceById(other.id, 'foreign-tenant') === undefined);
});

it('library stats preserve counters, first-seen group order/name and lookup/general fallbacks', () => {
  const { org, create } = fixture();
  const subject = db.createSubject({ organizationId: org, name: 'Lookup Subject', code: 'READ', color: '#000000' });
  const grade = db.createGradeLevel({ organizationId: org, name: 'Lookup Grade', sequenceOrder: 1 });
  const first = create({ subjectId: subject.id, gradeLevelId: grade.id, subjectName: 'First Subject', gradeLevelName: 'First Grade',
    viewCount: 2, downloadCount: 3, completionCount: 1 });
  create({ resourceType: 'VIDEO', subjectId: subject.id, gradeLevelId: grade.id,
    subjectName: 'Later Name', gradeLevelName: 'Later Grade', viewCount: 4 });
  create({ subjectId: 'missing-subject', gradeLevelId: 'missing-grade', resourceType: 'AUDIO', status: 'DRAFT' });
  create({ organizationId: 'foreign-stats', viewCount: 100 });
  const snapshot = structuredClone(first);
  assert.deepEqual(db.getLibraryStats(org), {
    totalResources: 3, totalViews: 6, totalDownloads: 3, totalCompletions: 1,
    byType: { DOCUMENT: 1, PRESENTATION: 0, SPREADSHEET: 0, IMAGE: 0, VIDEO: 1, AUDIO: 1, EXTERNAL_LINK: 0, INTERACTIVE: 0 },
    bySubject: [{ subjectId: subject.id, subjectName: 'First Subject', count: 2 }, { subjectId: 'missing-subject', subjectName: 'عام', count: 1 }],
    byGrade: [{ gradeLevelId: grade.id, gradeLevelName: 'First Grade', count: 2 }, { gradeLevelId: 'missing-grade', gradeLevelName: 'عام', count: 1 }],
  });
  assert.deepEqual(first, snapshot);
  first.subjectName = ''; first.gradeLevelName = '';
  assert.equal(db.getLibraryStats(org).bySubject[0].subjectName, 'Lookup Subject');
  assert.equal(db.getLibraryStats(org).byGrade[0].gradeLevelName, 'Lookup Grade');
});

it('empty library reads and summaries retain their complete zero-valued shape', () => {
  const { org } = fixture();
  assert.deepEqual(db.getLibraryResources(org), []);
  assert.deepEqual(db.getLibraryStats(org), {
    totalResources: 0, totalViews: 0, totalDownloads: 0, totalCompletions: 0,
    byType: { DOCUMENT: 0, PRESENTATION: 0, SPREADSHEET: 0, IMAGE: 0, VIDEO: 0, AUDIO: 0, EXTERNAL_LINK: 0, INTERACTIVE: 0 },
    bySubject: [], byGrade: [],
  });
});

it('library search continues propagating malformed stored-title errors rather than hiding them', () => {
  const { org, create } = fixture();
  const resource = create();
  resource.title = undefined as unknown as string;
  assert.throws(() => db.getLibraryResources(org, { search: 'anything' }), TypeError);
});
