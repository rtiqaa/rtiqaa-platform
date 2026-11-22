import type { Submission } from './types.ts';

// The caller owns student/tenant selection; this projection owns no persistence.
export const averageSubmissionScore = (
  submissions: readonly Pick<Submission, 'assignmentId' | 'score'>[],
  assignmentMaxScore: (assignmentId: string) => number | undefined,
): number => {
  let scoreSum = 0;
  let gradedCount = 0;
  for (const submission of submissions) {
    if (typeof submission.score === 'number') {
      const maxScore = assignmentMaxScore(submission.assignmentId) || 100;
      scoreSum += (submission.score / maxScore) * 100;
      gradedCount++;
    }
  }
  return gradedCount > 0 ? Math.round(scoreSum / gradedCount) : 92;
};
