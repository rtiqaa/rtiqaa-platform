import crypto from 'node:crypto';
import { db } from './db.ts';
import { getPostgresPool, withTenantClient } from '../../src/db/postgres.ts';
import type {
  CurriculumUnit,
  LibraryResource,
  LibraryResourceStatus,
  LibraryResourceType,
  LibraryResourceVisibility,
  LibraryStats,
  ResourceActivity,
  ResourceActivityAction,
  StorageObjectMetadata,
} from './types.ts';

export interface LibraryResourceFilter {
  subjectId?: string;
  gradeLevelId?: string;
  termId?: string;
  courseId?: string;
  unitId?: string;
  lessonId?: string;
  resourceType?: LibraryResourceType;
  status?: LibraryResourceStatus;
  visibility?: LibraryResourceVisibility;
  search?: string;
  role?: string;
  userId?: string;
  enrolledCourseIds?: string[];
  enrolledGradeLevelIds?: string[];
  courseGradePairs?: Array<[string, string]>;
  hasActiveEnrollment?: boolean;
  mine?: boolean;
}

export type LibraryResourceInput = Omit<
  LibraryResource,
  | 'id'
  | 'subjectName'
  | 'gradeLevelName'
  | 'courseTitle'
  | 'unitTitle'
  | 'lessonTitle'
  | 'viewCount'
  | 'downloadCount'
  | 'completionCount'
  | 'createdAt'
  | 'updatedAt'
> & {
  tags?: string[];
  aiSearchable?: boolean;
};

export type LibraryResourceActivityInput = Omit<ResourceActivity, 'id' | 'timestamp'>;

export interface LibraryResourceReferences {
  subjectId?: string;
  gradeLevelId?: string;
  courseId?: string;
  unitId?: string;
  lessonId?: string;
  storageObjectId?: string;
  uploadedBy?: string;
  currentResourceId?: string;
}

export interface LibraryQueryResult {
  rows: Array<Record<string, unknown>>;
}

export interface LibraryQueryable {
  query(text: string, values?: unknown[]): Promise<LibraryQueryResult>;
}

export type TenantTransaction = <T>(
  organizationId: string,
  callback: (client: LibraryQueryable) => Promise<T>,
) => Promise<T>;

const RESOURCE_SELECT = `
  SELECT r.*,
    s.name AS subject_name,
    g.name AS grade_level_name,
    c.title AS course_title,
    u.title AS unit_title,
    l.title AS lesson_title
  FROM library_resources r
  LEFT JOIN subjects s ON s.id = r.subject_id AND s.organization_id = r.organization_id
  LEFT JOIN grade_levels g ON g.id = r.grade_level_id AND g.organization_id = r.organization_id
  LEFT JOIN courses c ON c.id = r.course_id AND c.organization_id = r.organization_id
  LEFT JOIN curriculum_units u ON u.id = r.unit_id AND u.organization_id = r.organization_id
  LEFT JOIN lessons l ON l.id = r.lesson_id AND l.organization_id = r.organization_id
`;

function optionalString(value: unknown): string | undefined {
  return value === null || value === undefined ? undefined : String(value);
}

function timestamp(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  }
  return [];
}

function resourceFromRow(row: Record<string, unknown>): LibraryResource {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    title: String(row.title),
    description: optionalString(row.description),
    resourceType: String(row.resource_type) as LibraryResourceType,
    format: String(row.format),
    subjectId: optionalString(row.subject_id),
    subjectName: optionalString(row.subject_name),
    gradeLevelId: optionalString(row.grade_level_id),
    gradeLevelName: optionalString(row.grade_level_name),
    courseId: optionalString(row.course_id),
    courseTitle: optionalString(row.course_title),
    unitId: optionalString(row.unit_id),
    unitTitle: optionalString(row.unit_title),
    lessonId: optionalString(row.lesson_id),
    lessonTitle: optionalString(row.lesson_title),
    storageObjectId: optionalString(row.storage_object_id),
    externalUrl: optionalString(row.external_url),
    fileSize: Number(row.file_size ?? 0),
    fileType: optionalString(row.file_type),
    tags: stringArray(row.tags),
    uploadedBy: String(row.uploaded_by),
    authorName: optionalString(row.author_name),
    visibility: String(row.visibility) as LibraryResourceVisibility,
    status: String(row.status) as LibraryResourceStatus,
    viewCount: Number(row.view_count ?? 0),
    downloadCount: Number(row.download_count ?? 0),
    completionCount: Number(row.completion_count ?? 0),
    aiSearchable: Boolean(row.ai_searchable),
    aiSummary: optionalString(row.ai_summary),
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
  };
}

function unitFromRow(row: Record<string, unknown>): CurriculumUnit {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    courseId: String(row.course_id),
    courseTitle: optionalString(row.course_title),
    title: String(row.title),
    description: optionalString(row.description),
    orderIndex: Number(row.order_index),
    isPublished: Boolean(row.is_published),
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
  };
}

function activityFromRow(row: Record<string, unknown>): ResourceActivity {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    resourceId: String(row.resource_id),
    userId: String(row.user_id),
    userRole: String(row.user_role) as ResourceActivity['userRole'],
    action: String(row.action) as ResourceActivityAction,
    courseId: optionalString(row.course_id),
    lessonId: optionalString(row.lesson_id),
    timestamp: timestamp(row.timestamp),
  };
}

const matchesOptional = (expected: string | undefined, actual: string | undefined): boolean =>
  !expected || expected === actual;

const postgresStorageReferenceValid = (
  object: Record<string, unknown> | undefined,
  references: LibraryResourceReferences,
): boolean => {
  if (!object) return false;
  if (object.status !== 'UPLOADED' || object.resource_type !== 'curriculum_document') return false;
  return !references.uploadedBy || object.uploaded_by === references.uploadedBy;
};

const validateUnitReference = async (
  client: LibraryQueryable,
  organizationId: string,
  references: LibraryResourceReferences,
): Promise<{ valid: boolean; courseId?: string }> => {
  if (!references.unitId) return { valid: true, courseId: references.courseId };
  const unit = await client.query(
    'SELECT course_id FROM curriculum_units WHERE id = $1 AND organization_id = $2',
    [references.unitId, organizationId],
  );
  if (!unit.rows[0]) return { valid: false };
  const courseId = String(unit.rows[0].course_id);
  return { valid: matchesOptional(references.courseId, courseId), courseId };
};

const validateLessonReference = async (
  client: LibraryQueryable,
  organizationId: string,
  references: LibraryResourceReferences,
  relatedCourseId: string | undefined,
): Promise<boolean> => {
  if (!references.lessonId) return true;
  const lesson = await client.query(
    'SELECT course_id, unit_id FROM lessons WHERE id = $1 AND organization_id = $2',
    [references.lessonId, organizationId],
  );
  if (!lesson.rows[0]) return false;
  return matchesOptional(relatedCourseId, String(lesson.rows[0].course_id))
    && matchesOptional(references.unitId, String(lesson.rows[0].unit_id ?? ''));
};

const validateAcademicReferences = async (
  client: LibraryQueryable,
  organizationId: string,
  references: LibraryResourceReferences,
): Promise<boolean> => {
  const unit = await validateUnitReference(client, organizationId, references);
  if (!unit.valid) return false;
  return validateLessonReference(client, organizationId, references, unit.courseId);
};

const validateStorageReference = async (
  client: LibraryQueryable,
  organizationId: string,
  references: LibraryResourceReferences,
): Promise<boolean> => {
  if (!references.storageObjectId) return true;
  const storage = await client.query(
    `SELECT uploaded_by, status, resource_type
     FROM storage_objects
     WHERE id = $1 AND organization_id = $2`,
    [references.storageObjectId, organizationId],
  );
  const object = storage.rows[0];
  if (!postgresStorageReferenceValid(object, references)) return false;
  const linked = await client.query(
    `SELECT 1 FROM library_resources
     WHERE organization_id = $1 AND storage_object_id = $2
       AND id <> COALESCE($3, '') LIMIT 1`,
    [organizationId, references.storageObjectId, references.currentResourceId ?? null],
  );
  return linked.rows.length === 0;
};

const addStudentVisibilityFilter = (filter: LibraryResourceFilter, values: unknown[], conditions: string[]) => {
  if (filter.hasActiveEnrollment === false) {
    conditions.push('FALSE');
    return;
  }
  values.push(filter.enrolledCourseIds ?? []);
  const courseParam = `$${values.length}::varchar[]`;
  if (filter.enrolledGradeLevelIds && filter.enrolledGradeLevelIds.length > 0) {
    values.push(filter.enrolledGradeLevelIds);
    const gradeParam = `$${values.length}::varchar[]`;
    conditions.push(
      `r.status = 'PUBLISHED' AND (
        (r.visibility = 'PUBLIC_SCHOOL' AND (r.course_id IS NULL OR r.course_id = ANY(${courseParam})) AND (r.grade_level_id IS NULL OR r.grade_level_id = ANY(${gradeParam})))
        OR (r.visibility = 'COURSE_STUDENTS' AND r.course_id = ANY(${courseParam}))
      )`,
    );
  } else {
    conditions.push(
      `r.status = 'PUBLISHED' AND (
        (r.visibility = 'PUBLIC_SCHOOL' AND (r.course_id IS NULL OR r.course_id = ANY(${courseParam})))
        OR (r.visibility = 'COURSE_STUDENTS' AND r.course_id = ANY(${courseParam}))
      )`,
    );
  }
};

// Bind each allowed course to its own grade instead of combining independent lists.
const addPairedCourseGradeFilter = (filter: LibraryResourceFilter, values: unknown[], conditions: string[]) => {
  if (!filter.courseGradePairs) return;
  values.push(JSON.stringify(filter.courseGradePairs));
  const pairs = `$${values.length}::jsonb`;
  conditions.push(`(
    r.visibility <> 'PUBLIC_SCHOOL' OR r.course_id IS NULL OR r.grade_level_id IS NULL OR
    EXISTS (
      SELECT 1 FROM jsonb_array_elements(${pairs}) AS authorized(pair)
      WHERE authorized.pair->>0 = r.course_id AND authorized.pair->>1 = r.grade_level_id
    )
  )`);
};

const addMineFilter = (
  filter: LibraryResourceFilter,
  conditions: string[],
  add: (column: string, value: unknown) => void,
) => {
  if (filter.userId) add('uploaded_by', filter.userId);
  else conditions.push('FALSE');
};

const addRoleVisibilityFilter = (filter: LibraryResourceFilter, values: unknown[], conditions: string[]) => {
  if (filter.role === 'STUDENT' || filter.role === 'PARENT') {
    addStudentVisibilityFilter(filter, values, conditions);
    addPairedCourseGradeFilter(filter, values, conditions);
  } else if (filter.role === 'TEACHER') {
    values.push(filter.userId ?? '');
    conditions.push(`(r.visibility <> 'PRIVATE' OR r.uploaded_by = $${values.length})`);
  }
};

const addVisibilityFilter = (
  filter: LibraryResourceFilter,
  values: unknown[],
  conditions: string[],
  add: (column: string, value: unknown) => void,
) => {
  if (filter.mine) {
    addMineFilter(filter, conditions, add);
  } else {
    addRoleVisibilityFilter(filter, values, conditions);
  }
};

const buildResourceFilter = (
  filter: LibraryResourceFilter,
  values: unknown[],
): string[] => {
  const conditions: string[] = [];
  const add = (column: string, value: unknown) => {
    if (typeof value !== 'string' || value.length === 0) return;
    values.push(value);
    conditions.push(`r.${column} = $${values.length}`);
  };

  add('subject_id', filter.subjectId);
  add('grade_level_id', filter.gradeLevelId);
  if (filter.termId) {
    values.push(filter.termId);
    conditions.push(
      `EXISTS (
        SELECT 1 FROM courses term_course
        WHERE term_course.id = r.course_id
          AND term_course.organization_id = r.organization_id
          AND term_course.term_id = $${values.length}
      )`,
    );
  }
  add('course_id', filter.courseId);
  add('unit_id', filter.unitId);
  add('lesson_id', filter.lessonId);
  add('resource_type', filter.resourceType);
  add('status', filter.status);
  add('visibility', filter.visibility);

  addVisibilityFilter(filter, values, conditions, add);

  if (filter.search?.trim()) {
    values.push(`%${filter.search.trim()}%`);
    const placeholder = `$${values.length}`;
    conditions.push(
      `(r.title ILIKE ${placeholder} OR r.description ILIKE ${placeholder}
        OR r.author_name ILIKE ${placeholder} OR r.tags::text ILIKE ${placeholder})`,
    );
  }
  return conditions;
};

export class PostgresLibraryRepository {
  constructor(private readonly transaction: TenantTransaction = withTenantClient) {}

  private getByIdWithClient(
    client: LibraryQueryable,
    id: string,
    organizationId: string,
  ): Promise<LibraryQueryResult> {
    return client.query(
      `${RESOURCE_SELECT} WHERE r.id = $1 AND r.organization_id = $2`,
      [id, organizationId],
    );
  }

  private async lockAndValidateStorageObject(
    client: LibraryQueryable,
    organizationId: string,
    storageObjectId: string,
    uploadedBy: string,
    currentResourceId?: string,
  ): Promise<void> {
    const storage = await client.query(
      `SELECT uploaded_by, status, resource_type
       FROM storage_objects
       WHERE id = $1 AND organization_id = $2
       FOR UPDATE`,
      [storageObjectId, organizationId],
    );
    const object = storage.rows[0];
    if (
      !object ||
      object.status !== 'UPLOADED' ||
      object.resource_type !== 'curriculum_document' ||
      object.uploaded_by !== uploadedBy
    ) {
      throw new Error('LIBRARY_STORAGE_OBJECT_INVALID');
    }
    const linked = await client.query(
      `SELECT 1 FROM library_resources
       WHERE organization_id = $1 AND storage_object_id = $2
         AND id <> COALESCE($3, '') LIMIT 1`,
      [organizationId, storageObjectId, currentResourceId ?? null],
    );
    if (linked.rows.length > 0) throw new Error('LIBRARY_STORAGE_OBJECT_IN_USE');
  }

  async listUnits(organizationId: string, courseId?: string): Promise<CurriculumUnit[]> {
    return this.transaction(organizationId, async (client) => {
      const values: unknown[] = [organizationId];
      const courseFilter = courseId ? ' AND u.course_id = $2' : '';
      if (courseId) values.push(courseId);
      const result = await client.query(
        `SELECT u.*, c.title AS course_title
         FROM curriculum_units u
         JOIN courses c ON c.id = u.course_id AND c.organization_id = u.organization_id
         WHERE u.organization_id = $1${courseFilter}
         ORDER BY u.course_id, u.order_index, u.created_at, u.id`,
        values,
      );
      return result.rows.map(unitFromRow);
    });
  }

  async getUnit(id: string, organizationId: string): Promise<CurriculumUnit | undefined> {
    return this.transaction(organizationId, async (client) => {
      const result = await client.query(
        `SELECT u.*, c.title AS course_title
         FROM curriculum_units u
         JOIN courses c ON c.id = u.course_id AND c.organization_id = u.organization_id
         WHERE u.id = $1 AND u.organization_id = $2`,
        [id, organizationId],
      );
      return result.rows[0] ? unitFromRow(result.rows[0]) : undefined;
    });
  }

  async createUnit(
    data: Omit<CurriculumUnit, 'id' | 'courseTitle' | 'createdAt' | 'updatedAt'>,
  ): Promise<CurriculumUnit> {
    return this.transaction(data.organizationId, async (client) => {
      const result = await client.query(
        `INSERT INTO curriculum_units
          (id, organization_id, course_id, title, description, order_index, is_published)
         SELECT $1::varchar, $2::varchar, c.id, $4::varchar, $5::text, $6::integer, $7::boolean
         FROM courses c
         WHERE c.id = $3 AND c.organization_id = $2
         RETURNING id`,
        [
          `unit_${crypto.randomUUID().replace(/-/g, '')}`,
          data.organizationId,
          data.courseId,
          data.title,
          data.description ?? null,
          data.orderIndex,
          data.isPublished,
        ],
      );
      if (!result.rows[0]) throw new Error('LIBRARY_COURSE_NOT_FOUND');
      const unitId = String(result.rows[0].id);
      const created = await client.query(
        `SELECT u.*, c.title AS course_title
         FROM curriculum_units u
         JOIN courses c ON c.id = u.course_id AND c.organization_id = u.organization_id
         WHERE u.id = $1 AND u.organization_id = $2`,
        [unitId, data.organizationId],
      );
      return unitFromRow(created.rows[0]);
    });
  }

  async updateUnit(
    id: string,
    organizationId: string,
    updates: Pick<Partial<CurriculumUnit>, 'title' | 'description' | 'orderIndex' | 'isPublished'>,
  ): Promise<CurriculumUnit | undefined> {
    const columns: Record<string, string> = {
      title: 'title',
      description: 'description',
      orderIndex: 'order_index',
      isPublished: 'is_published',
    };
    const values: unknown[] = [id, organizationId];
    const assignments: string[] = [];
    for (const [key, value] of Object.entries(updates)) {
      if (value === undefined || !columns[key]) continue;
      values.push(value);
      assignments.push(`${columns[key]} = $${values.length}`);
    }
    if (assignments.length === 0) return this.getUnit(id, organizationId);
    assignments.push('updated_at = CURRENT_TIMESTAMP');
    return this.transaction(organizationId, async (client) => {
      const result = await client.query(
        `UPDATE curriculum_units u
         SET ${assignments.join(', ')}
         WHERE u.id = $1 AND u.organization_id = $2
           AND EXISTS (
             SELECT 1 FROM courses c
             WHERE c.id = u.course_id AND c.organization_id = u.organization_id
           )
         RETURNING u.*`,
        values,
      );
      if (!result.rows[0]) return undefined;
      const course = await client.query(
        'SELECT title FROM courses WHERE id = $1 AND organization_id = $2',
        [result.rows[0].course_id, organizationId],
      );
      return unitFromRow({ ...result.rows[0], course_title: course.rows[0]?.title });
    });
  }

  async deleteUnit(id: string, organizationId: string): Promise<boolean> {
    return this.transaction(organizationId, async (client) => {
      const target = await client.query(
        'SELECT course_id FROM curriculum_units WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [id, organizationId],
      );
      if (!target.rows[0]) return false;
      const courseId = String(target.rows[0].course_id);
      await client.query(
        'DELETE FROM curriculum_units WHERE id = $1 AND organization_id = $2',
        [id, organizationId],
      );
      await client.query(
        `UPDATE curriculum_units AS u SET order_index = requested.position
         FROM (
           SELECT id, row_number() OVER (ORDER BY order_index, created_at, id)::integer AS position
           FROM curriculum_units WHERE organization_id = $1 AND course_id = $2
         ) requested
         WHERE u.id = requested.id AND u.organization_id = $1`,
        [organizationId, courseId],
      );
      return true;
    });
  }

  async reorderUnits(
    courseId: string,
    organizationId: string,
    unitIds: string[],
  ): Promise<CurriculumUnit[] | undefined> {
    if (new Set(unitIds).size !== unitIds.length) return undefined;
    return this.transaction(organizationId, async (client) => {
      await client.query(
        'SELECT id FROM courses WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [courseId, organizationId],
      );
      const current = await client.query(
        'SELECT id FROM curriculum_units WHERE organization_id = $1 AND course_id = $2 ORDER BY order_index, created_at, id FOR UPDATE',
        [organizationId, courseId],
      );
      const actualIds = current.rows.map((row) => String(row.id));
      if (
        actualIds.length !== unitIds.length ||
        !unitIds.every((id) => actualIds.includes(id))
      ) {
        return undefined;
      }
      await client.query(
        `UPDATE curriculum_units AS u SET order_index = requested.position::integer, updated_at = CURRENT_TIMESTAMP
         FROM unnest($3::varchar[]) WITH ORDINALITY AS requested(id, position)
         WHERE u.organization_id = $1 AND u.course_id = $2 AND u.id = requested.id`,
        [organizationId, courseId, unitIds],
      );
      const updated = await client.query(
        `SELECT u.*, c.title AS course_title
         FROM curriculum_units u
         JOIN courses c ON c.id = u.course_id AND c.organization_id = u.organization_id
         WHERE u.organization_id = $1 AND u.course_id = $2
         ORDER BY u.order_index, u.created_at, u.id`,
        [organizationId, courseId],
      );
      return updated.rows.map(unitFromRow);
    });
  }

  async getLessonCourseId(lessonId: string, organizationId: string): Promise<string | undefined> {
    return this.transaction(organizationId, async (client) => {
      const result = await client.query(
        'SELECT course_id FROM lessons WHERE id = $1 AND organization_id = $2',
        [lessonId, organizationId],
      );
      return result.rows[0]?.course_id ? String(result.rows[0].course_id) : undefined;
    });
  }

  async validateReferences(
    organizationId: string,
    references: LibraryResourceReferences,
  ): Promise<boolean> {
    return await this.transaction(organizationId, async (client) => {
      const exists = async (table: string, id: string | undefined) => {
        if (!id) return true;
        const result = await client.query(
          `SELECT 1 FROM ${table} WHERE id = $1 AND organization_id = $2 LIMIT 1`,
          [id, organizationId],
        );
        return result.rows.length > 0;
      };

      if (!(await exists('subjects', references.subjectId))) return false;
      if (!(await exists('grade_levels', references.gradeLevelId))) return false;
      if (!(await exists('courses', references.courseId))) return false;

      if (!(await validateAcademicReferences(client, organizationId, references))) return false;
      return validateStorageReference(client, organizationId, references);
    });
  }

  async listResources(
    organizationId: string,
    filter: LibraryResourceFilter = {},
  ): Promise<LibraryResource[]> {
    return this.transaction(organizationId, async (client) => {
      const values: unknown[] = [organizationId];
      const conditions = ['r.organization_id = $1', ...buildResourceFilter(filter, values)];
      const result = await client.query(
        `${RESOURCE_SELECT}
         WHERE ${conditions.join(' AND ')}
         ORDER BY r.created_at DESC, r.id`,
        values,
      );
      return result.rows.map(resourceFromRow);
    });
  }

  async getResource(id: string, organizationId: string): Promise<LibraryResource | undefined> {
    return this.transaction(organizationId, async (client) => {
      const result = await this.getByIdWithClient(client, id, organizationId);
      return result.rows[0] ? resourceFromRow(result.rows[0]) : undefined;
    });
  }

  async getResourceByStorageObjectId(
    storageObjectId: string,
    organizationId: string,
  ): Promise<LibraryResource | undefined> {
    return this.transaction(organizationId, async (client) => {
      const result = await client.query(
        `${RESOURCE_SELECT}
         WHERE r.storage_object_id = $1 AND r.organization_id = $2`,
        [storageObjectId, organizationId],
      );
      return result.rows[0] ? resourceFromRow(result.rows[0]) : undefined;
    });
  }

  private async insertResource(client: LibraryQueryable, data: LibraryResourceInput): Promise<LibraryResource> {
    if (data.storageObjectId) {
      await this.lockAndValidateStorageObject(
        client,
        data.organizationId,
        data.storageObjectId,
        data.uploadedBy,
      );
    }
    const result = await client.query(
      `INSERT INTO library_resources (
        id, organization_id, title, description, resource_type, format, subject_id, grade_level_id,
        course_id, unit_id, lesson_id, storage_object_id, external_url, file_size, file_type, tags,
        uploaded_by, author_name, visibility, status, ai_searchable, ai_summary
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
        $16::jsonb, $17, $18, $19, $20, $21, $22
      ) RETURNING id`,
      [
        `res_${crypto.randomUUID().replace(/-/g, '')}`,
        data.organizationId,
        data.title,
        data.description ?? null,
        data.resourceType,
        data.format,
        data.subjectId ?? null,
        data.gradeLevelId ?? null,
        data.courseId ?? null,
        data.unitId ?? null,
        data.lessonId ?? null,
        data.storageObjectId ?? null,
        data.externalUrl ?? null,
        data.fileSize ?? 0,
        data.fileType ?? null,
        JSON.stringify(data.tags ?? []),
        data.uploadedBy,
        data.authorName ?? null,
        data.visibility,
        data.status,
        data.aiSearchable !== false,
        data.aiSummary ?? null,
      ],
    );
    const created = await this.getByIdWithClient(client, String(result.rows[0].id), data.organizationId);
    return resourceFromRow(created.rows[0]);
  }

  private async insertActivity(
    client: LibraryQueryable,
    data: LibraryResourceActivityInput,
  ): Promise<ResourceActivity> {
    const result = await client.query(
      `INSERT INTO resource_activities (
        id, organization_id, resource_id, user_id, user_role, action, course_id, lesson_id
      ) SELECT $1, r.organization_id, r.id, $4, $5, $6, $7, $8
        FROM library_resources r
        WHERE r.id = $2 AND r.organization_id = $3
      RETURNING *`,
      [
        `act_${crypto.randomUUID().replace(/-/g, '')}`,
        data.resourceId,
        data.organizationId,
        data.userId,
        data.userRole,
        data.action,
        data.courseId ?? null,
        data.lessonId ?? null,
      ],
    );
    if (!result.rows[0]) throw new Error('LIBRARY_RESOURCE_NOT_FOUND');

    const counterColumn: Partial<Record<ResourceActivityAction, string>> = {
      VIEWED: 'view_count',
      DOWNLOADED: 'download_count',
      COMPLETED: 'completion_count',
    };
    const counter = counterColumn[data.action];
    if (counter) {
      await client.query(
        `UPDATE library_resources
         SET ${counter} = ${counter} + 1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2`,
        [data.resourceId, data.organizationId],
      );
    }
    return activityFromRow(result.rows[0]);
  }

  async createResource(data: LibraryResourceInput): Promise<LibraryResource> {
    return this.transaction(data.organizationId, (client) => this.insertResource(client, data));
  }

  async createResourceWithActivity(
    data: LibraryResourceInput,
    activity: Omit<LibraryResourceActivityInput, 'organizationId' | 'resourceId'>,
  ): Promise<{ resource: LibraryResource; activity: ResourceActivity }> {
    return this.transaction(data.organizationId, async (client) => {
      const resource = await this.insertResource(client, data);
      const recordedActivity = await this.insertActivity(client, {
        ...activity,
        organizationId: data.organizationId,
        resourceId: resource.id,
      });
      return { resource, activity: recordedActivity };
    });
  }

  async updateResource(
    id: string,
    organizationId: string,
    updates: Partial<LibraryResource>,
    clearStorageObject = false,
    clearExternalUrl = false,
  ): Promise<LibraryResource | undefined> {
    const columns: Partial<Record<keyof LibraryResource, string>> = {
      title: 'title',
      description: 'description',
      resourceType: 'resource_type',
      format: 'format',
      subjectId: 'subject_id',
      gradeLevelId: 'grade_level_id',
      courseId: 'course_id',
      unitId: 'unit_id',
      lessonId: 'lesson_id',
      storageObjectId: 'storage_object_id',
      externalUrl: 'external_url',
      fileSize: 'file_size',
      fileType: 'file_type',
      tags: 'tags',
      visibility: 'visibility',
      status: 'status',
      aiSearchable: 'ai_searchable',
      aiSummary: 'ai_summary',
    };
    const values: unknown[] = [id, organizationId];
    const assignments: string[] = [];
    for (const [key, value] of Object.entries(updates) as [keyof LibraryResource, unknown][]) {
      const column = columns[key];
      if (!column || value === undefined) continue;
      if (clearStorageObject && (key === 'storageObjectId' || key === 'fileSize' || key === 'fileType')) continue;
      if (clearExternalUrl && key === 'externalUrl') continue;
      values.push(key === 'tags' ? JSON.stringify(value) : value);
      assignments.push(`${column} = $${values.length}${key === 'tags' ? '::jsonb' : ''}`);
    }
    if (clearStorageObject) {
      assignments.push('storage_object_id = NULL', 'file_size = 0', 'file_type = NULL');
    }
    if (clearExternalUrl) assignments.push('external_url = NULL');
    if (assignments.length === 0) return this.getResource(id, organizationId);
    assignments.push('updated_at = CURRENT_TIMESTAMP');
    return this.transaction(organizationId, async (client) => {
      if (!clearStorageObject && typeof updates.storageObjectId === 'string' && updates.storageObjectId) {
        const current = await this.getByIdWithClient(client, id, organizationId);
        if (!current.rows[0]) return undefined;
        await this.lockAndValidateStorageObject(
          client,
          organizationId,
          updates.storageObjectId,
          String(current.rows[0].uploaded_by),
          id,
        );
      }
      const result = await client.query(
        `UPDATE library_resources r
         SET ${assignments.join(', ')}
         WHERE r.id = $1 AND r.organization_id = $2
         RETURNING r.id`,
        values,
      );
      if (!result.rows[0]) return undefined;
      const updated = await this.getByIdWithClient(client, id, organizationId);
      return resourceFromRow(updated.rows[0]);
    });
  }

  async deleteResource(id: string, organizationId: string): Promise<boolean> {
    return this.transaction(organizationId, async (client) => {
      const result = await client.query(
        'DELETE FROM library_resources WHERE id = $1 AND organization_id = $2 RETURNING id',
        [id, organizationId],
      );
      return result.rows.length > 0;
    });
  }

  async recordActivity(data: LibraryResourceActivityInput): Promise<ResourceActivity> {
    return this.transaction(data.organizationId, (client) => this.insertActivity(client, data));
  }

  async getStats(organizationId: string): Promise<LibraryStats> {
    return this.transaction(organizationId, async (client) => {
      const totalsResult = await client.query(
        `SELECT COUNT(*) AS total_resources,
          COALESCE(SUM(view_count), 0) AS total_views,
          COALESCE(SUM(download_count), 0) AS total_downloads,
          COALESCE(SUM(completion_count), 0) AS total_completions
         FROM library_resources WHERE organization_id = $1`,
        [organizationId],
      );
      const typeResult = await client.query(
        `SELECT resource_type, COUNT(*) AS count
         FROM library_resources WHERE organization_id = $1
         GROUP BY resource_type`,
        [organizationId],
      );
      const subjectResult = await client.query(
        `SELECT r.subject_id, s.name AS subject_name, COUNT(*) AS count
         FROM library_resources r
         JOIN subjects s ON s.id = r.subject_id AND s.organization_id = r.organization_id
         WHERE r.organization_id = $1 AND r.subject_id IS NOT NULL
         GROUP BY r.subject_id, s.name ORDER BY s.name`,
        [organizationId],
      );
      const gradeResult = await client.query(
        `SELECT r.grade_level_id, g.name AS grade_level_name, COUNT(*) AS count
         FROM library_resources r
         JOIN grade_levels g ON g.id = r.grade_level_id AND g.organization_id = r.organization_id
         WHERE r.organization_id = $1 AND r.grade_level_id IS NOT NULL
         GROUP BY r.grade_level_id, g.name ORDER BY g.name`,
        [organizationId],
      );
      const totals = totalsResult.rows[0];
      const byType: LibraryStats['byType'] = {
        DOCUMENT: 0,
        PRESENTATION: 0,
        SPREADSHEET: 0,
        IMAGE: 0,
        VIDEO: 0,
        AUDIO: 0,
        EXTERNAL_LINK: 0,
        INTERACTIVE: 0,
      };
      for (const row of typeResult.rows) {
        const type = String(row.resource_type) as LibraryResourceType;
        if (Object.prototype.hasOwnProperty.call(byType, type)) byType[type] = Number(row.count);
      }

      return {
        totalResources: Number(totals.total_resources),
        totalViews: Number(totals.total_views),
        totalDownloads: Number(totals.total_downloads),
        totalCompletions: Number(totals.total_completions),
        byType,
        bySubject: subjectResult.rows.map((row) => ({
          subjectId: String(row.subject_id),
          subjectName: String(row.subject_name),
          count: Number(row.count),
        })),
        byGrade: gradeResult.rows.map((row) => ({
          gradeLevelId: String(row.grade_level_id),
          gradeLevelName: String(row.grade_level_name),
          count: Number(row.count),
        })),
      };
    });
  }
}

const postgresLibraryRepository = new PostgresLibraryRepository();

function hasPostgres(): boolean {
  if (getPostgresPool()) return true;
  if (process.env.NODE_ENV === 'production') throw new Error('POSTGRES_REQUIRED');
  return false;
}

function memoryUnits(organizationId: string, courseId?: string): CurriculumUnit[] {
  const courses = courseId
    ? db.getCourses(organizationId).filter((course) => course.id === courseId)
    : db.getCourses(organizationId);
  return courses.flatMap((course) => db.getUnitsByCourse(course.id, organizationId));
}

const memoryUnitReferenceValid = (
  unit: CurriculumUnit | undefined,
  references: LibraryResourceReferences,
): boolean => {
  if (references.unitId && !unit) return false;
  return !unit || matchesOptional(references.courseId, unit.courseId);
};

const memoryLessonLinksValid = (
  lesson: NonNullable<ReturnType<typeof db.getLessonById>>,
  unit: CurriculumUnit | undefined,
  references: LibraryResourceReferences,
): boolean => {
  return matchesOptional(references.courseId ?? unit?.courseId, lesson.courseId)
    && matchesOptional(references.unitId, lesson.unitId)
    && (!unit || unit.courseId === lesson.courseId);
};

const memoryLessonReferenceValid = (
  lesson: ReturnType<typeof db.getLessonById>,
  unit: CurriculumUnit | undefined,
  references: LibraryResourceReferences,
): boolean => {
  if (references.lessonId && !lesson) return false;
  if (!lesson) return true;
  return memoryLessonLinksValid(lesson, unit, references);
};

const memoryUnitLessonReferencesValid = (organizationId: string, references: LibraryResourceReferences): boolean => {
  const unit = references.unitId ? db.getUnitById(references.unitId, organizationId) : undefined;
  if (!memoryUnitReferenceValid(unit, references)) return false;
  const lesson = references.lessonId ? db.getLessonById(references.lessonId, organizationId) : undefined;
  return memoryLessonReferenceValid(lesson, unit, references);
};

const memorySubjectGradeReferencesValid = (organizationId: string, references: LibraryResourceReferences): boolean => {
  if (references.subjectId && !db.getSubjectById(references.subjectId, organizationId)) return false;
  return !references.gradeLevelId || Boolean(db.getGradeLevelById(references.gradeLevelId, organizationId));
};

const memoryAcademicReferencesValid = (organizationId: string, references: LibraryResourceReferences): boolean => {
  const course = references.courseId ? db.getCourseById(references.courseId, organizationId) : undefined;
  if (references.courseId && !course) return false;
  if (!memorySubjectGradeReferencesValid(organizationId, references)) return false;
  return memoryUnitLessonReferencesValid(organizationId, references);
};

const memoryStorageMetadataValid = (
  storage: StorageObjectMetadata | undefined,
  references: LibraryResourceReferences,
): boolean => {
  if (!storage) return false;
  if (storage.status !== 'UPLOADED' || storage.resourceType !== 'curriculum_document') return false;
  return !references.uploadedBy || storage.uploadedBy === references.uploadedBy;
};

const memoryStorageReferenceValid = async (organizationId: string, references: LibraryResourceReferences): Promise<boolean> => {
  const storageObjectId = references.storageObjectId;
  if (!storageObjectId) return true;
  const storage = await import('./storage/service.ts').then(({ getStorageService }) =>
    getStorageService().getMetadataPersisted(storageObjectId, organizationId),
  );
  if (!memoryStorageMetadataValid(storage, references)) return false;
  return !db.getLibraryResources(organizationId).some(
    (resource) => resource.storageObjectId === storageObjectId && resource.id !== references.currentResourceId,
  );
};

export const libraryPersistence = {
  async listUnits(organizationId: string, courseId?: string): Promise<CurriculumUnit[]> {
    return hasPostgres()
      ? postgresLibraryRepository.listUnits(organizationId, courseId)
      : memoryUnits(organizationId, courseId);
  },
  async getUnit(id: string, organizationId: string): Promise<CurriculumUnit | undefined> {
    return hasPostgres()
      ? postgresLibraryRepository.getUnit(id, organizationId)
      : db.getUnitById(id, organizationId);
  },
  async createUnit(data: Omit<CurriculumUnit, 'id' | 'courseTitle' | 'createdAt' | 'updatedAt'>): Promise<CurriculumUnit> {
    return hasPostgres()
      ? postgresLibraryRepository.createUnit(data)
      : db.createUnit(data);
  },
  async updateUnit(
    id: string,
    organizationId: string,
    updates: Pick<Partial<CurriculumUnit>, 'title' | 'description' | 'orderIndex' | 'isPublished'>,
  ): Promise<CurriculumUnit | undefined> {
    return hasPostgres()
      ? postgresLibraryRepository.updateUnit(id, organizationId, updates)
      : db.updateUnit(id, organizationId, updates);
  },
  async deleteUnit(id: string, organizationId: string): Promise<boolean> {
    return hasPostgres()
      ? postgresLibraryRepository.deleteUnit(id, organizationId)
      : db.deleteUnit(id, organizationId);
  },
  async reorderUnits(courseId: string, organizationId: string, unitIds: string[]): Promise<CurriculumUnit[] | undefined> {
    return hasPostgres()
      ? postgresLibraryRepository.reorderUnits(courseId, organizationId, unitIds)
      : db.reorderUnits(courseId, organizationId, unitIds);
  },
  async getLessonCourseId(lessonId: string, organizationId: string): Promise<string | undefined> {
    return hasPostgres()
      ? postgresLibraryRepository.getLessonCourseId(lessonId, organizationId)
      : db.getLessonById(lessonId, organizationId)?.courseId;
  },
  async validateReferences(organizationId: string, references: LibraryResourceReferences): Promise<boolean> {
    if (hasPostgres()) return postgresLibraryRepository.validateReferences(organizationId, references);
    if (!memoryAcademicReferencesValid(organizationId, references)) return false;
    if (references.storageObjectId) return await memoryStorageReferenceValid(organizationId, references);
    return true;
  },
  async listResources(organizationId: string, filter: LibraryResourceFilter = {}): Promise<LibraryResource[]> {
    if (hasPostgres()) return await postgresLibraryRepository.listResources(organizationId, filter);
    const resources = db.getLibraryResources(organizationId, filter);
    const termScoped = filter.termId
      ? resources.filter((resource) => (
        resource.courseId && db.getCourseById(resource.courseId, organizationId)?.termId === filter.termId
      ))
      : resources;
    return filter.mine ? termScoped.filter((resource) => resource.uploadedBy === filter.userId) : termScoped;
  },
  async getResource(id: string, organizationId: string): Promise<LibraryResource | undefined> {
    return hasPostgres()
      ? postgresLibraryRepository.getResource(id, organizationId)
      : db.getLibraryResourceById(id, organizationId);
  },
  async getResourceByStorageObjectId(storageObjectId: string, organizationId: string): Promise<LibraryResource | undefined> {
    if (hasPostgres()) return postgresLibraryRepository.getResourceByStorageObjectId(storageObjectId, organizationId);
    return db.getLibraryResources(organizationId).find((resource) => resource.storageObjectId === storageObjectId);
  },
  async createResource(data: LibraryResourceInput): Promise<LibraryResource> {
    return hasPostgres()
      ? postgresLibraryRepository.createResource(data)
      : db.createLibraryResource(data);
  },
  async createResourceWithActivity(
    data: LibraryResourceInput,
    activity: Omit<LibraryResourceActivityInput, 'organizationId' | 'resourceId'>,
  ): Promise<{ resource: LibraryResource; activity: ResourceActivity }> {
    if (hasPostgres()) {
      return postgresLibraryRepository.createResourceWithActivity(data, activity);
    }
    const resource = db.createLibraryResource(data);
    const recordedActivity = db.recordResourceActivity({
      ...activity,
      organizationId: data.organizationId,
      resourceId: resource.id,
    });
    return { resource, activity: recordedActivity };
  },
  async updateResource(
    id: string,
    organizationId: string,
    updates: Partial<LibraryResource>,
    clearStorageObject = false,
    clearExternalUrl = false,
  ): Promise<LibraryResource | undefined> {
    return hasPostgres()
      ? postgresLibraryRepository.updateResource(id, organizationId, updates, clearStorageObject, clearExternalUrl)
      : db.updateLibraryResource(id, organizationId, clearStorageObject
        ? { ...updates, storageObjectId: undefined, fileSize: 0, fileType: undefined, ...(clearExternalUrl ? { externalUrl: undefined } : {}) }
        : clearExternalUrl ? { ...updates, externalUrl: undefined } : updates);
  },
  async deleteResource(id: string, organizationId: string): Promise<boolean> {
    return hasPostgres()
      ? postgresLibraryRepository.deleteResource(id, organizationId)
      : db.deleteLibraryResource(id, organizationId);
  },
  async recordActivity(
    data: Omit<ResourceActivity, 'id' | 'timestamp'>,
  ): Promise<ResourceActivity> {
    return hasPostgres()
      ? postgresLibraryRepository.recordActivity(data)
      : db.recordResourceActivity(data);
  },
  async getStats(organizationId: string): Promise<LibraryStats> {
    return hasPostgres()
      ? postgresLibraryRepository.getStats(organizationId)
      : db.getLibraryStats(organizationId);
  },
};
