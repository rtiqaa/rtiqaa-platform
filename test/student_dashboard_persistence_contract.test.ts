import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

describe('Student dashboard durable-data contract', () => {
  it('uses durable gradebook and submission sources when PostgreSQL is configured', () => {
    const source = fs.readFileSync(new URL('../server/platform/routes/dashboardRoutes.ts', import.meta.url), 'utf8');
    const start = source.indexOf('    // Student');
    const end = source.indexOf('// GET /api/v1/dashboard/organization');
    assert.notEqual(start, -1, 'student dashboard branch must exist');
    assert.notEqual(end, -1, 'dashboard organization route marker must exist');
    const studentBranch = source.slice(start, end);

    assert.match(studentBranch, /getPostgresPool\(\)/,
      'student dashboard must select the durable path when PostgreSQL is configured');
    assert.match(studentBranch, /gradebookPersistence\.getStudentPerformance\(/,
      'student dashboard must read academic performance from durable PostgreSQL gradebook persistence');
    assert.match(studentBranch, /academicPersistence\.getSubmissionsByStudent\(/,
      'student dashboard must read durable submission state before deciding whether work still needs action');
    assert.doesNotMatch(studentBranch, /db\.getAssessments\(/,
      'student dashboard must not assemble assessments from the legacy in-memory database');
    assert.doesNotMatch(studentBranch, /db\.getAssessmentGrades\(/,
      'student dashboard must not assemble assessment grades from the legacy in-memory database');
  });

  it('does not invent perfect attendance or a grade when the student has no recorded data', () => {
    const source = fs.readFileSync(new URL('../src/platform/pages/StudentDashboardPage.tsx', import.meta.url), 'utf8');

    assert.doesNotMatch(source, /attendanceRate[^\n]*:\s*100/,
      'missing attendance must not be displayed as 100%');
    assert.doesNotMatch(source, /letterGrade\s*\|\|\s*['"]A\+['"]/,
      'missing grades must not be displayed as A+');
    assert.match(source, /gradedEvaluationsCount/,
      'grade empty-state must depend on actually graded work, not merely submitted work');
    assert.match(source, /لا توجد سجلات حضور بعد/,
      'the UI must state explicitly when attendance has not been recorded');
    assert.match(source, /لا توجد درجات مرصودة بعد/,
      'the UI must state explicitly when grades have not been recorded');
  });

  it('only offers submission for assignment items and routes other evaluations to grades', () => {
    const source = fs.readFileSync(new URL('../src/platform/pages/StudentDashboardPage.tsx', import.meta.url), 'utf8');

    assert.match(source, /asg\.type\s*===\s*['"]ASSIGNMENT['"]/,
      'dashboard action must distinguish assignments from other evaluation types');
    assert.match(source, /onNavigate\(['"]assignments['"]\)/,
      'assignment items must navigate to assignment submission');
    assert.match(source, /onNavigate\(['"]gradebook['"]\)/,
      'non-assignment evaluation items must navigate to the student gradebook');
  });
});
