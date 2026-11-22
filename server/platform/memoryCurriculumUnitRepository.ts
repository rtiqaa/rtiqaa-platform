import type { Course, CurriculumUnit } from './types.ts';

export interface CurriculumUnitPorts {
  units: Pick<Map<string, CurriculumUnit>, 'get' | 'set' | 'values' | 'delete'>;
  getCourse: (id: string) => Readonly<Pick<Course, 'organizationId' | 'title'>> | undefined;
  detachLinks: (unitId: string, organizationId: string) => void;
  newId: () => string;
}

// Executes the memory domain lifecycle. The host owns the store and cross-domain links.
export class MemoryCurriculumUnitRepository {
  constructor(private readonly ports: CurriculumUnitPorts) {}

  getUnitsByCourse(courseId: string, orgId: string): CurriculumUnit[] {
    const course = this.ports.getCourse(courseId);
    if (!course || course.organizationId !== orgId) return [];

    return Array.from(this.ports.units.values())
      .filter((u) => u.organizationId === orgId && u.courseId === courseId)
      .map((u) => ({
        ...u,
        courseTitle: course.title,
      }))
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }

  getUnitById(unitId: string, orgId: string): CurriculumUnit | undefined {
    const unit = this.ports.units.get(unitId);
    if (!unit || unit.organizationId !== orgId) return undefined;
    const course = this.ports.getCourse(unit.courseId);
    return {
      ...unit,
      courseTitle: course?.title,
    };
  }

  createUnit(data: Omit<CurriculumUnit, 'id' | 'createdAt' | 'updatedAt'>): CurriculumUnit {
    const id = this.ports.newId();
    const now = new Date().toISOString();
    const course = this.ports.getCourse(data.courseId);
    const unit: CurriculumUnit = {
      ...data,
      id,
      courseTitle: course?.title,
      createdAt: now,
      updatedAt: now,
    };
    this.ports.units.set(id, unit);
    return unit;
  }

  updateUnit(id: string, orgId: string, updates: Partial<CurriculumUnit>): CurriculumUnit | undefined {
    const unit = this.getUnitById(id, orgId);
    if (!unit) return undefined;
    const updated: CurriculumUnit = {
      ...unit,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.ports.units.set(id, updated);
    return updated;
  }

  deleteUnit(id: string, orgId: string): boolean {
    const unit = this.getUnitById(id, orgId);
    if (!unit) return false;
    this.ports.detachLinks(id, orgId);
    this.ports.units.delete(id);
    this.getUnitsByCourse(unit.courseId, orgId).forEach((remaining, idx) => {
      this.updateUnit(remaining.id, orgId, { orderIndex: idx + 1 });
    });
    return true;
  }

  reorderUnits(courseId: string, orgId: string, unitIds: string[]): CurriculumUnit[] | undefined {
    const current = this.getUnitsByCourse(courseId, orgId);
    if (
      current.length !== unitIds.length ||
      new Set(unitIds).size !== unitIds.length ||
      !unitIds.every((id) => current.some((u) => u.id === id))
    ) {
      return undefined;
    }
    unitIds.forEach((id, index) => {
      this.updateUnit(id, orgId, { orderIndex: index + 1 });
    });
    return this.getUnitsByCourse(courseId, orgId);
  }
}
