import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AcademicTeacherAssignmentsSection } from '../src/platform/pages/academic/AcademicTeacherAssignmentsSection.tsx';

const baseProps: Omit<React.ComponentProps<typeof AcademicTeacherAssignmentsSection>, 'teacherAssignments'> = {
  teachers: [{ id: 'teacher', fullName: 'Teacher One', email: 'teacher@example.test', role: 'TEACHER', isActive: true, createdAt: '2026-10-01' }],
  subjects: [],
  classrooms: [],
  courses: [],
  terms: [],
  onRefresh: async () => {},
};

it('renders teacher assignment status, role and official weekly hours without fabricated fallbacks', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicTeacherAssignmentsSection, {
    ...baseProps,
    teacherAssignments: [{
      id: 'assignment', teacherId: 'teacher', organizationId: 'org',
      subjectId: 'subject', classroomId: 'classroom', teacherName: 'Teacher One',
      teacherEmail: 'teacher@example.test', subjectName: 'Mathematics',
      classroomName: 'Section One', role: 'SUBSTITUTE',
      status: 'ACTIVE', weeklyHours: 6, createdAt: '', updatedAt: '',
    }],
  }));
  assert.match(html, /معلم بديل/);
  assert.match(html, /6 ساعات/);
  assert.match(html, /تعليق التكليف/);
});

it('requires both a course and a teacher before opening an assignment editor', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicTeacherAssignmentsSection, {
    ...baseProps, teacherAssignments: [],
  }));
  assert.match(html, /أضف معلمًا ومقررًا قبل التكليف/);
  assert.match(html, /disabled/);
});
