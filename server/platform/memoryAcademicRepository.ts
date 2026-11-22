import type { AcademicYear, Term, GradeLevel, Classroom, Subject } from './types.ts';
import { clearOtherCurrentRecords, matchesOptionalFields } from './memoryReadModelSupport.ts';

export interface MemoryAcademicPorts {
  academicYears: Map<string, AcademicYear>;
  terms: Map<string, Term>;
  gradeLevels: Map<string, GradeLevel>;
  classrooms: Map<string, Classroom>;
  subjects: Map<string, Subject>;
  newId: (prefix: string) => string;
  hasYearEnrollments: (organizationId: string, academicYearId: string) => boolean;
  hasTermCourses: (organizationId: string, termId: string) => boolean;
  hasTermAssessments: (organizationId: string, termId: string) => boolean;
}

// Match PostgreSQL patch semantics: only defined, writable fields are applied.
const academicPatch = <T extends object>(updates: Partial<T>, fields: readonly (keyof T)[]): Partial<T> => {
  const patch: Partial<T> = {};
  for (const field of fields) {
    if (updates[field] !== undefined) patch[field] = updates[field];
  }
  return patch;
};


// Keep calendar invariants aligned with the PostgreSQL adapter.
const assertYearDates = (startDate: string, endDate: string): void => {
  if (startDate > endDate) throw new Error('INVALID_YEAR_DATES');
};

const assertTermWithinYear = (term: Pick<Term, 'academicYearId' | 'startDate' | 'endDate'>, organizationId: string, years: Map<string, AcademicYear>): void => {
  const year = years.get(term.academicYearId);
  if (!year || year.organizationId !== organizationId) throw new Error('ACADEMIC_YEAR_NOT_FOUND');
  if (term.startDate > term.endDate || term.startDate < year.startDate || term.endDate > year.endDate) {
    throw new Error('TERM_OUTSIDE_ACADEMIC_YEAR');
  }
};

// The database facade owns Maps, seed/reset and cross-domain synchronization.
export class MemoryAcademicRepository {
  constructor(private readonly ports: MemoryAcademicPorts) {}

  getAcademicYears(organizationId: string): AcademicYear[] {
    return Array.from(this.ports.academicYears.values()).filter((y) => y.organizationId === organizationId);
  }

  getCurrentAcademicYear(organizationId: string): AcademicYear | undefined {
    return Array.from(this.ports.academicYears.values()).find((y) => y.organizationId === organizationId && y.isCurrent);
  }

  getAcademicYearById(id: string, organizationId: string): AcademicYear | undefined {
    const item = this.ports.academicYears.get(id);
    if (!item || item.organizationId !== organizationId) return undefined;
    return item;
  }

  createAcademicYear(data: Omit<AcademicYear, 'id'>): AcademicYear {
    assertYearDates(data.startDate, data.endDate);
    const id = this.ports.newId('year');
    const item: AcademicYear = { ...data, id };
    if (item.isCurrent) {
      // Set all other academic years in this org to isCurrent = false
      clearOtherCurrentRecords(this.ports.academicYears, data.organizationId, id);
    }
    this.ports.academicYears.set(id, item);
    return item;
  }

  updateAcademicYear(id: string, organizationId: string, updates: Partial<AcademicYear>): AcademicYear | undefined {
    const item = this.getAcademicYearById(id, organizationId);
    if (!item) return undefined;
    const updated: AcademicYear = { ...item, ...academicPatch(updates, ['name', 'startDate', 'endDate', 'isCurrent']) };
    assertYearDates(updated.startDate, updated.endDate);
    if (this.getTerms(organizationId, id).some(term => term.startDate < updated.startDate || term.endDate > updated.endDate)) {
      throw new Error('YEAR_CONTAINS_TERMS');
    }
    if (updates.isCurrent) {
      clearOtherCurrentRecords(this.ports.academicYears, organizationId, id);
    }
    this.ports.academicYears.set(id, updated);
    return updated;
  }

  deleteAcademicYear(id: string, organizationId: string): boolean {
    const item = this.getAcademicYearById(id, organizationId);
    if (!item) return false;
    if (this.getTerms(organizationId, id).length > 0) throw new Error('ACADEMIC_YEAR_HAS_TERMS');
    if (this.ports.hasYearEnrollments(organizationId, id)) throw new Error('ACADEMIC_YEAR_HAS_ENROLLMENTS');
    this.ports.academicYears.delete(id);
    return true;
  }

  getTerms(organizationId: string, academicYearId?: string): Term[] {
    return Array.from(this.ports.terms.values()).filter((t) => t.organizationId === organizationId && matchesOptionalFields(t, { academicYearId }, ['academicYearId']));
  }

  getTermById(id: string, organizationId: string): Term | undefined {
    const item = this.ports.terms.get(id);
    if (!item || item.organizationId !== organizationId) return undefined;
    return item;
  }

  createTerm(data: Omit<Term, 'id'>): Term {
    assertTermWithinYear(data, data.organizationId, this.ports.academicYears);
    const id = this.ports.newId('term');
    const item: Term = { ...data, id };
    if (item.isCurrent) {
      clearOtherCurrentRecords(this.ports.terms, data.organizationId, id);
    }
    this.ports.terms.set(id, item);
    return item;
  }

  updateTerm(id: string, organizationId: string, updates: Partial<Term>): Term | undefined {
    const item = this.getTermById(id, organizationId);
    if (!item) return undefined;
    const updated: Term = { ...item, ...academicPatch(updates, ['academicYearId', 'name', 'startDate', 'endDate', 'isCurrent']) };
    assertTermWithinYear(updated, organizationId, this.ports.academicYears);
    if (updates.isCurrent) {
      clearOtherCurrentRecords(this.ports.terms, organizationId, id);
    }
    this.ports.terms.set(id, updated);
    return updated;
  }

  deleteTerm(id: string, organizationId: string): boolean {
    const item = this.getTermById(id, organizationId);
    if (!item) return false;
    if (this.ports.hasTermCourses(organizationId, id)) throw new Error('TERM_HAS_COURSES');
    if (this.ports.hasTermAssessments(organizationId, id)) throw new Error('TERM_HAS_ASSESSMENTS');
    this.ports.terms.delete(id);
    return true;
  }

  getGradeLevels(organizationId: string): GradeLevel[] {
    return Array.from(this.ports.gradeLevels.values())
      .filter((g) => g.organizationId === organizationId)
      .sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  }

  getGradeLevelById(id: string, organizationId: string): GradeLevel | undefined {
    const gl = this.ports.gradeLevels.get(id);
    if (!gl || gl.organizationId !== organizationId) return undefined;
    return gl;
  }

  createGradeLevel(data: Omit<GradeLevel, 'id'>): GradeLevel {
    const id = this.ports.newId('grade');
    const item: GradeLevel = { ...data, id };
    this.ports.gradeLevels.set(id, item);
    return item;
  }

  updateGradeLevel(id: string, organizationId: string, updates: Partial<GradeLevel>): GradeLevel | undefined {
    const gl = this.getGradeLevelById(id, organizationId);
    if (!gl) return undefined;
    const updated: GradeLevel = { ...gl, ...academicPatch(updates, ['name', 'sequenceOrder']) };
    this.ports.gradeLevels.set(id, updated);
    return updated;
  }

  deleteGradeLevel(id: string, organizationId: string): boolean {
    const gl = this.getGradeLevelById(id, organizationId);
    if (!gl) return false;
    this.ports.gradeLevels.delete(id);
    return true;
  }

  getClassrooms(organizationId: string, gradeLevelId?: string): Classroom[] {
    return Array.from(this.ports.classrooms.values()).filter((c) => c.organizationId === organizationId && matchesOptionalFields(c, { gradeLevelId }, ['gradeLevelId']));
  }

  getClassroomById(id: string, organizationId: string): Classroom | undefined {
    const classroom = this.ports.classrooms.get(id);
    if (!classroom || classroom.organizationId !== organizationId) return undefined;
    return classroom;
  }

  createClassroom(data: Omit<Classroom, 'id'>): Classroom {
    const id = this.ports.newId('class');
    const item: Classroom = { ...data, id };
    this.ports.classrooms.set(id, item);
    return item;
  }

  updateClassroom(id: string, organizationId: string, updates: Partial<Classroom>): Classroom | undefined {
    const classroom = this.getClassroomById(id, organizationId);
    if (!classroom) return undefined;
    const updated: Classroom = { ...classroom, ...academicPatch(updates, ['gradeLevelId', 'name', 'capacity']) };
    this.ports.classrooms.set(id, updated);
    return updated;
  }

  deleteClassroom(id: string, organizationId: string): boolean {
    const classroom = this.getClassroomById(id, organizationId);
    if (!classroom) return false;
    this.ports.classrooms.delete(id);
    return true;
  }

  getSubjects(organizationId: string): Subject[] {
    return Array.from(this.ports.subjects.values()).filter((s) => s.organizationId === organizationId);
  }

  getSubjectById(id: string, organizationId: string): Subject | undefined {
    const subject = this.ports.subjects.get(id);
    if (!subject || subject.organizationId !== organizationId) return undefined;
    return subject;
  }

  createSubject(data: Omit<Subject, 'id'>): Subject {
    const id = this.ports.newId('sub');
    const item: Subject = { ...data, id };
    this.ports.subjects.set(id, item);
    return item;
  }

  updateSubject(id: string, organizationId: string, updates: Partial<Subject>): Subject | undefined {
    const subject = this.getSubjectById(id, organizationId);
    if (!subject) return undefined;
    const updated: Subject = { ...subject, ...academicPatch(updates, ['name', 'code', 'color', 'description']) };
    this.ports.subjects.set(id, updated);
    return updated;
  }

  deleteSubject(id: string, organizationId: string): boolean {
    const subject = this.getSubjectById(id, organizationId);
    if (!subject) return false;
    this.ports.subjects.delete(id);
    return true;
  }

}
