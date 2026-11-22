import type { Assignment, Submission } from './types.ts';

export interface MemoryAssignmentPorts {
  assignments: Map<string, Assignment>;
  submissions: Map<string, Submission>;
  newId: (prefix: string) => string;
  getStudentName: (studentId: string, organizationId: string) => string | undefined;
}

// Keep seed/reset and cross-domain synchronization on the database-owned Maps.
export class MemoryAssignmentRepository {
  constructor(private readonly ports: MemoryAssignmentPorts) {}

  // Assignments
  getAssignmentsByCourse(courseId: string, organizationId: string): Assignment[] {
    return Array.from(this.ports.assignments.values()).filter(
      (a) => a.organizationId === organizationId && a.courseId === courseId
    );
  }

  getAssignmentsByOrg(organizationId: string): Assignment[] {
    return Array.from(this.ports.assignments.values()).filter((a) => a.organizationId === organizationId);
  }

  getAssignmentById(id: string, organizationId: string): Assignment | undefined {
    const asg = this.ports.assignments.get(id);
    if (!asg || asg.organizationId !== organizationId) return undefined;
    return asg;
  }

  createAssignment(data: Omit<Assignment, 'id' | 'createdAt'>): Assignment {
    const id = this.ports.newId('asg');
    const asg: Assignment = { ...data, id, createdAt: new Date().toISOString() };
    this.ports.assignments.set(id, asg);
    return asg;
  }

  // Submissions
  getSubmissionsByAssignment(assignmentId: string, organizationId: string): Submission[] {
    return Array.from(this.ports.submissions.values()).filter(
      (s) => s.organizationId === organizationId && s.assignmentId === assignmentId
    );
  }

  getSubmissionByStudent(assignmentId: string, studentId: string, organizationId: string): Submission | undefined {
    return Array.from(this.ports.submissions.values()).find(
      (s) => s.organizationId === organizationId && s.assignmentId === assignmentId && s.studentId === studentId
    );
  }

  getSubmissionsByStudent(studentId: string, organizationId: string): Submission[] {
    return Array.from(this.ports.submissions.values()).filter(
      (s) => s.organizationId === organizationId && s.studentId === studentId
    );
  }

  hasSubmissionReferencingFile(fileAttachmentUrl: string, organizationId: string): boolean {
    return Array.from(this.ports.submissions.values()).some(
      (s) => s.organizationId === organizationId && s.fileAttachmentUrl === fileAttachmentUrl
    );
  }

  submitAssignment(data: Omit<Submission, 'id' | 'submittedAt'>): Submission {
    const existing = this.getSubmissionByStudent(data.assignmentId, data.studentId, data.organizationId);
    const now = new Date().toISOString();
    const studentName = this.ports.getStudentName(data.studentId, data.organizationId);

    if (existing) {
      if (existing.score !== undefined && existing.score !== null) {
        throw new Error('SUBMISSION_ALREADY_GRADED');
      }
      const updated: Submission = {
        ...existing,
        submissionText: data.submissionText,
        fileAttachmentUrl: data.fileAttachmentUrl,
        submittedAt: now,
      };
      this.ports.submissions.set(existing.id, updated);
      return updated;
    }

    const id = this.ports.newId('sub');
    const sub: Submission = {
      organizationId: data.organizationId,
      assignmentId: data.assignmentId,
      studentId: data.studentId,
      submissionText: data.submissionText,
      fileAttachmentUrl: data.fileAttachmentUrl,
      id,
      studentName,
      submittedAt: now,
    };
    this.ports.submissions.set(id, sub);
    return sub;
  }

  gradeSubmission(
    submissionId: string,
    organizationId: string,
    score: number,
    teacherFeedback?: string
  ): Submission | undefined {
    const sub = this.ports.submissions.get(submissionId);
    if (!sub || sub.organizationId !== organizationId) return undefined;
    const updated: Submission = {
      ...sub,
      score,
      teacherFeedback,
      gradedAt: new Date().toISOString(),
    };
    this.ports.submissions.set(submissionId, updated);
    return updated;
  }

}
