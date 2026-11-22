import crypto from 'node:crypto';
import { identity } from './identity/index.ts';
import type { IdentityConnection } from './identity/postgresRepository.ts';
import { db } from './db.ts';
import type { ParentRelationshipType, ParentStudentLink } from './types.ts';

type ParentLinkQuery = Pick<IdentityConnection, 'query'>;

export class ParentStudentLinkError extends Error {
  constructor(public readonly code: string, public readonly status: number) {
    super(code);
    this.name = 'ParentStudentLinkError';
  }
}

function mapLink(row: Record<string, unknown>): ParentStudentLink {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    parentId: String(row.parent_id),
    parentName: row.parent_name ? String(row.parent_name) : undefined,
    studentId: String(row.student_id),
    studentName: row.student_name ? String(row.student_name) : undefined,
    relationship: String(row.relationship) as ParentRelationshipType,
    isEmergencyContact: Boolean(row.is_emergency_contact),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

async function inTenant<T>(
  organizationId: string,
  actorId: string | undefined,
  query: (client: ParentLinkQuery) => Promise<T>,
  memory: () => T,
): Promise<T> {
  return identity.transaction(async (client) => {
    if (client) return query(client);
    if (process.env.NODE_ENV === 'production') throw new Error('PARENT_STUDENT_LINK_DATABASE_UNAVAILABLE');
    return memory();
  }, organizationId, actorId);
}

function hasActiveParentStudentMemberships(organizationId: string, parentId: string, studentId: string): void {
  const parent = db.getMembership(parentId, organizationId);
  if (!parent || parent.status !== 'ACTIVE' || parent.role !== 'PARENT') {
    throw new ParentStudentLinkError('INVALID_PARENT_MEMBERSHIP', 400);
  }
  const student = db.getMembership(studentId, organizationId);
  if (!student || student.status !== 'ACTIVE' || student.role !== 'STUDENT') {
    throw new ParentStudentLinkError('INVALID_STUDENT_MEMBERSHIP', 400);
  }
}

export async function listParentStudentLinks(
  organizationId: string,
  filters: { parentId?: string; studentId?: string } = {},
  actorId?: string,
): Promise<ParentStudentLink[]> {
  return inTenant(
    organizationId,
    actorId,
    (client) => listParentStudentLinksInTransaction(client, organizationId, filters),
    () => db.getParentStudentLinks(organizationId, filters).filter((link) => {
      const parent = db.getMembership(link.parentId, organizationId);
      const student = db.getMembership(link.studentId, organizationId);
      return parent?.role === 'PARENT' && parent.status === 'ACTIVE'
        && student?.role === 'STUDENT' && student.status === 'ACTIVE';
    }),
  );
}

export async function listParentStudentLinksInTransaction(
  client: ParentLinkQuery,
  organizationId: string,
  filters: { parentId?: string; studentId?: string } = {},
): Promise<ParentStudentLink[]> {
  const result = await client.query(
    `SELECT l.id,l.organization_id,l.parent_id,p.full_name AS parent_name,
            l.student_id,s.full_name AS student_name,l.relationship,
            l.is_emergency_contact,l.created_at
     FROM parent_student_links l
     JOIN organization_memberships pm
       ON pm.user_id=l.parent_id AND pm.organization_id=l.organization_id
      AND pm.role='PARENT' AND pm.status='ACTIVE'
     JOIN organization_memberships sm
       ON sm.user_id=l.student_id AND sm.organization_id=l.organization_id
      AND sm.role='STUDENT' AND sm.status='ACTIVE'
     LEFT JOIN users p ON p.id=l.parent_id
     LEFT JOIN users s ON s.id=l.student_id
     WHERE l.organization_id=$1
       AND ($2::varchar IS NULL OR l.parent_id=$2)
       AND ($3::varchar IS NULL OR l.student_id=$3)
     ORDER BY l.created_at,l.id
     FOR SHARE OF l,pm,sm`,
    [organizationId, filters.parentId ?? null, filters.studentId ?? null],
  );
  return result.rows.map(mapLink);
}

export async function isParentLinkedToStudentInTransaction(
  client: ParentLinkQuery,
  organizationId: string,
  parentId: string,
  studentId: string,
): Promise<boolean> {
  const result = await client.query(
    `SELECT l.id
     FROM parent_student_links l
     JOIN organization_memberships pm
       ON pm.user_id=l.parent_id AND pm.organization_id=l.organization_id
      AND pm.role='PARENT' AND pm.status='ACTIVE'
     JOIN organization_memberships sm
       ON sm.user_id=l.student_id AND sm.organization_id=l.organization_id
      AND sm.role='STUDENT' AND sm.status='ACTIVE'
     WHERE l.organization_id=$1 AND l.parent_id=$2 AND l.student_id=$3
     FOR SHARE OF l,pm,sm`,
    [organizationId, parentId, studentId],
  );
  return result.rowCount === 1;
}

export async function isParentLinkedToStudent(
  organizationId: string,
  parentId: string,
  studentId: string,
  actorId?: string,
): Promise<boolean> {
  return (await listParentStudentLinks(organizationId, { parentId, studentId }, actorId)).length > 0;
}

export async function createParentStudentLink(data: {
  organizationId: string;
  parentId: string;
  studentId: string;
  relationship: ParentRelationshipType;
  isEmergencyContact: boolean;
}, actorId?: string): Promise<ParentStudentLink> {
  return inTenant(
    data.organizationId,
    actorId,
    async (client) => {
      const memberships = await client.query(
        `SELECT user_id,role,status
         FROM organization_memberships
         WHERE organization_id=$1 AND user_id=ANY($2::varchar[])
         ORDER BY user_id
         FOR UPDATE`,
        [data.organizationId, [data.parentId, data.studentId]],
      );
      const byUserId = new Map(memberships.rows.map((membership) => [membership.user_id, membership]));
      const parent = byUserId.get(data.parentId);
      if (!parent || parent.status !== 'ACTIVE' || parent.role !== 'PARENT') {
        throw new ParentStudentLinkError('INVALID_PARENT_MEMBERSHIP', 400);
      }
      const student = byUserId.get(data.studentId);
      if (!student || student.status !== 'ACTIVE' || student.role !== 'STUDENT') {
        throw new ParentStudentLinkError('INVALID_STUDENT_MEMBERSHIP', 400);
      }

      const result = await client.query(
        `INSERT INTO parent_student_links
           (id,organization_id,parent_id,student_id,relationship,is_emergency_contact)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (organization_id,parent_id,student_id) DO NOTHING
         RETURNING id,organization_id,parent_id,student_id,relationship,is_emergency_contact,created_at`,
        [
          `psl_${crypto.randomUUID().replaceAll('-', '')}`,
          data.organizationId,
          data.parentId,
          data.studentId,
          data.relationship,
          data.isEmergencyContact,
        ],
      );
      if (!result.rows[0]) throw new ParentStudentLinkError('DUPLICATE_PARENT_STUDENT_LINK', 409);
      const created = await client.query(
        `SELECT l.id,l.organization_id,l.parent_id,p.full_name AS parent_name,
                l.student_id,s.full_name AS student_name,l.relationship,
                l.is_emergency_contact,l.created_at
         FROM parent_student_links l
         JOIN organization_memberships pm
           ON pm.user_id=l.parent_id AND pm.organization_id=l.organization_id
          AND pm.role='PARENT' AND pm.status='ACTIVE'
         JOIN organization_memberships sm
           ON sm.user_id=l.student_id AND sm.organization_id=l.organization_id
          AND sm.role='STUDENT' AND sm.status='ACTIVE'
         LEFT JOIN users p ON p.id=l.parent_id
         LEFT JOIN users s ON s.id=l.student_id
         WHERE l.organization_id=$1 AND l.id=$2`,
        [data.organizationId, result.rows[0].id],
      );
      return mapLink(created.rows[0]);
    },
    () => {
      hasActiveParentStudentMemberships(data.organizationId, data.parentId, data.studentId);
      if (db.getParentStudentLinks(data.organizationId, { parentId: data.parentId, studentId: data.studentId }).length) {
        throw new ParentStudentLinkError('DUPLICATE_PARENT_STUDENT_LINK', 409);
      }
      return db.createParentStudentLink(data);
    },
  );
}

export async function deleteParentStudentLink(
  id: string,
  organizationId: string,
  actorId?: string,
): Promise<boolean> {
  return inTenant(
    organizationId,
    actorId,
    async (client) => {
      const result = await client.query(
        'DELETE FROM parent_student_links WHERE id=$1 AND organization_id=$2',
        [id, organizationId],
      );
      return result.rowCount === 1;
    },
    () => db.deleteParentStudentLink(id, organizationId),
  );
}
