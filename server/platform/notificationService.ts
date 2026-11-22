import { identity } from './identity/index.ts';
import { db } from './db.ts';
import { listParentStudentLinks } from './parentLinkPersistence.ts';
import { emailService } from './emailService.ts';
import { notificationPersistence } from './notificationPersistence.ts';
import { getPostgresPool } from '../../src/db/postgres.ts';
import { getStudentEnrollments } from './studentPersistence.ts';
import type {
  NotificationItem,
  NotificationType,
  NotificationChannel,
  UserRole,
} from './types.ts';

export interface SendNotificationOptions {
  organizationId: string;
  recipientId: string;
  recipientRole?: UserRole;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  channels?: NotificationChannel[];
}

export interface BroadcastNotificationOptions {
  organizationId: string;
  targetRole?: UserRole;
  classroomId?: string;
  title: string;
  body: string;
  channels?: NotificationChannel[];
  data?: Record<string, unknown>;
  /** Server-resolved recipients; never copied from an API request body. */
  recipients?: Array<{ id: string; role: UserRole }>;
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });

const resolveEnrolledStudentIds = async (
  organizationId: string,
  classroomId: string,
): Promise<string[]> => {
  const pool = getPostgresPool();
  if (pool) {
    const client = await pool.connect();
    try {
      const enrollments = await getStudentEnrollments(client, organizationId, {
        classroomId,
        status: 'ACTIVE',
      });
      return enrollments.map((e) => e.studentId);
    } finally {
      client.release();
    }
  }

  const memoryEnrollments = db.getStudentEnrollments(organizationId, {
    classroomId,
    status: 'ACTIVE',
  });
  if (memoryEnrollments.length > 0) {
    return memoryEnrollments.map((e) => e.studentId);
  }

  const users = await identity.getUsersByOrg(organizationId, 'STUDENT');
  return users
    .filter((s) => s.isActive && s.classroomId === classroomId)
    .map((s) => s.id);
};

export class NotificationService {
  /**
   * Send notification to an individual recipient across configured channels
   */
  public static async send(options: SendNotificationOptions): Promise<NotificationItem> {
    const channels = options.channels || ['IN_APP'];

    // 1. Create In-App Notification (Database persistence)
    const notification = await notificationPersistence.create({
      organizationId: options.organizationId,
      recipientId: options.recipientId,
      recipientRole: options.recipientRole,
      type: options.type,
      title: options.title,
      body: options.body,
      data: options.data,
      channels,
    });

    // 2. Multi-channel dispatch (Email)
    if (channels.includes('EMAIL')) {
      try {
        const user = (await identity.getUserById(options.recipientId, options.organizationId));
        if (user && user.email) {
          const org = (await identity.getOrganizationById(options.organizationId));
          const delivery = await emailService.sendMail({
            to: user.email,
            subject: `[${org?.name || 'ارتقاء'}] ${options.title}`,
            text: `${options.body}\n\nمنصة ارتقاء التعليمية الذكية`,
            html: `
              <div dir="rtl" style="font-family: sans-serif; padding: 20px; color: #1e293b;">
                <h2 style="color: #0f766e;">${escapeHtml(options.title)}</h2>
                <p style="font-size: 16px; line-height: 1.6;">${escapeHtml(options.body).replace(/\r?\n/g, '<br>')}</p>
                <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
                <p style="font-size: 12px; color: #64748b;">هذا إشعار تلقائي من منصة ارتقاء التعليمية الذكية.</p>
              </div>
            `,
          });
          if (!delivery.success) {
            console.warn('[NotificationService] Email delivery failed');
          }
        }
      } catch {
        console.warn('[NotificationService] Email delivery failed');
      }
    }

    // SMS and WhatsApp are not delivered by this service. The persisted
    // channel preference must never be interpreted as delivery confirmation.

    return notification;
  }

  /**
   * Broadcast notification to multiple recipients (e.g. classroom or role-scoped)
   */
  public static async broadcast(options: BroadcastNotificationOptions): Promise<{ count: number }> {
    let targetUsers = options.recipients ?? (await identity.getUsersByOrg(options.organizationId)).filter(user => user.isActive);

    if (options.targetRole) {
      targetUsers = targetUsers.filter((u) => u.role === options.targetRole);
    }

    if (options.classroomId && !options.recipients) {
      const activeEnrollmentIds = new Set(
        db.getStudentEnrollments(options.organizationId, { classroomId: options.classroomId, status: 'ACTIVE' })
          .map((e) => e.studentId)
      );
      targetUsers = targetUsers.filter((u) =>
        activeEnrollmentIds.has(u.id) || ('classroomId' in u && u.classroomId === options.classroomId)
      );
    }

    let sentCount = 0;
    for (const user of targetUsers) {
      await this.send({
        organizationId: options.organizationId,
        recipientId: user.id,
        recipientRole: user.role,
        type: 'ANNOUNCEMENT',
        title: options.title,
        body: options.body,
        channels: options.channels || ['IN_APP'],
        data: options.data,
      });
      sentCount++;
    }

    return { count: sentCount };
  }

  /**
   * Event Hook: Triggered when a new assignment is created
   */
  public static async onAssignmentCreated(
    organizationId: string,
    courseId: string,
    assignmentTitle: string
  ): Promise<void> {
    const course = db.getCourseById(courseId, organizationId);
    if (!course || !course.classroomId) return;

    const studentIds = await resolveEnrolledStudentIds(organizationId, course.classroomId);
    if (studentIds.length === 0) return;

    const uniqueStudentIds = Array.from(new Set(studentIds));
    for (const studentId of uniqueStudentIds) {
      await this.send({
        organizationId,
        recipientId: studentId,
        recipientRole: 'STUDENT',
        type: 'ASSIGNMENT_CREATED',
        title: `واجب جديد في مقرر: ${course.title}`,
        body: `تم نشر واجب جديد بعنوان "${assignmentTitle}". يرجى مراجعته وتسليمه في الموعد المحدد.`,
        channels: ['IN_APP', 'EMAIL'],
        data: { courseId },
      });
    }
  }

  /**
   * Event Hook: Triggered when a student's submission is graded
   */
  public static async onSubmissionGraded(
    organizationId: string,
    studentId: string,
    assignmentTitle: string,
    score: number,
    maxScore: number
  ): Promise<void> {
    // Notify student
    await this.send({
      organizationId,
      recipientId: studentId,
      recipientRole: 'STUDENT',
      type: 'SUBMISSION_GRADED',
      title: `تم رصد درجة: ${assignmentTitle}`,
      body: `حصلت على ${score} من ${maxScore} في واجب "${assignmentTitle}".`,
      channels: ['IN_APP'],
    });

    // Notify parents
    const parentLinks = await listParentStudentLinks(organizationId, { studentId });
    for (const link of parentLinks) {
      await this.send({
        organizationId,
        recipientId: link.parentId,
        recipientRole: 'PARENT',
        type: 'SUBMISSION_GRADED',
        title: `رصد درجة لابنكم: ${assignmentTitle}`,
        body: `تم رصد درجة الطالب في واجب "${assignmentTitle}": ${score}/${maxScore}.`,
        channels: ['IN_APP', 'EMAIL'],
      });
    }
  }

  /**
   * Event Hook: Triggered when student absence or tardiness is recorded
   */
  public static async onAttendanceLogged(
    organizationId: string,
    studentId: string,
    status: 'ABSENT' | 'LATE',
    date: string
  ): Promise<void> {
    const student = (await identity.getUserById(studentId, organizationId));
    const parentLinks = await listParentStudentLinks(organizationId, { studentId });

    for (const link of parentLinks) {
      const isAbsent = status === 'ABSENT';
      await this.send({
        organizationId,
        recipientId: link.parentId,
        recipientRole: 'PARENT',
        type: isAbsent ? 'ATTENDANCE_ABSENT' : 'ATTENDANCE_LATE',
        title: isAbsent ? 'إشعار غياب طالب' : 'إشعار تأخر طالب عن الحصة',
        body: `نحيطكم علماً بأنه تم تسجيل حالة (${isAbsent ? 'غياب' : 'تأخر'}) للطالب ${
          student?.fullName || ''
        } بتاريخ ${date}.`,
        channels: ['IN_APP', 'SMS', 'EMAIL'],
      });
    }
  }
}

export const notificationService = new NotificationService();

