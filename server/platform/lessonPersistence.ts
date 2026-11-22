import { randomUUID } from 'node:crypto';
import { db } from './db.ts';
import type { Lesson } from './types.ts';
import { getPostgresPool, withTenantClient } from '../../src/db/postgres.ts';

export type LessonCreateInput = Pick<
  Lesson,
  'organizationId' | 'courseId' | 'unitId' | 'title' | 'contentHtml' | 'mediaUrl' | 'attachments' | 'resourceIds' | 'isPublished'
>;

export type LessonUpdateInput = Partial<
  Pick<Lesson, 'unitId' | 'title' | 'contentHtml' | 'mediaUrl' | 'attachments' | 'resourceIds' | 'isPublished'>
>;

const hasPostgres = (): boolean => {
  if (getPostgresPool()) return true;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PostgreSQL is required for lesson data in production.');
  }
  return false;
};

const iso = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : String(value);

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

const lessonFromRow = (row: Record<string, unknown>): Lesson => {
  const resourceIds = parseStringArray(row.resource_ids);
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    courseId: String(row.course_id),
    ...(row.unit_id == null ? {} : { unitId: String(row.unit_id) }),
    ...(row.unit_title == null ? {} : { unitTitle: String(row.unit_title) }),
    title: String(row.title),
    contentHtml: String(row.content_html),
    mediaUrl: row.media_url == null ? undefined : String(row.media_url),
    attachments: Array.isArray(row.attachments) ? row.attachments as Lesson['attachments'] : [],
    ...(resourceIds.length > 0 ? { resourceIds } : {}),
    orderIndex: Number(row.order_index),
    isPublished: Boolean(row.is_published),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
};

const selectWithJoin = `SELECT l.id, l.organization_id, l.course_id, l.unit_id, u.title AS unit_title,
  l.title, l.content_html, l.media_url, l.attachments, l.resource_ids,
  l.order_index, l.is_published, l.created_at, l.updated_at
  FROM lessons l
  LEFT JOIN curriculum_units u ON u.id = l.unit_id AND u.organization_id = l.organization_id`;

function sameIds(actual: string[], requested: string[]): boolean {
  if (actual.length !== requested.length || new Set(requested).size !== requested.length) return false;
  const expected = new Set(actual);
  return requested.every((id) => expected.has(id));
}

function validateMemoryReferences(
  organizationId: string,
  courseId: string,
  unitId?: string,
  resourceIds?: string[],
): void {
  if (unitId) {
    const unit = db.getUnitById(unitId, organizationId);
    if (!unit || unit.courseId !== courseId) throw new Error('INVALID_UNIT');
  }
  if (resourceIds && resourceIds.length > 0) {
    for (const resourceId of resourceIds) {
      const resource = db.getLibraryResourceById(resourceId, organizationId);
      if (!resource || (resource.courseId && resource.courseId !== courseId)) {
        throw new Error('INVALID_RESOURCES');
      }
    }
  }
}

export const lessonPersistence = {
  async getByCourse(courseId: string, organizationId: string): Promise<Lesson[]> {
    if (!hasPostgres()) return db.getLessonsByCourse(courseId, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `${selectWithJoin}
         WHERE l.organization_id = $1 AND l.course_id = $2
         ORDER BY l.order_index ASC, l.created_at ASC, l.id ASC`,
        [organizationId, courseId],
      );
      return result.rows.map(lessonFromRow);
    });
  },

  async getById(id: string, organizationId: string): Promise<Lesson | undefined> {
    if (!hasPostgres()) return db.getLessonById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `${selectWithJoin} WHERE l.id = $1 AND l.organization_id = $2`,
        [id, organizationId],
      );
      return result.rows[0] ? lessonFromRow(result.rows[0]) : undefined;
    });
  },

  async create(input: LessonCreateInput): Promise<Lesson> {
    if (!hasPostgres()) {
      validateMemoryReferences(input.organizationId, input.courseId, input.unitId, input.resourceIds);
      const nextOrder = db.getLessonsByCourse(input.courseId, input.organizationId).length + 1;
      return db.createLesson({ ...input, orderIndex: nextOrder });
    }
    return withTenantClient(input.organizationId, async (client) => {
      // Lock the course row so concurrent appends receive distinct stable positions.
      const course = await client.query(
        'SELECT id FROM courses WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [input.courseId, input.organizationId],
      );
      if (course.rowCount !== 1) throw new Error('COURSE_NOT_FOUND');
      if (input.unitId) {
        const unit = await client.query(
          'SELECT id FROM curriculum_units WHERE id = $1 AND organization_id = $2 AND course_id = $3',
          [input.unitId, input.organizationId, input.courseId],
        );
        if (unit.rowCount !== 1) throw new Error('INVALID_UNIT');
      }
      if (input.resourceIds && input.resourceIds.length > 0) {
        const resources = await client.query(
          `SELECT COUNT(*) AS count FROM library_resources
           WHERE organization_id = $1 AND id = ANY($2::varchar[])
             AND (course_id IS NULL OR course_id = $3)`,
          [input.organizationId, input.resourceIds, input.courseId],
        );
        if (Number(resources.rows[0]?.count ?? 0) !== input.resourceIds.length) {
          throw new Error('INVALID_RESOURCES');
        }
      }
      const lessonId = `les_${randomUUID().replaceAll('-', '')}`;
      await client.query(
        `INSERT INTO lessons (
          id, organization_id, course_id, unit_id, title, content_html, media_url,
          attachments, resource_ids, order_index, is_published
        ) VALUES (
          $1::varchar, $2::varchar, $3::varchar, $4::varchar, $5::varchar, $6::text, $7::text, $8::jsonb, $9::jsonb,
          (SELECT COALESCE(MAX(order_index), 0) + 1 FROM lessons WHERE organization_id = $2::varchar AND course_id = $3::varchar),
          $10
        )`,
        [
          lessonId,
          input.organizationId,
          input.courseId,
          input.unitId ?? null,
          input.title,
          input.contentHtml,
          input.mediaUrl ?? null,
          JSON.stringify(input.attachments ?? []),
          JSON.stringify(input.resourceIds ?? []),
          input.isPublished,
        ],
      );
      const result = await client.query(
        `${selectWithJoin} WHERE l.id = $1 AND l.organization_id = $2`,
        [lessonId, input.organizationId],
      );
      return lessonFromRow(result.rows[0]);
    });
  },

  async update(id: string, organizationId: string, updates: LessonUpdateInput): Promise<Lesson | undefined> {
    if (!hasPostgres()) {
      const existing = db.getLessonById(id, organizationId);
      if (!existing) return undefined;
      validateMemoryReferences(
        organizationId,
        existing.courseId,
        updates.unitId === '' ? undefined : updates.unitId,
        updates.resourceIds,
      );
      return db.updateLesson(id, organizationId, updates);
    }
    const columns: Array<[keyof LessonUpdateInput, string]> = [
      ['unitId', 'unit_id'],
      ['title', 'title'],
      ['contentHtml', 'content_html'],
      ['mediaUrl', 'media_url'],
      ['attachments', 'attachments'],
      ['resourceIds', 'resource_ids'],
      ['isPublished', 'is_published'],
    ];
    const assignments: string[] = [];
    const values: unknown[] = [id, organizationId];
    for (const [key, column] of columns) {
      if (updates[key] === undefined) continue;
      const raw = updates[key];
      if (key === 'attachments' || key === 'resourceIds') {
        values.push(JSON.stringify(raw));
        assignments.push(`${column} = $${values.length}::jsonb`);
      } else {
        values.push(raw === '' ? null : raw);
        assignments.push(`${column} = $${values.length}`);
      }
    }
    if (assignments.length === 0) return this.getById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const existing = await client.query(
        'SELECT course_id FROM lessons WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [id, organizationId],
      );
      if (!existing.rows[0]) return undefined;
      const courseId = String(existing.rows[0].course_id);
      if (updates.unitId !== undefined && updates.unitId !== '') {
        const unit = await client.query(
          'SELECT id FROM curriculum_units WHERE id = $1 AND organization_id = $2 AND course_id = $3',
          [updates.unitId, organizationId, courseId],
        );
        if (unit.rowCount !== 1) throw new Error('INVALID_UNIT');
      }
      if (updates.resourceIds && updates.resourceIds.length > 0) {
        const resources = await client.query(
          `SELECT COUNT(*) AS count FROM library_resources
           WHERE organization_id = $1 AND id = ANY($2::varchar[])
             AND (course_id IS NULL OR course_id = $3)`,
          [organizationId, updates.resourceIds, courseId],
        );
        if (Number(resources.rows[0]?.count ?? 0) !== updates.resourceIds.length) {
          throw new Error('INVALID_RESOURCES');
        }
      }
      await client.query(
        `UPDATE lessons SET ${assignments.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2`,
        values,
      );
      const result = await client.query(
        `${selectWithJoin} WHERE l.id = $1 AND l.organization_id = $2`,
        [id, organizationId],
      );
      return result.rows[0] ? lessonFromRow(result.rows[0]) : undefined;
    });
  },

  async reorder(courseId: string, organizationId: string, lessonIds: string[]): Promise<Lesson[] | undefined> {
    if (!hasPostgres()) {
      const current = db.getLessonsByCourse(courseId, organizationId);
      if (!sameIds(current.map((lesson) => lesson.id), lessonIds)) return undefined;
      lessonIds.forEach((id, index) => db.updateLesson(id, organizationId, { orderIndex: index + 1 }));
      return db.getLessonsByCourse(courseId, organizationId);
    }
    return withTenantClient(organizationId, async (client) => {
      await client.query(
        'SELECT id FROM courses WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [courseId, organizationId],
      );
      const current = await client.query(
        'SELECT id FROM lessons WHERE organization_id = $1 AND course_id = $2 ORDER BY order_index, id FOR UPDATE',
        [organizationId, courseId],
      );
      if (!sameIds(current.rows.map((row) => String(row.id)), lessonIds)) return undefined;
      await client.query(
        `UPDATE lessons AS lesson SET order_index = requested.position::integer, updated_at = CURRENT_TIMESTAMP
         FROM unnest($3::varchar[]) WITH ORDINALITY AS requested(id, position)
         WHERE lesson.organization_id = $1 AND lesson.course_id = $2 AND lesson.id = requested.id`,
        [organizationId, courseId, lessonIds],
      );
      const result = await client.query(
        `${selectWithJoin}
         WHERE l.organization_id = $1 AND l.course_id = $2 ORDER BY l.order_index, l.id`,
        [organizationId, courseId],
      );
      return result.rows.map(lessonFromRow);
    });
  },

  async delete(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) {
      const target = db.getLessonById(id, organizationId);
      if (!target || !db.deleteLesson(id, organizationId)) return false;
      db.getLessonsByCourse(target.courseId, organizationId)
        .forEach((lesson, index) => db.updateLesson(lesson.id, organizationId, { orderIndex: index + 1 }));
      return true;
    }
    return withTenantClient(organizationId, async (client) => {
      const target = await client.query(
        'SELECT course_id FROM lessons WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [id, organizationId],
      );
      if (!target.rows[0]) return false;
      const courseId = String(target.rows[0].course_id);
      await client.query('DELETE FROM lessons WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      await client.query(
        `UPDATE lessons AS lesson SET order_index = requested.position
         FROM (
           SELECT id, row_number() OVER (ORDER BY order_index, created_at, id)::integer AS position
           FROM lessons WHERE organization_id = $1 AND course_id = $2
         ) requested
         WHERE lesson.id = requested.id AND lesson.organization_id = $1`,
        [organizationId, courseId],
      );
      return true;
    });
  },
};

