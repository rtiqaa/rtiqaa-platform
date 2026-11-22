import assert from 'node:assert/strict';
import { it } from 'node:test';
import { db } from '../server/platform/db.ts';
import { curriculumUnitFixture } from './helpers/curriculumUnitFixture.ts';

it('unit lifecycle preserves IDs, timestamps, read copies, live creation references and course title hydration', () => {
  const fixture = curriculumUnitFixture();
  const created = fixture.create('First Unit', 5);
  assert.match(created.id, /^unit_[a-f0-9]{16}$/);
  assert.equal(created.createdAt, created.updatedAt);
  assert.equal(created.courseTitle, 'Fixture Course');
  created.description = 'Changed through live creation reference';
  const read = db.getUnitById(created.id, fixture.org); assert.ok(read);
  assert.notStrictEqual(read, created);
  assert.equal(read.description, 'Changed through live creation reference');
  read.title = 'Read copy only';
  assert.equal(db.getUnitById(created.id, fixture.org)?.title, 'First Unit');
  const list = db.getUnitsByCourse(fixture.course.id, fixture.org);
  list[0].title = 'List copy only';
  assert.equal(db.getUnitById(created.id, fixture.org)?.title, 'First Unit');
  const updated = db.updateUnit(created.id, fixture.org, { title: 'Updated Unit', isPublished: true });
  assert.ok(updated); assert.notStrictEqual(updated, created);
  assert.equal(created.title, 'First Unit');
  assert.equal(updated.isPublished, true);
  assert.equal(updated.createdAt, created.createdAt);
  db.updateCourse(fixture.course.id, fixture.org, { title: 'Renamed Course' });
  assert.equal(db.getUnitById(created.id, fixture.org)?.courseTitle, 'Renamed Course');
  assert.equal(db.getUnitsByCourse(fixture.course.id, fixture.org)[0].courseTitle, 'Renamed Course');
});

it('unit operations deny foreign/missing targets without modifying either tenant', () => {
  const primaryFixture = curriculumUnitFixture(), foreignFixture = curriculumUnitFixture();
  const unit = primaryFixture.create('A Unit', 1), foreign = foreignFixture.create('B Unit', 1);
  const snapshot = db.getUnitsByCourse(primaryFixture.course.id, primaryFixture.org);
  assert.ok((db.getUnitById(unit.id, foreignFixture.org)) === undefined);
  assert.deepEqual(db.getUnitsByCourse(primaryFixture.course.id, foreignFixture.org), []);
  assert.ok((db.updateUnit(unit.id, foreignFixture.org, { title: 'Denied' })) === undefined);
  assert.equal(db.deleteUnit(unit.id, foreignFixture.org), false);
  assert.ok((db.updateUnit('missing', primaryFixture.org, {})) === undefined);
  assert.equal(db.deleteUnit('missing', primaryFixture.org), false);
  assert.ok((db.reorderUnits(primaryFixture.course.id, primaryFixture.org, [foreign.id])) === undefined);
  assert.deepEqual(db.getUnitsByCourse(primaryFixture.course.id, primaryFixture.org), snapshot);
  assert.equal(db.getUnitById(foreign.id, foreignFixture.org)?.title, 'B Unit');
});

it('unit reordering validates the entire permutation before writes and compacts order on success', () => {
  const fixture = curriculumUnitFixture();
  const one = fixture.create('One', 9), two = fixture.create('Two', 3), three = fixture.create('Three', 6);
  const before = db.getUnitsByCourse(fixture.course.id, fixture.org);
  for (const ids of [[one.id, one.id, three.id], [one.id], [one.id, two.id, 'missing']]) {
    assert.ok((db.reorderUnits(fixture.course.id, fixture.org, ids)) === undefined);
    assert.deepEqual(db.getUnitsByCourse(fixture.course.id, fixture.org), before);
  }
  assert.deepEqual(db.reorderUnits(fixture.course.id, fixture.org, [three.id, one.id, two.id])?.map(unit => [unit.id, unit.orderIndex]),
    [[three.id, 1], [one.id, 2], [two.id, 3]]);
});

it('unit deletion unlinks only same-tenant lessons/resources and reindexes remaining units', () => {
  const fixture = curriculumUnitFixture(), foreign = curriculumUnitFixture();
  const target = fixture.create('Delete Me', 2), remaining = fixture.create('Keep Me', 9);
  const lesson = db.createLesson({ organizationId: fixture.org, courseId: fixture.course.id, unitId: target.id,
    title: 'Linked Lesson', contentHtml: '<p>Synthetic</p>', orderIndex: 1, isPublished: true });
  const resource = db.createLibraryResource({ organizationId: fixture.org, courseId: fixture.course.id, unitId: target.id,
    title: 'Linked Resource', resourceType: 'DOCUMENT', format: 'pdf', uploadedBy: fixture.teacher.id, visibility: 'PUBLIC_SCHOOL', status: 'PUBLISHED' });
  const other = db.createLibraryResource({ organizationId: foreign.org, courseId: foreign.course.id, unitId: target.id,
    title: 'Foreign Resource', resourceType: 'DOCUMENT', format: 'pdf', uploadedBy: foreign.teacher.id, visibility: 'PUBLIC_SCHOOL', status: 'PUBLISHED' });
  assert.equal(db.deleteUnit(target.id, foreign.org), false);
  assert.equal(db.getLessonById(lesson.id, fixture.org)?.unitId, target.id);
  assert.equal(db.deleteUnit(target.id, fixture.org), true);
  assert.ok((db.getUnitById(target.id, fixture.org)) === undefined);
  const savedLesson = db.getLessonById(lesson.id, fixture.org); assert.ok(savedLesson);
  assert.ok((savedLesson.unitId) === undefined); assert.ok((savedLesson.unitTitle) === undefined);
  assert.equal(savedLesson.contentHtml, '<p>Synthetic</p>');
  const savedResource = db.getLibraryResourceById(resource.id, fixture.org); assert.ok(savedResource);
  assert.ok((savedResource.unitId) === undefined); assert.ok((savedResource.unitTitle) === undefined);
  assert.equal(resource.unitId, target.id, 'existing resource reference is not mutated during unlink');
  assert.equal(db.getLibraryResourceById(other.id, foreign.org)?.unitId, target.id);
  assert.equal(db.getUnitById(remaining.id, fixture.org)?.orderIndex, 1);
});

it('course deletion remains visible to unit operations through the original shared store', () => {
  const fixture = curriculumUnitFixture(); const unit = fixture.create('Course Unit', 1);
  assert.equal(db.deleteCourse(fixture.course.id, fixture.org), true);
  assert.ok((db.getUnitById(unit.id, fixture.org)) === undefined);
  assert.deepEqual(db.getUnitsByCourse(fixture.course.id, fixture.org), []);
});

it('existing missing-course and empty-reorder behavior remains unchanged', () => {
  const fixture = curriculumUnitFixture();
  const orphan = db.createUnit({ organizationId: fixture.org, courseId: 'missing-course', title: 'Orphan', orderIndex: 1, isPublished: false });
  assert.ok((orphan.courseTitle) === undefined);
  assert.equal(db.getUnitById(orphan.id, fixture.org)?.title, 'Orphan');
  assert.deepEqual(db.getUnitsByCourse('missing-course', fixture.org), []);
  assert.deepEqual(db.reorderUnits('missing-course', fixture.org, []), []);
});

it('reset preserves the existing unit-store lifecycle and uses newly seeded courses', () => {
  const fixture = curriculumUnitFixture(); const unit = fixture.create('Pre-reset Unit', 1);
  db.resetData();
  // Existing reset clears courses but does not clear curriculumUnits. Preserve it.
  assert.equal(db.getUnitById(unit.id, fixture.org)?.title, 'Pre-reset Unit');
  assert.ok((db.getUnitById(unit.id, fixture.org)?.courseTitle) === undefined);
  assert.deepEqual(db.getUnitsByCourse(fixture.course.id, fixture.org), []);
  assert.ok(db.getUnitsByCourse('crs_horizon_math_10a', 'org_horizon_001').length > 0);
});
