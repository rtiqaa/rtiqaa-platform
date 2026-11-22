import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { db } from '../server/platform/db.ts';
import { academicPersistence as academic } from '../server/platform/academicPersistence.ts';

const organizationA = 'org_horizon_001';
const organizationB = 'org_elite_002';
const dates = { startDate: '2026-09-01', endDate: '2027-06-30' };
const entities = [
  { name: 'year', create: (organizationId: string) => academic.createAcademicYear({ organizationId, name: 'Year', ...dates }), get: academic.getAcademicYearById.bind(academic), update: academic.updateAcademicYear.bind(academic), remove: academic.deleteAcademicYear.bind(academic) },
  { name: 'term', create: async (organizationId: string) => { const year = await academic.createAcademicYear({ organizationId, name: 'Term parent year', ...dates }); return academic.createTerm({ organizationId, academicYearId: year.id, name: 'Term', ...dates }); }, get: academic.getTermById.bind(academic), update: academic.updateTerm.bind(academic), remove: academic.deleteTerm.bind(academic) },
  { name: 'grade', create: (organizationId: string) => academic.createGradeLevel({ organizationId, name: 'Grade', sequenceOrder: 7 }), get: academic.getGradeLevelById.bind(academic), update: academic.updateGradeLevel.bind(academic), remove: academic.deleteGradeLevel.bind(academic) },
  { name: 'classroom', create: (organizationId: string) => academic.createClassroom({ organizationId, gradeLevelId: 'grade_horizon_10', name: 'Classroom', capacity: 30 }), get: academic.getClassroomById.bind(academic), update: academic.updateClassroom.bind(academic), remove: academic.deleteClassroom.bind(academic) },
  { name: 'subject', create: (organizationId: string) => academic.createSubject({ organizationId, name: 'Subject', code: 'SYNTHETIC', color: '#123456', description: 'Retain me' }), get: academic.getSubjectById.bind(academic), update: academic.updateSubject.bind(academic), remove: academic.deleteSubject.bind(academic) },
];

beforeEach(() => { process.env.NODE_ENV = 'test'; db.resetData(); });

for (const entity of entities) {
  test(`${entity.name}: same-clock creation preserves every record across tenants`, async (context) => {
    context.mock.method(Date, 'now', () => 1794484800000);
    const first = await entity.create(organizationA);
    const second = await entity.create(organizationA);
    const other = await entity.create(organizationB);
    assert.equal(new Set([first.id, second.id, other.id]).size, 3);
    assert.deepEqual(await entity.get(first.id, organizationA), first);
    assert.deepEqual(await entity.get(second.id, organizationA), second);
    assert.deepEqual(await entity.get(other.id, organizationB), other);
  });

  test(`${entity.name}: undefined patch fields preserve stored values`, async () => {
    const original = await entity.create(organizationA);
    assert.deepEqual(await entity.update(original.id, organizationA, { name: undefined }), original);
  });

  test(`${entity.name}: a patch cannot replace identity or transfer tenant ownership`, async () => {
    const original = await entity.create(organizationA);
    const updated = await entity.update(original.id, organizationA, { id: 'forged', organizationId: organizationB, name: 'Renamed' });
    assert.deepEqual(updated, { ...original, name: 'Renamed' });
    assert.equal(await entity.get(original.id, organizationB), undefined);
    assert.equal(await entity.get('forged', organizationA), undefined);
  });

  test(`${entity.name}: cross-tenant mutation and missing IDs have no side effects`, async () => {
    const original = await entity.create(organizationA);
    assert.equal(await entity.update(original.id, organizationB, { name: 'Forbidden' }), undefined);
    assert.equal(await entity.remove(original.id, organizationB), false);
    assert.equal(await entity.update('missing', organizationA, { name: 'Missing' }), undefined);
    assert.equal(await entity.remove('missing', organizationA), false);
    assert.deepEqual(await entity.get(original.id, organizationA), original);
    assert.equal(await entity.remove(original.id, organizationA), true);
    assert.equal(await entity.get(original.id, organizationA), undefined);
  });
}

test('academic patches retain explicit false, zero and empty optional text', async () => {
  const year = await academic.createAcademicYear({ organizationId: organizationA, name: 'Year', ...dates, isCurrent: true });
  assert.equal((await academic.updateAcademicYear(year.id, organizationA, { isCurrent: false }))?.isCurrent, false);
  const grade = await academic.createGradeLevel({ organizationId: organizationA, name: 'Grade', sequenceOrder: 7 });
  assert.equal((await academic.updateGradeLevel(grade.id, organizationA, { sequenceOrder: 0 }))?.sequenceOrder, 0);
  const subject = await academic.createSubject({ organizationId: organizationA, name: 'Subject', code: 'A', color: '#123456', description: 'Original' });
  assert.equal((await academic.updateSubject(subject.id, organizationA, { description: '' }))?.description, '');
});

test('current-year switches preserve other organizations and missing updates preserve current selection', async () => {
  const other = await academic.createAcademicYear({ organizationId: organizationB, name: 'Other', ...dates, isCurrent: true });
  const first = await academic.createAcademicYear({ organizationId: organizationA, name: 'First', ...dates, isCurrent: true });
  const second = await academic.createAcademicYear({ organizationId: organizationA, name: 'Second', ...dates, isCurrent: true });
  assert.equal((await academic.getAcademicYearById(first.id, organizationA))?.isCurrent, false);
  assert.equal(await academic.updateAcademicYear('missing', organizationA, { isCurrent: true }), undefined);
  assert.equal((await academic.getAcademicYearById(second.id, organizationA))?.isCurrent, true);
  assert.equal((await academic.getAcademicYearById(other.id, organizationB))?.isCurrent, true);
});

for (const entity of entities.slice(0, 2)) {
  test(`${entity.name}: selecting a current record by update stays tenant-scoped`, async () => {
    const first = await entity.create(organizationA);
    const second = await entity.create(organizationA);
    const other = await entity.create(organizationB);
    // The calendar entities share the current-selection contract.
    const update = entity.name === 'year'
      ? academic.updateAcademicYear.bind(academic)
      : academic.updateTerm.bind(academic);
    const read = entity.name === 'year'
      ? academic.getAcademicYearById.bind(academic)
      : academic.getTermById.bind(academic);
    await update(other.id, organizationB, { isCurrent: true });
    await update(first.id, organizationA, { isCurrent: true });
    await update(second.id, organizationA, { isCurrent: true });
    assert.equal((await read(first.id, organizationA))?.isCurrent, false);
    assert.equal((await read(second.id, organizationA))?.isCurrent, true);
    assert.equal(await update('missing', organizationA, { isCurrent: true }), undefined);
    assert.equal(await update(other.id, organizationA, { isCurrent: true }), undefined);
    assert.equal((await read(second.id, organizationA))?.isCurrent, true);
    assert.equal((await read(other.id, organizationB))?.isCurrent, true);
  });
}

test('memory academic repository continues to use the database-owned Maps after reset', async () => {
  const created = await academic.createAcademicYear({ organizationId: organizationA, name: 'Temporary', ...dates });
  db.resetData();
  assert.equal(await academic.getAcademicYearById(created.id, organizationA), undefined);
  const seeded = await academic.getAcademicYears(organizationA);
  assert.ok(seeded.length > 0);
  assert.deepEqual(seeded, db.getAcademicYears(organizationA));
  const afterReset = await academic.createAcademicYear({ organizationId: organizationA, name: 'After reset', ...dates });
  assert.deepEqual(db.getAcademicYearById(afterReset.id, organizationA), afterReset);
});
