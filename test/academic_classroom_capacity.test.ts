import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classroomCapacityDraft, parseClassroomCapacity,
} from '../src/platform/pages/academic/academicClassroomCapacity.ts';

it('does not invent a capacity while editing a classroom with none stored', () => {
  assert.equal(classroomCapacityDraft({}), '');
  assert.equal(parseClassroomCapacity('', true), undefined);
});

it('preserves a stored capacity and only suggests a default on creation', () => {
  assert.equal(classroomCapacityDraft({ capacity: 18 }), '18');
  assert.equal(classroomCapacityDraft(), '30');
  assert.equal(parseClassroomCapacity('18', false), 18);
});

it('rejects clearing a stored capacity and invalid numerical inputs', () => {
  for (const input of ['', '0', '-1', '1.5', 'Infinity', '2147483648']) {
    assert.equal(parseClassroomCapacity(input, false), null, input);
  }
});

it('preserves legacy null classroom capacity during name-only edits', () => {
  assert.equal(classroomCapacityDraft({ capacity: null }), '');
  assert.equal(parseClassroomCapacity('', true), undefined);
  assert.equal(parseClassroomCapacity('', false), null);
});
