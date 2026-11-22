import type { AttendanceSession, AttendanceRecord, AttendanceSessionStatus, AttendanceStatus, User, Classroom, Course } from './types.ts';
import { getPostgresPool } from '../../src/db/postgres.ts';
import { matchesOptionalFields, numericDefault, storedTimestamp, sqlNullable, lookupOptional } from './memoryReadModelSupport.ts';
import { studentAttendanceSummary } from './attendanceReadModels.ts';

export interface AttendanceDbHost {
  getClassroomById(id: string, organizationId: string): Classroom | undefined;
  getCourseById(id: string, organizationId: string): Course | undefined;
  getUserById(id: string, organizationId: string): User | undefined;
}

export interface NormalizedAttendanceSessionCounts {
  presentCount: number;
  absentCount: number;
  lateCount: number;
  excusedCount: number;
  totalStudents: number;
}

export class MemoryAttendanceRepository {
  constructor(
    private attendanceSessions: Map<string, AttendanceSession>,
    private attendanceRecords: Map<string, AttendanceRecord>,
    private getDb: () => AttendanceDbHost
  ) {}

  private static buildSessionQueryParams(session: AttendanceSession): unknown[] {
    return [
      session.id,
      session.organizationId,
      session.classroomId,
      sqlNullable(session.courseId),
      session.date,
      session.periodNumber || 1,
      sqlNullable(session.title),
      session.status,
      session.openedBy,
      session.createdAt,
      session.updatedAt,
    ];
  }

  private static handlePersistenceError(action: string, err: unknown): void {
    if (process.env.NODE_ENV === 'production') {
      console.error(`[PostgreSQL Critical Error]: Failed to ${action}`, err);
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[PostgreSQL ${action} Warning]:`, message);
  }

  // --- PostgreSQL Integrations ---
  private static async persistAttendanceSessionToPostgres(session: AttendanceSession): Promise<void> {
    const pool = getPostgresPool();
    if (!pool) return;
    try {
      await pool.query(
        `INSERT INTO attendance_sessions (
          id, organization_id, classroom_id, course_id, date, period_number, title, status, opened_by, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        ON CONFLICT (id) DO UPDATE SET
          classroom_id = EXCLUDED.classroom_id,
          course_id = EXCLUDED.course_id,
          date = EXCLUDED.date,
          period_number = EXCLUDED.period_number,
          title = EXCLUDED.title,
          status = EXCLUDED.status,
          updated_at = EXCLUDED.updated_at;`,
        MemoryAttendanceRepository.buildSessionQueryParams(session)
      );
    } catch (err: unknown) {
      MemoryAttendanceRepository.handlePersistenceError('persist attendance session', err);
    }
  }

  private static async deleteAttendanceSessionFromPostgres(id: string, organizationId: string): Promise<void> {
    const pool = getPostgresPool();
    if (!pool) return;
    try {
      await pool.query('DELETE FROM attendance_sessions WHERE id = $1 AND organization_id = $2', [id, organizationId]);
    } catch (err: unknown) {
      MemoryAttendanceRepository.handlePersistenceError('delete attendance session', err);
    }
  }

  private static async persistAttendanceRecordToPostgres(rec: AttendanceRecord): Promise<void> {
    const pool = getPostgresPool();
    if (!pool) return;
    try {
      await pool.query(
        `INSERT INTO attendance_records (
          id, organization_id, session_id, course_id, classroom_id, student_id, recorded_by, date, status, notes, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        ON CONFLICT (id) DO UPDATE SET
          session_id = EXCLUDED.session_id,
          status = EXCLUDED.status,
          notes = EXCLUDED.notes,
          recorded_by = EXCLUDED.recorded_by,
          updated_at = EXCLUDED.updated_at;`,
        [
          rec.id,
          rec.organizationId,
          sqlNullable(rec.sessionId),
          sqlNullable(rec.courseId),
          rec.classroomId,
          rec.studentId,
          sqlNullable(rec.recordedBy),
          rec.date,
          rec.status,
          sqlNullable(rec.notes),
          rec.createdAt,
          rec.updatedAt,
        ]
      );
    } catch (err: unknown) {
      MemoryAttendanceRepository.handlePersistenceError('persist attendance record', err);
    }
  }

  private static optionalString(value: unknown): string | undefined {
    return value ? String(value) : undefined;
  }

  private static mapSessionRow(db: AttendanceDbHost, row: Record<string, unknown>): AttendanceSession {
    const classroomId = String(row.classroom_id);
    const orgId = String(row.organization_id);
    const classroom = db.getClassroomById(classroomId, orgId);
    const course = lookupOptional(MemoryAttendanceRepository.optionalString(row.course_id), (id: string) => db.getCourseById(id, orgId));
    const openedUser = db.getUserById(String(row.opened_by), orgId);
    const parsedDate = row.date ? new Date(String(row.date)).toISOString().split('T')[0] : String(row.date);

    return {
      id: String(row.id),
      organizationId: orgId,
      classroomId,
      classroomName: classroom?.name,
      courseId: MemoryAttendanceRepository.optionalString(row.course_id),
      courseTitle: course?.title,
      date: parsedDate,
      periodNumber: typeof row.period_number === 'number' ? row.period_number : undefined,
      title: MemoryAttendanceRepository.optionalString(row.title),
      status: row.status as AttendanceSessionStatus,
      openedBy: String(row.opened_by),
      openedByName: openedUser?.fullName,
      presentCount: numericDefault(row.present_count, 0),
      absentCount: numericDefault(row.absent_count, 0),
      lateCount: numericDefault(row.late_count, 0),
      excusedCount: numericDefault(row.excused_count, 0),
      totalStudents: numericDefault(row.total_students, 0),
      createdAt: storedTimestamp(row.created_at as string | Date | null | undefined),
      updatedAt: storedTimestamp(row.updated_at as string | Date | null | undefined),
    };
  }

  private async fetchAndMapAttendanceSessions(
    pool: NonNullable<ReturnType<typeof getPostgresPool>>,
    db: AttendanceDbHost,
    organizationId?: string
  ): Promise<void> {
    const hasOrg = Boolean(organizationId);
    const query = hasOrg
      ? 'SELECT * FROM attendance_sessions WHERE organization_id = $1'
      : 'SELECT * FROM attendance_sessions';
    const params = organizationId ? [organizationId] : [];
    const sessRes = await pool.query(query, params);
    for (const row of sessRes.rows) {
      const session = MemoryAttendanceRepository.mapSessionRow(db, row as Record<string, unknown>);
      this.attendanceSessions.set(session.id, session);
    }
  }

  private static mapRecordRow(db: AttendanceDbHost, row: Record<string, unknown>): AttendanceRecord {
    const studentId = String(row.student_id);
    const orgId = String(row.organization_id);
    const student = db.getUserById(studentId, orgId);
    const classroom = db.getClassroomById(String(row.classroom_id), orgId);
    const recordedUser = lookupOptional(MemoryAttendanceRepository.optionalString(row.recorded_by), (id: string) => db.getUserById(id, orgId));
    const parsedDate = row.date ? new Date(String(row.date)).toISOString().split('T')[0] : String(row.date);

    return {
      id: String(row.id),
      organizationId: orgId,
      sessionId: MemoryAttendanceRepository.optionalString(row.session_id),
      courseId: MemoryAttendanceRepository.optionalString(row.course_id),
      classroomId: String(row.classroom_id),
      classroomName: classroom?.name,
      studentId,
      studentName: student?.fullName,
      studentIdNumber: student?.studentIdNumber,
      recordedBy: String(row.recorded_by || ''),
      recordedByName: recordedUser?.fullName,
      date: parsedDate,
      status: row.status as AttendanceStatus,
      notes: MemoryAttendanceRepository.optionalString(row.notes),
      createdAt: storedTimestamp(row.created_at as string | Date | null | undefined),
      updatedAt: storedTimestamp(row.updated_at as string | Date | null | undefined),
    };
  }

  private async fetchAndMapAttendanceRecords(
    pool: NonNullable<ReturnType<typeof getPostgresPool>>,
    db: AttendanceDbHost,
    organizationId?: string
  ): Promise<void> {
    const hasOrg = Boolean(organizationId);
    const query = hasOrg
      ? 'SELECT * FROM attendance_records WHERE organization_id = $1'
      : 'SELECT * FROM attendance_records';
    const params = organizationId ? [organizationId] : [];
    const recsRes = await pool.query(query, params);
    for (const row of recsRes.rows) {
      const record = MemoryAttendanceRepository.mapRecordRow(db, row as Record<string, unknown>);
      this.attendanceRecords.set(record.id, record);
    }
  }

  async syncAttendanceDataFromPostgres(organizationId?: string): Promise<void> {
    const pool = getPostgresPool();
    if (!pool) return;

    const db = this.getDb();
    try {
      await this.fetchAndMapAttendanceSessions(pool, db, organizationId);
      await this.fetchAndMapAttendanceRecords(pool, db, organizationId);
    } catch (err: unknown) {
      if (process.env.NODE_ENV === 'production') {
        throw err;
      }
      console.error('[PostgreSQL Attendance Sync Warning]:', err instanceof Error ? err.message : String(err));
    }
  }

  // --- Read & Write Methods ---
  getAttendanceSessions(
    organizationId: string,
    filters?: { classroomId?: string; courseId?: string; date?: string; status?: AttendanceSessionStatus }
  ): AttendanceSession[] {
    return Array.from(this.attendanceSessions.values())
      .filter((session) => session.organizationId === organizationId && matchesOptionalFields(session, filters, ['classroomId', 'courseId', 'date', 'status']))
      .sort((sessionA, sessionB) => new Date(sessionB.date).getTime() - new Date(sessionA.date).getTime());
  }

  getAttendanceSessionById(id: string, organizationId: string): AttendanceSession | undefined {
    const session = this.attendanceSessions.get(id);
    if (!session || session.organizationId !== organizationId) return undefined;
    return session;
  }

  private static normalizeSessionCounts(
    data: Omit<AttendanceSession, 'id' | 'createdAt' | 'updatedAt'>
  ): NormalizedAttendanceSessionCounts {
    return {
      presentCount: numericDefault(data.presentCount, 0),
      absentCount: numericDefault(data.absentCount, 0),
      lateCount: numericDefault(data.lateCount, 0),
      excusedCount: numericDefault(data.excusedCount, 0),
      totalStudents: numericDefault(data.totalStudents, 0),
    };
  }

  private static resolveSessionRelatedNames(
    db: AttendanceDbHost,
    data: Omit<AttendanceSession, 'id' | 'createdAt' | 'updatedAt'>
  ): { classroomName?: string; courseTitle?: string; openedByName?: string } {
    const classroom = db.getClassroomById(data.classroomId, data.organizationId);
    const course = lookupOptional(data.courseId, (relatedId: string) => db.getCourseById(relatedId, data.organizationId));
    const openedUser = db.getUserById(data.openedBy, data.organizationId);
    return {
      classroomName: classroom?.name,
      courseTitle: course?.title,
      openedByName: openedUser?.fullName,
    };
  }

  async createAttendanceSession(
    data: Omit<AttendanceSession, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<AttendanceSession> {
    const db = this.getDb();
    const id = `att_sess_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const names = MemoryAttendanceRepository.resolveSessionRelatedNames(db, data);
    const counts = MemoryAttendanceRepository.normalizeSessionCounts(data);

    const now = new Date().toISOString();
    const session: AttendanceSession = {
      ...data,
      ...counts,
      ...names,
      id,
      createdAt: now,
      updatedAt: now,
    };
    await MemoryAttendanceRepository.persistAttendanceSessionToPostgres(session);
    this.attendanceSessions.set(id, session);
    return session;
  }

  async updateAttendanceSession(
    id: string,
    organizationId: string,
    updates: Partial<AttendanceSession>
  ): Promise<AttendanceSession | undefined> {
    const session = this.getAttendanceSessionById(id, organizationId);
    if (!session) return undefined;

    const updated: AttendanceSession = {
      ...session,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    await MemoryAttendanceRepository.persistAttendanceSessionToPostgres(updated);
    this.attendanceSessions.set(id, updated);
    return updated;
  }

  async deleteAttendanceSession(id: string, organizationId: string): Promise<boolean> {
    const session = this.getAttendanceSessionById(id, organizationId);
    if (!session) return false;
    await MemoryAttendanceRepository.deleteAttendanceSessionFromPostgres(id, organizationId);
    this.attendanceSessions.delete(id);
    for (const [recId, rec] of this.attendanceRecords.entries()) {
      if (rec.organizationId === organizationId && rec.sessionId === id) {
        this.attendanceRecords.delete(recId);
      }
    }
    return true;
  }

  getAttendanceRecords(
    organizationId: string,
    filters?: { sessionId?: string; courseId?: string; classroomId?: string; studentId?: string; date?: string; status?: string }
  ): AttendanceRecord[] {
    return Array.from(this.attendanceRecords.values()).filter((record) => record.organizationId === organizationId && matchesOptionalFields(record, filters, ['sessionId', 'courseId', 'classroomId', 'studentId', 'date', 'status']));
  }

  getAttendance(organizationId: string, courseId?: string, classroomId?: string, date?: string): AttendanceRecord[] {
    return this.getAttendanceRecords(organizationId, { courseId, classroomId, date });
  }

  getAttendanceRecordById(id: string, organizationId: string): AttendanceRecord | undefined {
    const attendanceRecord = this.attendanceRecords.get(id);
    if (!attendanceRecord || attendanceRecord.organizationId !== organizationId) return undefined;
    return attendanceRecord;
  }

  private static resolveAttendanceKey(
    organizationId: string,
    rec: Omit<AttendanceRecord, 'id' | 'createdAt'>,
    sessionId: string | undefined
  ): { key: string; effectiveSessionId: string | undefined } {
    const effectiveSessionId = sessionId || rec.sessionId;
    const targetScope = rec.courseId || rec.classroomId;
    const key = effectiveSessionId
      ? `att_${organizationId}_${effectiveSessionId}_${rec.studentId}`
      : `att_${organizationId}_legacy_${targetScope}_${rec.studentId}_${rec.date}`;
    return { key, effectiveSessionId };
  }

  private static incrementAttendanceStats(
    status: string,
    stats: { present: number; absent: number; late: number; excused: number }
  ): void {
    const statKey = status.toLowerCase() as keyof typeof stats;
    if (statKey in stats) {
      stats[statKey]++;
    }
  }

  private async processSingleAttendanceRecord(
    rec: Omit<AttendanceRecord, 'id' | 'createdAt'>,
    organizationId: string,
    sessionId: string | undefined,
    db: AttendanceDbHost,
    now: string,
    stats: { present: number; absent: number; late: number; excused: number }
  ): Promise<AttendanceRecord> {
    const { key, effectiveSessionId } = MemoryAttendanceRepository.resolveAttendanceKey(organizationId, rec, sessionId);
    const student = db.getUserById(rec.studentId, organizationId);
    const classroom = db.getClassroomById(rec.classroomId, organizationId);
    const recordedUser = lookupOptional(rec.recordedBy, (relatedId: string) => db.getUserById(relatedId, organizationId));

    const entry: AttendanceRecord = {
      ...rec,
      id: key,
      organizationId,
      sessionId: effectiveSessionId,
      studentName: student?.fullName || rec.studentName,
      studentIdNumber: student?.studentIdNumber || rec.studentIdNumber,
      classroomName: classroom?.name || rec.classroomName,
      recordedByName: recordedUser?.fullName || rec.recordedByName,
      createdAt: now,
      updatedAt: now,
    };

    await MemoryAttendanceRepository.persistAttendanceRecordToPostgres(entry);
    this.attendanceRecords.set(key, entry);
    MemoryAttendanceRepository.incrementAttendanceStats(rec.status, stats);

    return entry;
  }

  async recordAttendanceBatch(
    organizationId: string,
    records: Omit<AttendanceRecord, 'id' | 'createdAt'>[],
    sessionId?: string
  ): Promise<AttendanceRecord[]> {
    const db = this.getDb();
    const saved: AttendanceRecord[] = [];
    const now = new Date().toISOString();
    const stats = { present: 0, absent: 0, late: 0, excused: 0 };

    for (const rec of records) {
      const entry = await this.processSingleAttendanceRecord(rec, organizationId, sessionId, db, now, stats);
      saved.push(entry);
    }

    const activeSessionId = sessionId || records[0]?.sessionId;
    if (activeSessionId) {
      const session = this.getAttendanceSessionById(activeSessionId, organizationId);
      if (session) {
        session.presentCount = stats.present;
        session.absentCount = stats.absent;
        session.lateCount = stats.late;
        session.excusedCount = stats.excused;
        session.totalStudents = records.length;
        session.updatedAt = now;
        await MemoryAttendanceRepository.persistAttendanceSessionToPostgres(session);
        this.attendanceSessions.set(activeSessionId, session);
      }
    }

    return saved;
  }

  async updateAttendanceRecord(
    id: string,
    organizationId: string,
    updates: Partial<AttendanceRecord>
  ): Promise<AttendanceRecord | undefined> {
    const attendanceRecord = this.getAttendanceRecordById(id, organizationId);
    if (!attendanceRecord) return undefined;

    const updated: AttendanceRecord = {
      ...attendanceRecord,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    await MemoryAttendanceRepository.persistAttendanceRecordToPostgres(updated);
    this.attendanceRecords.set(id, updated);
    return updated;
  }

  getAttendanceSummaryForStudent(
    studentId: string,
    organizationId: string
  ): ReturnType<typeof studentAttendanceSummary> {
    const records = this.getAttendanceRecords(organizationId, { studentId });
    return studentAttendanceSummary(studentId, records);
  }
}
