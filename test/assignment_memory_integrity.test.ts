import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { db } from '../server/platform/db.ts';
import { academicPersistence as academic } from '../server/platform/academicPersistence.ts';

const organizationId = 'org_horizon_001';
const otherOrganizationId = 'org_elite_002';
const studentId = 'usr_horizon_s_omar';
const assignmentInput = {
  organizationId, courseId: 'crs_horizon_math_10a', title: 'Synthetic assignment',
  description: 'Show your work', maxScore: 10, dueDate: '2026-12-01T12:00:00.000Z',
};
const submissionInput = { organizationId, assignmentId: 'synthetic-assignment', studentId, submissionText: 'First answer' };

beforeEach(() => { process.env.NODE_ENV = 'test'; db.resetData(); });

test('same-clock assignment creates retain every record and tenant owner', async (context) => {
  context.mock.method(Date, 'now', () => 1794528000000);
  const first = await academic.createAssignment(assignmentInput);
  const second = await academic.createAssignment({ ...assignmentInput, title: 'Second assignment' });
  const other = await academic.createAssignment({ ...assignmentInput, organizationId: otherOrganizationId });
  assert.equal(new Set([first.id, second.id, other.id]).size, 3);
  assert.deepEqual(await academic.getAssignmentById(first.id, organizationId), first);
  assert.deepEqual(await academic.getAssignmentById(second.id, organizationId), second);
  assert.deepEqual(await academic.getAssignmentById(other.id, otherOrganizationId), other);
  assert.ok(await academic.getAssignmentById(first.id, otherOrganizationId) === undefined);
});

test('same-clock submissions from different students and tenants never overwrite each other', async (context) => {
  context.mock.method(Date, 'now', () => 1794528000000);
  const first = await academic.submitAssignment(submissionInput);
  const second = await academic.submitAssignment({ ...submissionInput, studentId: 'synthetic-second-student' });
  const other = await academic.submitAssignment({ ...submissionInput, organizationId: otherOrganizationId });
  assert.equal(new Set([first.id, second.id, other.id]).size, 3);
  assert.equal((await academic.getSubmissionsByAssignment(submissionInput.assignmentId, organizationId)).length, 2);
  assert.deepEqual(await academic.getSubmissionByStudent(submissionInput.assignmentId, studentId, organizationId), first);
  assert.deepEqual(await academic.getSubmissionsByStudent(studentId, otherOrganizationId), [other]);
});

test('student submission input cannot create a score or teacher grading metadata', async () => {
  const submitted = await academic.submitAssignment({
    ...submissionInput, score: 10, teacherFeedback: 'Forged feedback', gradedAt: '2000-01-01T00:00:00.000Z',
  });
  assert.ok(submitted.score === undefined);
  assert.ok(submitted.teacherFeedback === undefined);
  assert.ok(submitted.gradedAt === undefined);
  const replacement = await academic.submitAssignment({ ...submissionInput, submissionText: 'Updated answer' });
  assert.equal(replacement.id, submitted.id);
  assert.equal(replacement.submissionText, 'Updated answer');
});

test('resubmission preserves identity, replaces text and clears an omitted file reference', async () => {
  const file = '/api/v1/storage/download-url/synthetic';
  const first = await academic.submitAssignment({ ...submissionInput, fileAttachmentUrl: file });
  assert.equal(db.hasSubmissionReferencingFile(file, organizationId), true);
  assert.equal(db.hasSubmissionReferencingFile(file, otherOrganizationId), false);
  const updated = await academic.submitAssignment({ ...submissionInput, submissionText: 'Replacement' });
  assert.equal(updated.id, first.id);
  assert.ok(updated.fileAttachmentUrl === undefined);
  assert.equal(db.hasSubmissionReferencingFile(file, organizationId), false);
  assert.deepEqual(await academic.getSubmissionsByAssignment(submissionInput.assignmentId, organizationId), [updated]);
});

test('a zero score is final for student resubmission and cannot be changed across tenants', async () => {
  const submitted = await academic.submitAssignment(submissionInput);
  assert.ok(await academic.gradeSubmission(submitted.id, otherOrganizationId, 10) === undefined);
  const graded = await academic.gradeSubmission(submitted.id, organizationId, 0, 'Review needed');
  assert.equal(graded?.score, 0);
  await assert.rejects(academic.submitAssignment({ ...submissionInput, submissionText: 'Overwrite attempt' }), /SUBMISSION_ALREADY_GRADED/);
  assert.deepEqual(await academic.getSubmissionByStudent(submissionInput.assignmentId, studentId, organizationId), graded);
  assert.ok(await academic.gradeSubmission('missing', organizationId, 10) === undefined);
});

test('assignment and submission repositories observe host reset and subsequent writes', async () => {
  const assignment = await academic.createAssignment(assignmentInput);
  const submission = await academic.submitAssignment({ ...submissionInput, assignmentId: assignment.id });
  db.resetData();
  assert.ok(await academic.getAssignmentById(assignment.id, organizationId) === undefined);
  assert.deepEqual(await academic.getSubmissionsByAssignment(assignment.id, organizationId), []);
  assert.ok(await academic.gradeSubmission(submission.id, organizationId, 10) === undefined);
  const replacement = await academic.createAssignment(assignmentInput);
  assert.deepEqual(db.getAssignmentById(replacement.id, organizationId), replacement);
});
