import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AcademicStudentEnrollmentsSection } from '../src/platform/pages/academic/AcademicStudentEnrollmentsSection.tsx';

it('renders the existing institution-scoped enrollment records unchanged', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicStudentEnrollmentsSection, {
    studentEnrollments: [{
      id: 'enrollment-1', organizationId: 'org-1', studentId: 'student-1',
      classroomId: 'class-1', academicYearId: 'year-1', updatedAt: '2026-10-02',
      studentName: 'Student One', studentEmail: 'student@example.test',
      studentIdNumber: 'S-100', gradeLevelName: 'Level A', classroomName: 'Section B',
      rollNumber: 'R-5', status: 'ACTIVE', enrolledAt: '2026-10-01',
    }],
    students: [], years: [], classrooms: [], onRefresh: async () => {},
  }));
  assert.match(html, /Student One/);
  assert.match(html, /S-100/);
  assert.match(html, /مقيد ونشط/);
  assert.match(html, /إلغاء القيد/);
});

it('blocks opening an incomplete enrollment form when there are no reference records', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicStudentEnrollmentsSection, {
    studentEnrollments: [], students: [], years: [], classrooms: [], onRefresh: async () => {},
  }));
  assert.match(html, /أضف طالبًا وسنة أكاديمية وشعبة أولًا/);
  assert.match(html, /disabled/);
});
