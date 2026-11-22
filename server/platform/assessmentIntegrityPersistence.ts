import { db } from './db.ts';
import { getPostgresPool, withTenantClient } from '../../src/db/postgres.ts';

type AssessmentDependencyFilters = {
  academicYearId?: string;
  termId?: string;
  subjectId?: string;
  classroomId?: string;
};

type AssessmentLike = {
  academicYearId?: string;
  termId?: string;
  subjectId?: string;
  classroomId?: string;
};

const FILTER_FIELDS = ['academicYearId', 'termId', 'subjectId', 'classroomId'] as const;
const DATABASE_COLUMNS = {
  academicYearId: 'academic_year_id',
  termId: 'term_id',
  subjectId: 'subject_id',
  classroomId: 'classroom_id',
} as const;

const matchesAssessmentFilters = (
  assessment: AssessmentLike,
  filters: AssessmentDependencyFilters,
) => FILTER_FIELDS.every((field) => filters[field] === undefined || assessment[field] === filters[field]);

const memoryHasAssessmentDependency = (
  organizationId: string,
  filters: AssessmentDependencyFilters,
): boolean => db.getAssessments(organizationId).some((assessment) => matchesAssessmentFilters(assessment, filters));

const assessmentQuery = (filters: AssessmentDependencyFilters) => {
  const values: unknown[] = [];
  const clauses = ['organization_id = $1'];
  for (const field of FILTER_FIELDS) {
    const value = filters[field];
    if (value === undefined) continue;
    values.push(value);
    clauses.push(`${DATABASE_COLUMNS[field]} = $${values.length + 1}`);
  }
  return { clauses, values };
};

export const hasAssessmentDependency = (
  organizationId: string,
  filters: AssessmentDependencyFilters,
): Promise<boolean> => {
  if (!getPostgresPool()) {
    if (process.env.NODE_ENV === 'production') {
      return Promise.reject(new Error('PostgreSQL is required for assessment integrity checks in production.'));
    }
    return Promise.resolve(memoryHasAssessmentDependency(organizationId, filters));
  }

  return withTenantClient(organizationId, async (client) => {
    const { clauses, values: filterValues } = assessmentQuery(filters);
    const values: unknown[] = [organizationId, ...filterValues];
    const result = await client.query(
      `SELECT 1 FROM assessments WHERE ${clauses.join(' AND ')} LIMIT 1`,
      values,
    );
    return result.rowCount === 1;
  });
};
