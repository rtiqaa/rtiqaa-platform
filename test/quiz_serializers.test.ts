import assert from 'node:assert/strict';
import test from 'node:test';
import { toStudentAttempt, toStaffDraft, toStaffReview } from '../server/platform/quiz/serializers.ts';

const sentinel = 'PRIVATE_KEY_SENTINEL';
const quiz = {organizationId:'org',assessmentId:'a',publishedRevision:1,maxScore:10,deadline:null,courseId:'c',subjectId:'s',classroomId:'cl',termId:'t',academicYearId:'y',
  questions:[{id:'q',kind:'MCQ',position:0,prompt:'اختر',points:10,options:[{id:'a',text:'أ',rubric:sentinel},{id:'b',text:'ب'}],correctOptionId:'a',answer_key:sentinel}], rubric:sentinel};
const attempt = {id:'attempt',organizationId:'org',assessmentId:'a',studentId:'student',publishedRevision:1,status:'IN_PROGRESS',answerRevision:2,reviewRevision:0,startedAt:'2026-10-19T12:00:00.000Z',submittedAt:null,gradedAt:null,score:null,gradingSource:null,answer_key:sentinel} as const;
const answers = [{attemptId:'attempt',questionId:'q',value:'a',rubric:sentinel},{attemptId:'foreign',questionId:'q',value:'FOREIGN_ANSWER'}];

test('student detail is allowlisted, scoped to attempt and excludes keys even with poisoned author objects', () => {
  const dto = toStudentAttempt(quiz as any,attempt,answers);
  assert.deepEqual(dto.questions,[{id:'q',kind:'MCQ',position:0,prompt:'اختر',points:10,options:[{id:'a',text:'أ'},{id:'b',text:'ب'}]}]);
  assert.deepEqual(dto.answers,[{questionId:'q',value:'a'}]);
  assert.doesNotMatch(JSON.stringify(dto),/correctOptionId|correctAnswer|answer_key|rubric|PRIVATE_KEY_SENTINEL|FOREIGN_ANSWER|studentId|organizationId|reviewRevision/);
  assert.equal('result' in dto,false);
});

test('result appears only for a graded attempt and uses published maximum', () => {
  const graded = {...attempt,status:'GRADED' as const,score:10,gradedAt:'2026-10-19T12:01:00.000Z',gradingSource:'QUIZ_AUTO' as const};
  assert.deepEqual(toStudentAttempt(quiz as any,graded,answers).result,{score:10,maxScore:10,gradingSource:'QUIZ_AUTO',gradedAt:graded.gradedAt});
  assert.equal('result' in toStudentAttempt(quiz as any,{...graded,status:'NEEDS_REVIEW'},answers),false);
});

test('staff draft and review explicitly select supported fields', () => {
  const draft = toStaffDraft('a',2,1,false,quiz.questions as any);
  assert.equal((draft.questions[0] as any).correctOptionId,'a');
  assert.doesNotMatch(JSON.stringify(draft),/answer_key|rubric|PRIVATE_KEY_SENTINEL/);
  const review = toStaffReview(quiz as any,{...attempt,status:'NEEDS_REVIEW'},answers,'طالب',[],[]);
  assert.equal(review.studentId,'student');
  assert.equal(review.reviewRevision,0);
  assert.doesNotMatch(JSON.stringify(review),/PRIVATE_KEY_SENTINEL|FOREIGN_ANSWER|answer_key|rubric/);
});
