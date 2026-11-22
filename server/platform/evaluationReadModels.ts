import type { Assessment, Assignment } from './types.ts';

// Inputs are selected and authorized by the owning data layer.
export const buildEvaluationItems = (assessments: readonly Assessment[], assignments: readonly Assignment[]) => {
  return [
    ...assessments.map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      maxScore: a.maxScore,
      weightPercentage: a.weightPercentage,
      dueDate: a.dueDate,
      isAssignment: false,
    })),
    ...assignments.map((asg) => ({
      id: asg.id,
      title: asg.title,
      category: 'ASSIGNMENT',
      maxScore: asg.maxScore || 100,
      weightPercentage: 0,
      dueDate: asg.dueDate,
      isAssignment: true,
    })),
  ];
};

const letterGradeThresholds = [
  [95, 'A+'], [90, 'A'], [85, 'B+'], [80, 'B'],
  [75, 'C+'], [70, 'C'], [60, 'D'],
] as const;

export const letterGradeForPercentage = (percentage: number): string => {
  const grade = letterGradeThresholds.find(([minimum]) => percentage >= minimum);
  if (grade) return grade[1];
  return percentage > 0 ? 'F' : 'N/A';
};
