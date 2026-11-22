import { db } from './db.ts';
import type { AcademicYear, Term } from './types.ts';
import { withTenantClient } from '../../src/db/postgres.ts';
import { hasPostgres, dateOnly, newId } from './academicPersistenceSupport.ts';

type AcademicYearInput = Omit<AcademicYear, 'id' | 'isCurrent'> & { isCurrent?: boolean };
type TermInput = Omit<Term, 'id' | 'isCurrent'> & { isCurrent?: boolean };

const academicYearFromRow = (row: Record<string, unknown>): AcademicYear => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  name: String(row.name),
  startDate: dateOnly(row.start_date),
  endDate: dateOnly(row.end_date),
  isCurrent: Boolean(row.is_current),
});

const termFromRow = (row: Record<string, unknown>): Term => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  academicYearId: String(row.academic_year_id),
  name: String(row.name),
  startDate: dateOnly(row.start_date),
  endDate: dateOnly(row.end_date),
  isCurrent: Boolean(row.is_current),
});

export const academicCalendarPersistence = {
  async getAcademicYears(organizationId: string): Promise<AcademicYear[]> {
    if (!hasPostgres()) return db.getAcademicYears(organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, name, start_date, end_date, is_current FROM academic_years WHERE organization_id = $1 ORDER BY start_date ASC, id ASC',
        [organizationId]
      );
      return result.rows.map(academicYearFromRow);
    });
  },

  async getAcademicYearById(id: string, organizationId: string): Promise<AcademicYear | undefined> {
    if (!hasPostgres()) return db.getAcademicYearById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, name, start_date, end_date, is_current FROM academic_years WHERE id = $1 AND organization_id = $2',
        [id, organizationId]
      );
      return result.rows[0] ? academicYearFromRow(result.rows[0]) : undefined;
    });
  },

  async isAcademicYearInOrg(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.isAcademicYearInOrg(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT 1 FROM academic_years WHERE id = $1 AND organization_id = $2',
        [id, organizationId]
      );
      return result.rowCount === 1;
    });
  },

  async createAcademicYear(data: AcademicYearInput): Promise<AcademicYear> {
    if (data.startDate > data.endDate) throw new Error('INVALID_YEAR_DATES');
    const isCurrent = data.isCurrent ?? false;
    if (!hasPostgres()) return db.createAcademicYear({ ...data, isCurrent });
    const id = newId('year');
    return withTenantClient(data.organizationId, async (client) => {
      if (isCurrent) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`academic-years:${data.organizationId}`]);
        await client.query('UPDATE academic_years SET is_current = FALSE WHERE organization_id = $1', [data.organizationId]);
      }
      const result = await client.query(
        'INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, organization_id, name, start_date, end_date, is_current',
        [id, data.organizationId, data.name, data.startDate, data.endDate, isCurrent]
      );
      return academicYearFromRow(result.rows[0]);
    });
  },

  async updateAcademicYear(id: string, organizationId: string, updates: Partial<AcademicYear>): Promise<AcademicYear | undefined> {
    if (!hasPostgres()) return db.updateAcademicYear(id, organizationId, updates);
    const fields: Array<[keyof AcademicYear, string]> = [
      ['name', 'name'],
      ['startDate', 'start_date'],
      ['endDate', 'end_date'],
      ['isCurrent', 'is_current'],
    ];
    const changed = fields.filter(([key]) => updates[key] !== undefined);
    if (changed.length === 0) return this.getAcademicYearById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      if (updates.isCurrent === true) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`academic-years:${organizationId}`]);
      }
      if (updates.startDate !== undefined || updates.endDate !== undefined) {
        // Serialize changes to year boundaries with term writes that lock this parent row.
        const lockedYear = await client.query(
          'SELECT start_date, end_date FROM academic_years WHERE id = $1 AND organization_id = $2 FOR UPDATE',
          [id, organizationId]
        );
        if (lockedYear.rowCount !== 1) return undefined;
        const nextStart = updates.startDate ?? dateOnly(lockedYear.rows[0].start_date);
        const nextEnd = updates.endDate ?? dateOnly(lockedYear.rows[0].end_date);
        if (nextStart > nextEnd) throw new Error('INVALID_YEAR_DATES');
        const outside = await client.query(
          'SELECT 1 FROM terms WHERE academic_year_id = $1 AND organization_id = $2 AND (start_date < $3::date OR end_date > $4::date) LIMIT 1',
          [id, organizationId, nextStart, nextEnd]
        );
        if (outside.rowCount !== 0) throw new Error('YEAR_CONTAINS_TERMS');
      }
      if (updates.isCurrent === true) {
        const existing = await client.query(
          'SELECT id FROM academic_years WHERE id = $1 AND organization_id = $2',
          [id, organizationId]
        );
        if (existing.rowCount !== 1) return undefined;
        await client.query(
          'UPDATE academic_years SET is_current = FALSE WHERE organization_id = $1 AND id <> $2',
          [organizationId, id]
        );
      }
      const values: unknown[] = [id, organizationId];
      const assignments = changed.map(([key, column]) => {
        values.push(updates[key]);
        return `${column} = $${values.length}`;
      });
      const result = await client.query(
        `UPDATE academic_years SET ${assignments.join(', ')} WHERE id = $1 AND organization_id = $2 RETURNING id, organization_id, name, start_date, end_date, is_current`,
        values
      );
      return result.rows[0] ? academicYearFromRow(result.rows[0]) : undefined;
    });
  },

  async deleteAcademicYear(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteAcademicYear(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      // The parent lock serializes this check with term creation and reassignment.
      const year = await client.query(
        'SELECT id FROM academic_years WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [id, organizationId]
      );
      if (year.rowCount !== 1) return false;
      const linkedTerms = await client.query(
        'SELECT 1 FROM terms WHERE academic_year_id = $1 AND organization_id = $2 LIMIT 1',
        [id, organizationId]
      );
      if (linkedTerms.rowCount !== 0) throw new Error('ACADEMIC_YEAR_HAS_TERMS');
      // Student enrollments cascade on year deletion; never silently erase academic history.
      const enrollments = await client.query(
        'SELECT 1 FROM student_enrollments WHERE academic_year_id = $1 AND organization_id = $2 LIMIT 1',
        [id, organizationId]
      );
      if (enrollments.rowCount !== 0) throw new Error('ACADEMIC_YEAR_HAS_ENROLLMENTS');
      const result = await client.query(
        'DELETE FROM academic_years WHERE id = $1 AND organization_id = $2 RETURNING id',
        [id, organizationId]
      );
      return result.rowCount === 1;
    });
  },

  async getTerms(organizationId: string, academicYearId?: string): Promise<Term[]> {
    if (!hasPostgres()) return db.getTerms(organizationId, academicYearId);
    return withTenantClient(organizationId, async (client) => {
      const result = academicYearId
        ? await client.query(
          'SELECT id, organization_id, academic_year_id, name, start_date, end_date, is_current FROM terms WHERE organization_id = $1 AND academic_year_id = $2 ORDER BY start_date ASC, id ASC',
          [organizationId, academicYearId]
        )
        : await client.query(
          'SELECT id, organization_id, academic_year_id, name, start_date, end_date, is_current FROM terms WHERE organization_id = $1 ORDER BY start_date ASC, id ASC',
          [organizationId]
        );
      return result.rows.map(termFromRow);
    });
  },

  async isTermInOrg(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.isTermInOrg(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('SELECT 1 FROM terms WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      return result.rowCount === 1;
    });
  },

  async getTermById(id: string, organizationId: string): Promise<Term | undefined> {
    if (!hasPostgres()) return db.getTermById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, academic_year_id, name, start_date, end_date, is_current FROM terms WHERE id = $1 AND organization_id = $2',
        [id, organizationId]
      );
      return result.rows[0] ? termFromRow(result.rows[0]) : undefined;
    });
  },

  async createTerm(data: TermInput): Promise<Term> {
    const isCurrent = data.isCurrent ?? false;
    if (!hasPostgres()) return db.createTerm({ ...data, isCurrent });
    const id = newId('term');
    return withTenantClient(data.organizationId, async (client) => {
      if (isCurrent) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`terms:${data.organizationId}`]);
      }
      const year = await client.query(
        'SELECT id, start_date, end_date FROM academic_years WHERE id = $1 AND organization_id = $2 FOR SHARE',
        [data.academicYearId, data.organizationId]
      );
      if (year.rowCount !== 1) {
        throw new Error('ACADEMIC_YEAR_NOT_FOUND');
      }
      if (data.startDate < dateOnly(year.rows[0].start_date) ||
          data.endDate > dateOnly(year.rows[0].end_date) ||
          data.startDate > data.endDate) throw new Error('TERM_OUTSIDE_ACADEMIC_YEAR');
      if (isCurrent) {
        await client.query('UPDATE terms SET is_current = FALSE WHERE organization_id = $1', [data.organizationId]);
      }
      const result = await client.query(
        'INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, organization_id, academic_year_id, name, start_date, end_date, is_current',
        [id, data.organizationId, data.academicYearId, data.name, data.startDate, data.endDate, isCurrent]
      );
      return termFromRow(result.rows[0]);
    });
  },

  async updateTerm(id: string, organizationId: string, updates: Partial<Term>): Promise<Term | undefined> {
    if (!hasPostgres()) return db.updateTerm(id, organizationId, updates);
    const fields: Array<[keyof Term, string]> = [
      ['academicYearId', 'academic_year_id'],
      ['name', 'name'],
      ['startDate', 'start_date'],
      ['endDate', 'end_date'],
      ['isCurrent', 'is_current'],
    ];
    const changed = fields.filter(([key]) => updates[key] !== undefined);
    if (changed.length === 0) return this.getTermById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      if (updates.isCurrent === true) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`terms:${organizationId}`]);
      }
      if (updates.academicYearId !== undefined || updates.startDate !== undefined || updates.endDate !== undefined) {
        // Lock the term before validating its effective dates against its parent year.
        const existingTerm = await client.query(
          'SELECT academic_year_id, start_date, end_date FROM terms WHERE id = $1 AND organization_id = $2 FOR UPDATE',
          [id, organizationId]
        );
        if (existingTerm.rowCount !== 1) return undefined;
        const yearId = updates.academicYearId ?? String(existingTerm.rows[0].academic_year_id);
        const year = await client.query(
          'SELECT start_date, end_date FROM academic_years WHERE id = $1 AND organization_id = $2 FOR SHARE',
          [yearId, organizationId]
        );
        if (year.rowCount !== 1) throw new Error('ACADEMIC_YEAR_NOT_FOUND');
        const nextStart = updates.startDate ?? dateOnly(existingTerm.rows[0].start_date);
        const nextEnd = updates.endDate ?? dateOnly(existingTerm.rows[0].end_date);
        if (nextStart > nextEnd || nextStart < dateOnly(year.rows[0].start_date) ||
            nextEnd > dateOnly(year.rows[0].end_date)) throw new Error('TERM_OUTSIDE_ACADEMIC_YEAR');
      }
      if (updates.isCurrent === true) {
        const existing = await client.query(
          'SELECT id FROM terms WHERE id = $1 AND organization_id = $2',
          [id, organizationId]
        );
        if (existing.rowCount !== 1) return undefined;
        await client.query(
          'UPDATE terms SET is_current = FALSE WHERE organization_id = $1 AND id <> $2',
          [organizationId, id]
        );
      }
      const values: unknown[] = [id, organizationId];
      const assignments = changed.map(([key, column]) => {
        values.push(updates[key]);
        return `${column} = $${values.length}`;
      });
      const result = await client.query(
        `UPDATE terms SET ${assignments.join(', ')} WHERE id = $1 AND organization_id = $2 RETURNING id, organization_id, academic_year_id, name, start_date, end_date, is_current`,
        values
      );
      return result.rows[0] ? termFromRow(result.rows[0]) : undefined;
    });
  },

  async deleteTerm(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteTerm(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const term = await client.query(
        'SELECT id FROM terms WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [id, organizationId]
      );
      if (term.rowCount !== 1) return false;
      const courses = await client.query(
        'SELECT 1 FROM courses WHERE term_id = $1 AND organization_id = $2 LIMIT 1',
        [id, organizationId]
      );
      if (courses.rowCount !== 0) throw new Error('TERM_HAS_COURSES');
      const assessments = await client.query(
        'SELECT 1 FROM assessments WHERE term_id = $1 AND organization_id = $2 LIMIT 1',
        [id, organizationId]
      );
      if (assessments.rowCount !== 0) throw new Error('TERM_HAS_ASSESSMENTS');
      const result = await client.query(
        'DELETE FROM terms WHERE id = $1 AND organization_id = $2 RETURNING id',
        [id, organizationId]
      );
      return result.rowCount === 1;
    });
  },
};
