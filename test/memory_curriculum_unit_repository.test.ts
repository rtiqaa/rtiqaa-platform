import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MemoryCurriculumUnitRepository } from '../server/platform/memoryCurriculumUnitRepository.ts';
import type { CurriculumUnit } from '../server/platform/types.ts';

it('unit repository operates independently and observes host-owned store/course changes', () => {
  const units = new Map<string, CurriculumUnit>();
  const courses = new Map([['course', { organizationId: 'school', title: 'Original Course' }]]);
  const repository = new MemoryCurriculumUnitRepository({ units, getCourse: id => courses.get(id),
    newId: () => 'fixture-unit', detachLinks: () => { assert.fail('read-only repository operations must not detach links'); } });
  const created = repository.createUnit({ organizationId: 'school', courseId: 'course', title: 'Unit', orderIndex: 1, isPublished: true });
  assert.strictEqual(units.get(created.id), created);
  courses.set('course', { organizationId: 'school', title: 'Renamed Course' });
  assert.equal(repository.getUnitById(created.id, 'school')?.courseTitle, 'Renamed Course');
  units.clear();
  assert.ok(repository.getUnitById(created.id, 'school') === undefined);
  assert.deepEqual(repository.getUnitsByCourse('course', 'school'), []);
});

it('cleanup errors propagate before unit deletion or sibling reindexing', () => {
  const units = new Map<string, CurriculumUnit>();
  const failure = new Error('Synthetic host cleanup failure');
  let id = 0;
  const repository = new MemoryCurriculumUnitRepository({ units,
    getCourse: () => ({ organizationId: 'school', title: 'Course' }),
    newId: () => `fixture-${++id}`, detachLinks: () => { throw failure; } });
  const first = repository.createUnit({ organizationId: 'school', courseId: 'course', title: 'First', orderIndex: 3, isPublished: true });
  repository.createUnit({ organizationId: 'school', courseId: 'course', title: 'Second', orderIndex: 8, isPublished: false });
  const before = structuredClone([...units.entries()]);
  assert.equal(repository.deleteUnit(first.id, 'foreign-school'), false);
  assert.throws(() => repository.deleteUnit(first.id, 'school'), error => error === failure);
  assert.deepEqual([...units.entries()], before);
});
