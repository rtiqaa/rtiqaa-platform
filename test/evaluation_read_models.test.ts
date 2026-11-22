import assert from 'node:assert/strict';
import { it } from 'node:test';
import { db } from '../server/platform/db.ts';

let next = 0;
const fixture = () => {
  const org = `evaluation-read-${++next}`;
  const student = db.createUser({ organizationId: org, email: `${org}@example.test`,
    fullName: 'Fixture Student', role: 'STUDENT', isActive: true });
  const course = db.createCourse({ organizationId: org, subjectId: 'subject', termId: 'term',
    classroomId: '', teacherId: 'fixture-teacher', title: 'Synthetic Course' });
  return { org, student, course };
};

it('both academic views preserve assessment-first order, metadata and distinct assignment defaults', async () => {
  const { org, student, course } = fixture();
  const assessment = await db.createAssessment({ organizationId: org, courseId: course.id,
    title: 'Synthetic Exam', category: 'EXAM', maxScore: 0, weightPercentage: 25, status: 'DRAFT', dueDate: '2099-01-01' });
  const assignment = db.createAssignment({ organizationId: org, courseId: course.id,
    title: 'Synthetic Assignment', description: 'Fixture', maxScore: 0, dueDate: '2099-01-02' });
  const matrix = db.getGradebookMatrix(course.id, org); assert.ok(matrix);
  assert.deepEqual(matrix.assessments, [
    { id: assessment.id, title: 'Synthetic Exam', category: 'EXAM', maxScore: 0, weightPercentage: 25, dueDate: '2099-01-01', isAssignment: false },
    { id: assignment.id, title: 'Synthetic Assignment', category: 'ASSIGNMENT', maxScore: 100, weightPercentage: 0, dueDate: '2099-01-02', isAssignment: true },
  ]);
  const performance = db.getStudentAcademicPerformance(student.id, org);
  assert.deepEqual(performance.courses[0].assessments.map(item => ({
    id: item.assessmentId, title: item.title, category: item.category, maxScore: item.maxScore,
    weightPercentage: item.weightPercentage, dueDate: item.dueDate, isAssignment: item.isAssignment,
  })), matrix.assessments);
  assert.strictEqual(performance.courses, performance.breakdown);
  assert.strictEqual(matrix.students, matrix.matrix);
  assert.ok((db.getGradebookMatrix(course.id, 'foreign-evaluation')) === undefined);
});

it('evaluation views retain zero scores, pending items and their current grade calculations', () => {
  const { org, student, course } = fixture();
  const assignment = db.createAssignment({ organizationId: org, courseId: course.id,
    title: 'Zero Score', description: 'Fixture', maxScore: 20, dueDate: '2099-01-01' });
  db.createAssignment({ organizationId: org, courseId: course.id,
    title: 'Pending', description: 'Fixture', maxScore: 100, dueDate: '2099-01-02' });
  const submission = db.submitAssignment({ organizationId: org, assignmentId: assignment.id, studentId: student.id,
    submissionText: 'Synthetic response' });
  assert.equal(db.getGradebookMatrix(course.id, org)?.students[0].scores[assignment.id].status, 'PENDING');
  const graded = db.gradeSubmission(submission.id, org, 0);
  assert.equal(graded?.score, 0);
  const matrix = db.getGradebookMatrix(course.id, org); assert.ok(matrix);
  assert.equal(matrix.students[0].scores[assignment.id].status, 'GRADED');
  assert.equal(matrix.students[0].totalMax, 20);
  assert.equal(matrix.students[0].percentage, 0);
  assert.equal(matrix.students[0].letterGrade, 'N/A');
  const performance = db.getStudentAcademicPerformance(student.id, org);
  assert.equal(performance.completedAssessmentsCount, 1);
  assert.equal(performance.pendingAssessmentsCount, 1);
  assert.equal(performance.letterGrade, 'N/A');
});

it('empty academic views preserve existing empty shapes and aliases', () => {
  const { org, student, course } = fixture();
  assert.deepEqual(db.getGradebookMatrix(course.id, org)?.assessments, []);
  const performance = db.getStudentAcademicPerformance(student.id, org);
  assert.equal(performance.totalAssessmentsCount, 0);
  assert.deepEqual(performance.courses[0].assessments, []);
  assert.equal(performance.overallGpaPercent, 0);
});

for (const [percentage, expected] of [[95, 'A+'], [94.99, 'A'], [90, 'A'], [85, 'B+'], [80, 'B'],
  [75, 'C+'], [70, 'C'], [60, 'D'], [59.99, 'F'], [0.01, 'F'], [0, 'N/A'], [-1, 'N/A'], [NaN, 'N/A']] as const) {
  it(`letter-grade projection preserves ${String(percentage)} -> ${expected}`, () => {
    assert.equal(db.computeLetterGrade(percentage), expected);
  });
}
