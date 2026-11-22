/**
 * Default percentage thresholds for dashboard screening and visual cues.
 * These are not universal grading standards; institutions and curricula may need different policies.
 */
export const ACADEMIC_ANALYTICS_THRESHOLDS = {
  followUpAchievementBelowPercent: 70,
  followUpAttendanceBelowPercent: 85,
  highAverageAtOrAbovePercent: 80,
  moderateCourseAtOrAbovePercent: 65,
  topPerformerAtOrAbovePercent: 90,
} as const;
