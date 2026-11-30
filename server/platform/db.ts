import { MemoryAssignmentRepository } from './memoryAssignmentRepository.ts';
import { MemoryAcademicRepository } from './memoryAcademicRepository.ts';
import {
  matchesOptionalFields, lookupOptional, relatedValue, sqlNullable,
  storedTimestamp, numericDefault, matchesSearch,
  deleteCourseItems,
} from './memoryReadModelSupport.ts';
import { averageSubmissionScore } from './studentDossierReadModels.ts';
import { MemoryCurriculumUnitRepository } from './memoryCurriculumUnitRepository.ts';
import { MemoryAttendanceRepository } from './memoryAttendanceRepository.ts';
import { MemoryAIRepository } from './memoryAIRepository.ts';
import { MemoryStorageRepository } from './memoryStorageRepository.ts';
import { buildEvaluationItems, letterGradeForPercentage } from './evaluationReadModels.ts';
import { attendanceStatistics, studentAttendanceSummary } from './attendanceReadModels.ts';
import { selectLibraryResources, summarizeLibraryResources } from './libraryReadModels.ts';
import { canViewLibraryResource, pickLibraryResourceUpdates } from './libraryResourceSecurity.ts';
import crypto from 'node:crypto';
import type {
  Organization,
  User,
  AcademicYear,
  Term,
  GradeLevel,
  Classroom,
  Subject,
  Course,
  Lesson,
  Assignment,
  Submission,
  AttendanceRecord,
  AttendanceSession,
  AttendanceSessionStatus,
  Assessment,
  AssessmentCategory,
  AssessmentStatus,
  AssessmentGrade,
  StudentAssessmentItem,
  StudentCoursePerformance,
  StudentAcademicPerformanceSummary,
  GradebookMatrix,
  GradebookMatrixRow,
  GradebookMatrixStudentScore,
  AuditLog,
  Invitation,
  OrganizationMembership,
  StudentProfile,
  ParentLinkToken,
  PasswordResetToken,
  EmailVerificationToken,
  PhoneVerificationOtp,
  OAuthState,
  AuthProviderType,
  AIConversation,
  AIMessage,
  AIUsageRecord,
  AIDocumentChunk,
  AIUsageSummary,
  TeacherAssignment,
  StudentEnrollment,
  ParentStudentLink,
  TeacherAssignmentRole,
  StudentEnrollmentStatus,
  StudentRecord,
  StudentBehaviorRecord,
  StudentLifecycleEvent,
  StudentDossier,
  StudentLifecycleStatus,
  StudentBehaviorType,
  StudentGender,
  StudentBloodType,
  StorageObjectMetadata,
  StorageResourceType,
  NotificationItem,
  NotificationType,
  NotificationChannel,
  CurriculumUnit,
  LibraryResource,
  ResourceActivity,
  LibraryStats,
  LibraryResourceType,
  LibraryResourceVisibility,
  LibraryResourceStatus,
  ResourceActivityAction,
} from './types.ts';
import { checkPostgresConnection, getPostgresPool, withTenantClient } from '../../src/db/postgres.ts';
import type { PostgresStatus } from '../../src/db/postgres.ts';
import { seedInitialData } from './seedData.ts';

// In-Memory & PostgreSQL Dual Storage Engine

const generateId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;

type LibraryRoleFilter = {
  role?: string;
  userId?: string;
  enrolledCourseIds?: string[];
  enrolledGradeLevelIds?: string[];
  courseGradePairs?: Array<[string, string]>;
  hasActiveEnrollment?: boolean;
};

const filterStudentLibraryResources = (resources: LibraryResource[], filter: LibraryRoleFilter): LibraryResource[] => {
  const viewer = { id: filter.userId ?? '', role: filter.role ?? '' };
  const scope = {
    enrolledCourseIds: new Set(filter.enrolledCourseIds ?? []),
    enrolledGradeLevelIds: new Set(filter.enrolledGradeLevelIds ?? []),
    courseGradePairs: filter.courseGradePairs,
    hasActiveEnrollment: filter.hasActiveEnrollment !== false,
  };
  return resources.filter((resource) => canViewLibraryResource(resource, viewer, scope));
};

const filterLibraryResourcesByRole = (
  resources: LibraryResource[],
  filter: LibraryRoleFilter | undefined,
): LibraryResource[] => {
  if (!filter?.role) return resources;
  if (['STUDENT', 'PARENT'].includes(filter.role)) return filterStudentLibraryResources(resources, filter);
  if (filter.role === 'TEACHER') {
    return resources.filter((resource) => resource.visibility !== 'PRIVATE' || resource.uploadedBy === filter.userId);
  }
  return resources;
};

class PlatformDatabase {
  private organizations: Map<string, Organization> = new Map();
  private users: Map<string, User> = new Map();
  private academicYears: Map<string, AcademicYear> = new Map();
  private terms: Map<string, Term> = new Map();
  private gradeLevels: Map<string, GradeLevel> = new Map();
  private classrooms: Map<string, Classroom> = new Map();
  private subjects: Map<string, Subject> = new Map();
  private readonly academicRepository = new MemoryAcademicRepository({
    academicYears: this.academicYears,
    terms: this.terms,
    gradeLevels: this.gradeLevels,
    classrooms: this.classrooms,
    subjects: this.subjects,
    newId: generateId,
    hasYearEnrollments: (organizationId, academicYearId) => this.getStudentEnrollments(organizationId, { academicYearId }).length > 0,
    hasTermCourses: (organizationId, termId) => this.getCourses(organizationId).some(course => course.termId === termId),
    hasTermAssessments: (organizationId, termId) => this.getAssessments(organizationId, { termId }).length > 0,
  });
  private courses: Map<string, Course> = new Map();
  private lessons: Map<string, Lesson> = new Map();
  private assignments: Map<string, Assignment> = new Map();
  private submissions: Map<string, Submission> = new Map();
  private readonly assignmentRepository = new MemoryAssignmentRepository({
    assignments: this.assignments,
    submissions: this.submissions,
    newId: generateId,
    getStudentName: (studentId, organizationId) => this.getUserById(studentId, organizationId)?.fullName,
  });
  private attendanceSessions: Map<string, AttendanceSession> = new Map();
  private attendanceRecords: Map<string, AttendanceRecord> = new Map();
  private assessments: Map<string, Assessment> = new Map();
  private assessmentGrades: Map<string, AssessmentGrade> = new Map();
  private storageObjects: Map<string, StorageObjectMetadata> = new Map();
  private auditLogs: Map<string, AuditLog> = new Map();
  private invitations: Map<string, Invitation> = new Map();
  private organizationMemberships: Map<string, OrganizationMembership> = new Map();
  private studentProfiles: Map<string, StudentProfile> = new Map();
  private parentLinkTokens: Map<string, ParentLinkToken> = new Map();
  private passwordResetTokens: Map<string, PasswordResetToken> = new Map();
  private emailVerificationTokens: Map<string, EmailVerificationToken> = new Map();
  private phoneVerificationOtps: Map<string, PhoneVerificationOtp> = new Map();
  private oauthStates: Map<string, OAuthState> = new Map();
  private aiConversations: Map<string, AIConversation> = new Map();
  private aiMessages: Map<string, AIMessage> = new Map();
  private aiUsageRecords: Map<string, AIUsageRecord> = new Map();
  private aiDocumentChunks: Map<string, AIDocumentChunk> = new Map();
  private teacherAssignments: Map<string, TeacherAssignment> = new Map();
  private studentEnrollments: Map<string, StudentEnrollment> = new Map();
  private parentStudentLinks: Map<string, ParentStudentLink> = new Map();
  private studentRecords: Map<string, StudentRecord> = new Map();
  private studentBehaviorRecords: Map<string, StudentBehaviorRecord> = new Map();
  private studentLifecycleEvents: Map<string, StudentLifecycleEvent> = new Map();
  private notifications: Map<string, NotificationItem> = new Map();
  private curriculumUnits: Map<string, CurriculumUnit> = new Map();
  private libraryResources: Map<string, LibraryResource> = new Map();
  private resourceActivities: Map<string, ResourceActivity> = new Map();

  private readonly curriculumUnitRepository = new MemoryCurriculumUnitRepository({
    units: this.curriculumUnits,
    getCourse: id => this.courses.get(id),
    detachLinks: (id, orgId) => this.detachCurriculumUnitLinks(id, orgId),
    newId: () => generateId('unit'),
  });

  private readonly aiRepository = new MemoryAIRepository({
    conversations: this.aiConversations,
    messages: this.aiMessages,
    usageRecords: this.aiUsageRecords,
    documentChunks: this.aiDocumentChunks,
  });

  private readonly storageRepository = new MemoryStorageRepository({
    storageObjects: this.storageObjects,
    getPool: () => PlatformDatabase.getPersistencePool(),
  });

  private readonly attendanceRepository = new MemoryAttendanceRepository(
    this.attendanceSessions,
    this.attendanceRecords,
    () => this
  );

  constructor() {
    if (process.env.NODE_ENV !== 'production') this.seedInitialData();
  }

  // --- Engine Status Check ---
  async getEngineStatus(): Promise<PostgresStatus> {
    return await checkPostgresConnection();
  }

  // --- Seed realistic Multi-Tenant Data ---
  private seedInitialData() {
    seedInitialData({
      setOrganization: (id, v) => this.organizations.set(id, v),
      setUser: (id, v) => this.users.set(id, v),
      getUsers: () => Array.from(this.users.values()),
      setAcademicYear: (id, v) => this.academicYears.set(id, v),
      setTerm: (id, v) => this.terms.set(id, v),
      setGradeLevel: (id, v) => this.gradeLevels.set(id, v),
      setClassroom: (id, v) => this.classrooms.set(id, v),
      setSubject: (id, v) => this.subjects.set(id, v),
      setCourse: (id, v) => this.courses.set(id, v),
      setLesson: (id, v) => this.lessons.set(id, v),
      getLesson: (id) => this.lessons.get(id),
      setAssignment: (id, v) => this.assignments.set(id, v),
      setSubmission: (id, v) => this.submissions.set(id, v),
      setAttendanceSession: (id, v) => this.attendanceSessions.set(id, v),
      setAttendanceRecord: (id, v) => this.attendanceRecords.set(id, v),
      getAttendanceRecord: (id) => this.attendanceRecords.get(id),
      setAssessment: (id, v) => this.assessments.set(id, v),
      setAssessmentGrade: (id, v) => this.assessmentGrades.set(id, v),
      setTeacherAssignment: (id, v) => this.teacherAssignments.set(id, v),
      setStudentEnrollment: (id, v) => this.studentEnrollments.set(id, v),
      setStudentRecord: (id, v) => this.studentRecords.set(id, v),
      setStudentBehaviorRecord: (id, v) => this.studentBehaviorRecords.set(id, v),
      setStudentLifecycleEvent: (id, v) => this.studentLifecycleEvents.set(id, v),
      setParentStudentLink: (id, v) => this.parentStudentLinks.set(id, v),
      setCurriculumUnit: (id, v) => this.curriculumUnits.set(id, v),
      setLibraryResource: (id, v) => this.libraryResources.set(id, v),
      setResourceActivity: (id, v) => this.resourceActivities.set(id, v),
      addMembership: (data) => this.addMembership(data),
      createNotification: (data) => this.createNotification(data),
    });
  }

  // --- Multi-Tenant Query Helpers (Row-Level Security Enforcement) ---

  // Organizations
  getOrganizationById(orgId: string): Organization | undefined {
    return this.organizations.get(orgId);
  }

  getOrganizationBySlug(slug: string): Organization | undefined {
    return Array.from(this.organizations.values()).find((o) => o.slug === slug || o.id === slug);
  }

  getAllOrganizations(): Organization[] {
    return Array.from(this.organizations.values());
  }

  updateOrganization(id: string,updates: Partial<Organization>): Organization | undefined {
    const org=this.organizations.get(id);
    if (!org) return undefined;
    const updated={...org,...updates,updatedAt:new Date().toISOString()};
    this.organizations.set(id,updated);
    return updated;
  }

  createOrganization(data: Omit<Organization, 'id' | 'createdAt' | 'updatedAt'>): Organization {
    const id = `org_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();
    const org: Organization = { ...data, id, createdAt: now, updatedAt: now };
    this.organizations.set(id, org);
    return org;
  }

  // Users (RLS Enforced by tenant organizationId)
  findUserByEmail(email: string, organizationId?: string): User | undefined {
    const normalized = email.trim().toLowerCase();
    const user = Array.from(this.users.values()).find((candidate) => candidate.email.trim().toLowerCase() === normalized);
    if (!user) return undefined;
    // A global identity can join multiple tenants without changing users.organizationId.
    // The memory adapter must mirror PostgreSQL's membership-scoped lookup.
    return organizationId ? this.getUserById(user.id, organizationId) : user;
  }

  findUserByPhone(phone: string, organizationId?: string): User | undefined {
    const normalized = phone.trim();
    const matches = Array.from(this.users.values()).filter((candidate) => candidate.phone?.trim() === normalized);
    // Ambiguous phone identities must not select the first match, as in PostgreSQL.
    if (matches.length !== 1) return undefined;
    return organizationId ? this.getUserById(matches[0].id, organizationId) : matches[0];
  }

  findUserByGoogleId(googleId: string): User | undefined {
    const trimmed = googleId.trim();
    return Array.from(this.users.values()).find((u) => u.googleId === trimmed);
  }

  getUserById(userId: string, organizationId?: string): User | undefined {
    const user = this.users.get(userId);
    if (!user) return undefined;
    if (!organizationId) return user;
    const membership = this.getMembership(userId, organizationId);
    return membership ? {
      ...user,
      organizationId,
      role: membership.role,
      isActive: user.isActive && membership.status === 'ACTIVE',
      membershipStatus: membership.status,
      globalAccountActive: user.isActive,
      classroomId: membership.classroomId,
      studentIdNumber: membership.studentIdNumber,
      teacherSpecialization: membership.teacherSpecialization,
    } : undefined;
  }

  getUsersByOrg(organizationId: string, role?: string): User[];
  getUsersByOrg(
    organizationId: string,
    role: string | undefined,
    page: { classroomId?: string; search?: string; limit: number; offset: number },
  ): { users: User[]; total: number };
  getUsersByOrg(
    organizationId: string,
    role?: string,
    page?: { classroomId?: string; search?: string; limit: number; offset: number },
  ): User[] | { users: User[]; total: number } {
    let users = Array.from(this.users.keys())
      .map(id => this.getUserById(id, organizationId))
      .filter((user): user is User => Boolean(user && (!role || user.role === role)));
    if (!page) return users;
    if (page.classroomId) users = users.filter(user => user.classroomId === page.classroomId);
    if (page.search) {
      const search = page.search.toLocaleLowerCase();
      users = users.filter(user =>
        user.fullName.toLocaleLowerCase().includes(search)
        || user.email.toLocaleLowerCase().includes(search)
        || user.studentIdNumber?.toLocaleLowerCase().includes(search)
      );
    }
    users.sort((left, right) => left.fullName.localeCompare(right.fullName) || left.id.localeCompare(right.id));
    const total = users.length;
    const lastPageOffset = Math.floor(Math.max(0, total - 1) / page.limit) * page.limit;
    const safeOffset = Math.min(page.offset, lastPageOffset);
    return { users: users.slice(safeOffset, safeOffset + page.limit), total };
  }

  createUser(data: Omit<User, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): User {
    if (data.organizationId && data.role === 'SUPER_ADMIN') throw new Error('INVALID_TENANT_ROLE');
    const id = data.id || `usr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();
    const user: User = {
      ...data,
      id,
      emailVerified: data.emailVerified ?? false,
      phoneVerified: data.phoneVerified ?? false,
      authProviders: data.authProviders || (data.email ? ['email'] : []),
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(id, user);

    // Auto-create default OrganizationMembership if organizationId is present
    if (user.organizationId) {
      const existingMembership = this.getMembership(user.id, user.organizationId);
      if (!existingMembership) {
        this.addMembership({
          userId: user.id,
          organizationId: user.organizationId,
          role: user.role,
          isDefault: true,
          status: 'ACTIVE',
          classroomId: user.classroomId,
          studentIdNumber: user.studentIdNumber,
          teacherSpecialization: user.teacherSpecialization,
        });
      }
    }

    return user;
  }

  updateUser(id: string, organizationId?: string, updates: Partial<User> = {}): User | undefined {
    if (organizationId && updates.role === 'SUPER_ADMIN') throw new Error('INVALID_TENANT_ROLE');
    const user = organizationId ? this.getUserById(id, organizationId) : this.users.get(id);
    if (!user) return undefined;
    const updated: User = { ...user, ...updates, updatedAt: new Date().toISOString() };
    this.users.set(id, updated);
    return updated;
  }

  deleteUser(id: string, organizationId: string): boolean {
    // Tenant removal preserves the universal identity and other memberships.
    const member = this.getMembership(id, organizationId);
    return member ? this.removeMembership(member.id, organizationId) : false;
  }

  // --- Account Linking & Identity Management ---
  linkAccountProvider(
    userId: string,
    provider: AuthProviderType,
    details?: { googleId?: string; phone?: string; email?: string }
  ): User | undefined {
    const user = this.users.get(userId);
    if (!user) return undefined;

    const currentProviders = new Set<AuthProviderType>(user.authProviders || []);
    currentProviders.add(provider);

    const updates: Partial<User> = {
      authProviders: Array.from(currentProviders),
    };

    if (provider === 'google' && details?.googleId) {
      updates.googleId = details.googleId;
    }
    if (provider === 'phone' && details?.phone) {
      updates.phone = details.phone;
      updates.phoneVerified = true;
    }
    if (provider === 'email' && details?.email) {
      updates.email = details.email.toLowerCase().trim();
      updates.emailVerified = true;
    }

    return this.updateUser(userId, undefined, updates);
  }

  unlinkAccountProvider(userId: string, provider: AuthProviderType): { success: boolean; user?: User; error?: string } {
    const user = this.users.get(userId);
    if (!user) return { success: false, error: 'USER_NOT_FOUND' };

    const currentProviders = user.authProviders || ['email'];
    if (currentProviders.length <= 1) {
      return { success: false, error: 'CANNOT_UNLINK_LAST_PROVIDER', user };
    }

    const updatedProviders = currentProviders.filter((p) => p !== provider);
    const updates: Partial<User> = {
      authProviders: updatedProviders,
    };

    if (provider === 'google') {
      updates.googleId = undefined;
    }
    if (provider === 'phone') {
      updates.phone = undefined;
      updates.phoneVerified = false;
    }
    if (provider === 'email') {
      updates.passwordHash = undefined;
    }

    const updatedUser = this.updateUser(userId, undefined, updates);
    return { success: true, user: updatedUser };
  }

  // --- Organization Memberships (Multi-Tenant User Roles) ---
  getMembershipsByUserId(userId: string): OrganizationMembership[] {
    return Array.from(this.organizationMemberships.values())
      .filter((m) => m.userId === userId && m.status !== 'REVOKED')
      .map((m) => {
        const org = this.getOrganizationById(m.organizationId);
        return {
          ...m,
          organizationName: org?.name,
          organizationSlug: org?.slug,
        };
      });
  }

  getMembershipById(id: string): OrganizationMembership | undefined {
    const mem = this.organizationMemberships.get(id);
    if (!mem || mem.status === 'REVOKED') return undefined;
    const org = this.getOrganizationById(mem.organizationId);
    return {
      ...mem,
      organizationName: org?.name,
      organizationSlug: org?.slug,
    };
  }

  getMembership(userId: string, organizationId: string): OrganizationMembership | undefined {
    return Array.from(this.organizationMemberships.values()).find(
      (m) => m.userId === userId && m.organizationId === organizationId && m.status !== 'REVOKED'
    );
  }

  private clearDefaultMemberships(userId: string): void {
    for (const member of this.organizationMemberships.values()) {
      if (member.userId === userId) this.organizationMemberships.set(member.id, { ...member, isDefault: false });
    }
  }

  private assertMembershipClassroom(classroomId: string | undefined, organizationId: string): void {
    if (classroomId && !this.isClassroomInOrg(classroomId, organizationId)) throw new Error('INVALID_TENANT_CLASSROOM');
  }

  addMembership(data: Omit<OrganizationMembership, 'id' | 'joinedAt'>): OrganizationMembership {
    if (data.role === 'SUPER_ADMIN') throw new Error('INVALID_TENANT_ROLE');
    this.assertMembershipClassroom(data.classroomId, data.organizationId);
    const existing = Array.from(this.organizationMemberships.values()).find(
      m => m.userId === data.userId && m.organizationId === data.organizationId
    );
    if (data.isDefault) {
      this.clearDefaultMemberships(data.userId);
    }
    const id = existing?.id || `mem_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const membership: OrganizationMembership = {
      ...existing,
      ...(existing?.status === 'REVOKED' ? {
        classroomId: undefined,
        studentProfileId: undefined,
        studentIdNumber: undefined,
        teacherSpecialization: undefined,
      } : {}),
      ...data,
      id,
      joinedAt: existing?.joinedAt || new Date().toISOString(),
    };
    this.organizationMemberships.set(id, membership);
    return membership;
  }

  createMembership(data: Omit<OrganizationMembership, 'id' | 'joinedAt'>): OrganizationMembership {
    return this.addMembership(data);
  }

  updateMembership(id: string, updates: Partial<OrganizationMembership>, organizationId?: string): OrganizationMembership | undefined {
    if (updates.role === 'SUPER_ADMIN') throw new Error('INVALID_TENANT_ROLE');
    const mem = this.organizationMemberships.get(id);
    if (!mem || (organizationId && mem.organizationId !== organizationId)) return undefined;
    this.assertMembershipClassroom(updates.classroomId, mem.organizationId);
    if (updates.isDefault) {
      this.clearDefaultMemberships(mem.userId);
    }
    const updated = { ...mem, ...updates, id: mem.id, userId: mem.userId, organizationId: mem.organizationId, joinedAt: mem.joinedAt };
    this.organizationMemberships.set(id, updated);
    return updated;
  }

  removeMembership(id: string, organizationId: string): boolean {
    const member = this.organizationMemberships.get(id);
    if (!member || member.organizationId !== organizationId || member.status === 'REVOKED') return false;
    this.organizationMemberships.set(id, { ...member, status: 'REVOKED', isDefault: false });
    return true;
  }

  // --- Student Profiles (School-owned SIS records claimed by Users) ---
  getStudentProfileById(id: string, organizationId?: string): StudentProfile | undefined {
    const profile = this.studentProfiles.get(id);
    if (!profile) return undefined;
    if (organizationId && profile.organizationId !== organizationId) return undefined;
    return profile;
  }

  getStudentProfiles(
    organizationId: string,
    filters?: { classroomId?: string; gradeLevelId?: string; isClaimed?: boolean; search?: string }
  ): StudentProfile[] {
    const { search, isClaimed, ...fields } = filters ?? {};
    return Array.from(this.studentProfiles.values())
      .filter(profile => profile.organizationId === organizationId && matchesOptionalFields(profile, fields, ['classroomId','gradeLevelId']))
      .filter(profile => isClaimed === undefined || profile.isClaimed === isClaimed)
      .filter(profile => matchesSearch(search, [profile.fullName, profile.studentIdNumber]));
  }

  getStudentProfileByClaimToken(tokenHash: string): StudentProfile | undefined {
    const now = new Date().toISOString();
    return Array.from(this.studentProfiles.values()).find(
      (p) =>
        p.claimTokenHash === tokenHash &&
        !p.isClaimed &&
        (!p.claimTokenExpiresAt || p.claimTokenExpiresAt > now)
    );
  }

  createStudentProfile(data: Omit<StudentProfile, 'id' | 'createdAt' | 'updatedAt' | 'isClaimed'>): StudentProfile {
    const id = `stp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();
    const profile: StudentProfile = {
      ...data,
      id,
      isClaimed: false,
      createdAt: now,
      updatedAt: now,
    };
    this.studentProfiles.set(id, profile);
    return profile;
  }

  updateStudentProfile(id: string, organizationId: string, updates: Partial<StudentProfile>): StudentProfile | undefined {
    const profile = this.getStudentProfileById(id, organizationId);
    if (!profile) return undefined;
    const updated: StudentProfile = {
      ...profile,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.studentProfiles.set(id, updated);
    return updated;
  }

  claimStudentProfile(studentProfileId: string, organizationId: string, userId: string): StudentProfile | undefined {
    const profile = this.getStudentProfileById(studentProfileId, organizationId);
    if (!profile || profile.isClaimed) return undefined;

    const now = new Date().toISOString();
    const updated: StudentProfile = {
      ...profile,
      isClaimed: true,
      claimedByUserId: userId,
      claimedAt: now,
      claimTokenHash: undefined,
      claimTokenExpiresAt: undefined,
      updatedAt: now,
    };
    this.studentProfiles.set(studentProfileId, updated);
    return updated;
  }

  // --- Parent Link Tokens (Secure, Temporary, School-Scoped) ---
  createParentLinkToken(
    data: Omit<ParentLinkToken, 'id' | 'isUsed' | 'createdAt'>
  ): ParentLinkToken {
    const id = `plt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const token: ParentLinkToken = {
      ...data,
      id,
      isUsed: false,
      createdAt: new Date().toISOString(),
    };
    this.parentLinkTokens.set(id, token);
    return token;
  }

  getParentLinkTokenByHash(tokenHash: string): ParentLinkToken | undefined {
    const now = new Date().toISOString();
    return Array.from(this.parentLinkTokens.values()).find(
      (t) => t.tokenHash === tokenHash && !t.isUsed && t.expiresAt > now
    );
  }

  markParentLinkTokenUsed(id: string, usedByUserId: string): ParentLinkToken | undefined {
    const token = this.parentLinkTokens.get(id);
    if (!token) return undefined;
    const updated: ParentLinkToken = {
      ...token,
      isUsed: true,
      usedByUserId,
      usedAt: new Date().toISOString(),
    };
    this.parentLinkTokens.set(id, updated);
    return updated;
  }

  // --- Password Reset Tokens ---
  createPasswordResetToken(userId: string, email: string, tokenHash: string, expiresInMinutes = 60, lookupHash?: string): PasswordResetToken {
    this.invalidatePasswordResetTokensForUser(userId);
    const id = `prt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000).toISOString();
    const token: PasswordResetToken = {
      id,
      userId,
      email: email.toLowerCase().trim(),
      tokenHash,
      tokenLookupHash: lookupHash,
      expiresAt,
      isUsed: false,
      createdAt: new Date().toISOString(),
    };
    this.passwordResetTokens.set(id, token);
    return token;
  }

  getPasswordResetTokenByHash(tokenHash: string): PasswordResetToken | undefined {
    return Array.from(this.passwordResetTokens.values()).find(
      (t) => t.tokenHash === tokenHash && !t.isUsed && new Date(t.expiresAt).getTime() > Date.now()
    );
  }

  markPasswordResetTokenUsed(id: string): void {
    const token = this.passwordResetTokens.get(id);
    if (token) {
      token.isUsed = true;
      token.usedAt = new Date().toISOString();
      this.passwordResetTokens.set(id, token);
    }
  }

  invalidatePasswordResetTokensForUser(userId: string): void {
    for (const [id, token] of this.passwordResetTokens.entries()) {
      if (token.userId === userId && !token.isUsed) {
        token.isUsed = true;
        this.passwordResetTokens.set(id, token);
      }
    }
  }

  // Development/test token adapter. Production uses the SQL identity repository.
  getActivePasswordResetTokens(): PasswordResetToken[] {
    return Array.from(this.passwordResetTokens.values()).filter(t => !t.isUsed && new Date(t.expiresAt).getTime() > Date.now());
  }
  getActiveEmailVerificationTokens(): EmailVerificationToken[] {
    return Array.from(this.emailVerificationTokens.values()).filter(t => !t.isUsed && new Date(t.expiresAt).getTime() > Date.now());
  }

  // --- Email Verification Tokens ---
  createEmailVerificationToken(userId: string, email: string, tokenHash: string, expiresInMinutes = 24 * 60, lookupHash?: string): EmailVerificationToken {
    const id = `evt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000).toISOString();
    const token: EmailVerificationToken = {
      id,
      userId,
      email: email.toLowerCase().trim(),
      tokenHash,
      tokenLookupHash: lookupHash,
      expiresAt,
      isUsed: false,
      createdAt: new Date().toISOString(),
    };
    this.emailVerificationTokens.set(id, token);
    return token;
  }

  getEmailVerificationTokenByHash(tokenHash: string): EmailVerificationToken | undefined {
    return Array.from(this.emailVerificationTokens.values()).find(
      (t) => t.tokenHash === tokenHash && !t.isUsed && new Date(t.expiresAt).getTime() > Date.now()
    );
  }

  markEmailVerificationTokenUsed(id: string): void {
    const token = this.emailVerificationTokens.get(id);
    if (token) {
      token.isUsed = true;
      token.usedAt = new Date().toISOString();
      this.emailVerificationTokens.set(id, token);
    }
  }

  // --- Phone Verification OTPs ---
  createPhoneOtp(phone: string, otpHash: string, userId?: string, expiresInMinutes = 10): PhoneVerificationOtp {
    const id = `otp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000).toISOString();
    const record: PhoneVerificationOtp = {
      id,
      userId,
      phone: phone.trim(),
      otpHash,
      attemptsCount: 0,
      maxAttempts: 5,
      expiresAt,
      isUsed: false,
      createdAt: new Date().toISOString(),
    };
    this.phoneVerificationOtps.set(id, record);
    return record;
  }

  getLatestActivePhoneOtp(phone: string): PhoneVerificationOtp | undefined {
    const normalized = phone.trim();
    const matches = Array.from(this.phoneVerificationOtps.values())
      .filter((o) => o.phone === normalized && !o.isUsed && new Date(o.expiresAt).getTime() > Date.now())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return matches[0];
  }

  incrementPhoneOtpAttempts(id: string): number {
    const record = this.phoneVerificationOtps.get(id);
    if (!record) return 0;
    record.attemptsCount += 1;
    if (record.attemptsCount >= record.maxAttempts) {
      record.isUsed = true; // Invalidate after exceeding max attempts to protect against brute force
    }
    this.phoneVerificationOtps.set(id, record);
    return record.attemptsCount;
  }

  markPhoneOtpUsed(id: string): void {
    const record = this.phoneVerificationOtps.get(id);
    if (record) {
      record.isUsed = true;
      record.usedAt = new Date().toISOString();
      this.phoneVerificationOtps.set(id, record);
    }
  }

  // Academic Structure
  getAcademicYears(organizationId: string): AcademicYear[] {
    return this.academicRepository.getAcademicYears(organizationId);
  }

  getCurrentAcademicYear(organizationId: string): AcademicYear | undefined {
    return this.academicRepository.getCurrentAcademicYear(organizationId);
  }

  getCoursesByClassroom(classroomId: string, organizationId: string): Course[] {
    return Array.from(this.courses.values()).filter(
      (c) => c.organizationId === organizationId && c.classroomId === classroomId
    );
  }

  getAcademicYearById(id: string, organizationId: string): AcademicYear | undefined {
    return this.academicRepository.getAcademicYearById(id, organizationId);
  }

  createAcademicYear(data: Omit<AcademicYear, 'id'>): AcademicYear {
    return this.academicRepository.createAcademicYear(data);
  }

  updateAcademicYear(id: string, organizationId: string, updates: Partial<AcademicYear>): AcademicYear | undefined {
    return this.academicRepository.updateAcademicYear(id, organizationId, updates);
  }

  deleteAcademicYear(id: string, organizationId: string): boolean {
    return this.academicRepository.deleteAcademicYear(id, organizationId);
  }

  getTerms(organizationId: string, academicYearId?: string): Term[] {
    return this.academicRepository.getTerms(organizationId, academicYearId);
  }

  getTermById(id: string, organizationId: string): Term | undefined {
    return this.academicRepository.getTermById(id, organizationId);
  }

  createTerm(data: Omit<Term, 'id'>): Term {
    return this.academicRepository.createTerm(data);
  }

  updateTerm(id: string, organizationId: string, updates: Partial<Term>): Term | undefined {
    return this.academicRepository.updateTerm(id, organizationId, updates);
  }

  deleteTerm(id: string, organizationId: string): boolean {
    return this.academicRepository.deleteTerm(id, organizationId);
  }

  getGradeLevels(organizationId: string): GradeLevel[] {
    return this.academicRepository.getGradeLevels(organizationId);
  }

  getGradeLevelById(id: string, organizationId: string): GradeLevel | undefined {
    return this.academicRepository.getGradeLevelById(id, organizationId);
  }

  createGradeLevel(data: Omit<GradeLevel, 'id'>): GradeLevel {
    return this.academicRepository.createGradeLevel(data);
  }

  updateGradeLevel(id: string, organizationId: string, updates: Partial<GradeLevel>): GradeLevel | undefined {
    return this.academicRepository.updateGradeLevel(id, organizationId, updates);
  }

  deleteGradeLevel(id: string, organizationId: string): boolean {
    return this.academicRepository.deleteGradeLevel(id, organizationId);
  }

  getClassrooms(organizationId: string, gradeLevelId?: string): Classroom[] {
    return this.academicRepository.getClassrooms(organizationId, gradeLevelId);
  }

  getClassroomById(id: string, organizationId: string): Classroom | undefined {
    return this.academicRepository.getClassroomById(id, organizationId);
  }

  createClassroom(data: Omit<Classroom, 'id'>): Classroom {
    return this.academicRepository.createClassroom(data);
  }

  updateClassroom(id: string, organizationId: string, updates: Partial<Classroom>): Classroom | undefined {
    return this.academicRepository.updateClassroom(id, organizationId, updates);
  }

  deleteClassroom(id: string, organizationId: string): boolean {
    return this.academicRepository.deleteClassroom(id, organizationId);
  }

  getSubjects(organizationId: string): Subject[] {
    return this.academicRepository.getSubjects(organizationId);
  }

  getSubjectById(id: string, organizationId: string): Subject | undefined {
    return this.academicRepository.getSubjectById(id, organizationId);
  }

  createSubject(data: Omit<Subject, 'id'>): Subject {
    return this.academicRepository.createSubject(data);
  }

  updateSubject(id: string, organizationId: string, updates: Partial<Subject>): Subject | undefined {
    return this.academicRepository.updateSubject(id, organizationId, updates);
  }

  deleteSubject(id: string, organizationId: string): boolean {
    return this.academicRepository.deleteSubject(id, organizationId);
  }

  // Courses
  getCourses(organizationId: string, teacherId?: string, classroomId?: string): Course[] {
    return Array.from(this.courses.values()).filter((c) => c.organizationId === organizationId && matchesOptionalFields(c, { teacherId, classroomId }, ['teacherId','classroomId']));
  }

  getCourseById(courseId: string, organizationId: string): Course | undefined {
    const course = this.courses.get(courseId);
    if (!course || course.organizationId !== organizationId) return undefined;
    return course;
  }

  createCourse(data: Omit<Course, 'id' | 'createdAt' | 'updatedAt'>): Course {
    const id = generateId('crs');
    const subject = lookupOptional(data.subjectId, relatedId => this.subjects.get(relatedId));
    const teacher = lookupOptional(data.teacherId, relatedId => this.users.get(relatedId));
    const classroom = lookupOptional(data.classroomId, relatedId => this.classrooms.get(relatedId));

    const course: Course = {
      ...data,
      id,
      subjectName: subject?.name,
      teacherName: teacher?.fullName,
      classroomName: classroom?.name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.courses.set(id, course);
    return course;
  }

  updateCourse(id: string, organizationId: string, updates: Partial<Course>): Course | undefined {
    const course = this.getCourseById(id, organizationId);
    if (!course) return undefined;
    const subject = lookupOptional(updates.subjectId, relatedId => this.subjects.get(relatedId));
    const teacher = lookupOptional(updates.teacherId, relatedId => this.users.get(relatedId));
    const classroom = lookupOptional(updates.classroomId, relatedId => this.classrooms.get(relatedId));

    const updated: Course = {
      ...course,
      ...updates,
      subjectName: relatedValue(subject, 'name', course.subjectName),
      teacherName: relatedValue(teacher, 'fullName', course.teacherName),
      classroomName: relatedValue(classroom, 'name', course.classroomName),
      updatedAt: new Date().toISOString(),
    };
    this.courses.set(id, updated);
    return updated;
  }

  private assertCourseDeletable(id: string, organizationId: string) {
    const courseAssignmentIds = new Set(
      Array.from(this.assignments.values())
        .filter((a) => a.organizationId === organizationId && a.courseId === id)
        .map((a) => a.id)
    );
    const hasSubmissions = Array.from(this.submissions.values()).some(
      (s) => s.organizationId === organizationId && courseAssignmentIds.has(s.assignmentId)
    );
    const courseAssessmentIds = new Set(
      Array.from(this.assessments.values())
        .filter((a) => a.organizationId === organizationId && a.courseId === id)
        .map((a) => a.id)
    );
    const hasGrades = Array.from(this.assessmentGrades.values()).some(
      (g) => g.organizationId === organizationId && courseAssessmentIds.has(g.assessmentId)
    );
    const hasAttendance = Array.from(this.attendanceRecords.values()).some(
      (r) => r.organizationId === organizationId && r.courseId === id
    );
    if (hasSubmissions || hasGrades || hasAttendance) {
      throw new Error('COURSE_DELETE_RESTRICTED');
    }
    return { courseAssignmentIds, courseAssessmentIds };
  }

  deleteCourse(id: string, organizationId: string): boolean {
    const course = this.getCourseById(id, organizationId);
    if (!course) return false;
    const { courseAssignmentIds, courseAssessmentIds } = this.assertCourseDeletable(id, organizationId);
    for (const assignmentId of courseAssignmentIds) {
      this.assignments.delete(assignmentId);
    }
    for (const assessmentId of courseAssessmentIds) {
      this.assessments.delete(assessmentId);
    }
    deleteCourseItems(this.attendanceSessions, organizationId, id);
    deleteCourseItems(this.lessons, organizationId, id);
    deleteCourseItems(this.curriculumUnits, organizationId, id);
    deleteCourseItems(this.teacherAssignments, organizationId, id);
    for (const [resId, res] of this.libraryResources.entries()) {
      if (res.organizationId === organizationId && res.courseId === id) {
        this.libraryResources.set(resId, {
          ...res,
          courseId: undefined,
          courseTitle: undefined,
          unitId: undefined,
          unitTitle: undefined,
          lessonId: undefined,
          lessonTitle: undefined,
        });
      }
    }
    this.courses.delete(id);
    return true;
  }

  // --- Teacher Assignments ---
  getTeacherAssignments(
    organizationId: string,
    filters?: { teacherId?: string; courseId?: string; classroomId?: string; academicYearId?: string; subjectId?: string }
  ): TeacherAssignment[] {
    return Array.from(this.teacherAssignments.values()).filter((ta) => ta.organizationId === organizationId && matchesOptionalFields(ta, filters, ['teacherId','courseId','classroomId','academicYearId','subjectId']));
  }

  getTeacherAssignmentById(id: string, organizationId: string): TeacherAssignment | undefined {
    const ta = this.teacherAssignments.get(id);
    if (!ta || ta.organizationId !== organizationId) return undefined;
    return ta;
  }

  createTeacherAssignment(
    data: Omit<TeacherAssignment, 'id' | 'createdAt' | 'updatedAt'>
  ): TeacherAssignment {
    const id = `ta_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const teacher = this.getUserById(data.teacherId, data.organizationId);
    const subject = this.getSubjectById(data.subjectId, data.organizationId);
    const classroom = this.getClassroomById(data.classroomId, data.organizationId);
    const course = lookupOptional(data.courseId, relatedId => this.getCourseById(relatedId, data.organizationId));
    const year = lookupOptional(data.academicYearId, relatedId => this.getAcademicYearById(relatedId, data.organizationId));

    const now = new Date().toISOString();
    const assignment: TeacherAssignment = {
      ...data,
      id,
      teacherName: teacher?.fullName,
      teacherEmail: teacher?.email,
      subjectName: subject?.name,
      classroomName: classroom?.name,
      courseTitle: course?.title,
      academicYearName: year?.name,
      createdAt: now,
      updatedAt: now,
    };
    this.teacherAssignments.set(id, assignment);
    return assignment;
  }

  updateTeacherAssignment(
    id: string,
    organizationId: string,
    updates: Partial<TeacherAssignment>
  ): TeacherAssignment | undefined {
    const ta = this.getTeacherAssignmentById(id, organizationId);
    if (!ta) return undefined;
    const teacher = lookupOptional(updates.teacherId, relatedId => this.getUserById(relatedId, organizationId));
    const subject = lookupOptional(updates.subjectId, relatedId => this.getSubjectById(relatedId, organizationId));
    const classroom = lookupOptional(updates.classroomId, relatedId => this.getClassroomById(relatedId, organizationId));

    const updated: TeacherAssignment = {
      ...ta,
      ...updates,
      teacherName: relatedValue(teacher, 'fullName', ta.teacherName),
      teacherEmail: relatedValue(teacher, 'email', ta.teacherEmail),
      subjectName: relatedValue(subject, 'name', ta.subjectName),
      classroomName: relatedValue(classroom, 'name', ta.classroomName),
      updatedAt: new Date().toISOString(),
    };
    this.teacherAssignments.set(id, updated);
    return updated;
  }

  deleteTeacherAssignment(id: string, organizationId: string): boolean {
    const ta = this.getTeacherAssignmentById(id, organizationId);
    if (!ta) return false;
    this.teacherAssignments.delete(id);
    return true;
  }

  // --- Student Enrollments ---
  getStudentEnrollments(
    organizationId: string,
    filters?: { classroomId?: string; studentId?: string; studentIds?: string[]; academicYearId?: string; status?: StudentEnrollmentStatus }
  ): StudentEnrollment[] {
    const { studentIds, ...fields } = filters ?? {};
    return Array.from(this.studentEnrollments.values()).filter(enrollment =>
      enrollment.organizationId === organizationId &&
      matchesOptionalFields(enrollment, fields, ['classroomId','studentId','academicYearId','status']) &&
      (!studentIds || studentIds.includes(enrollment.studentId))
    );
  }

  getStudentEnrollmentById(id: string, organizationId: string): StudentEnrollment | undefined {
    const enr = this.studentEnrollments.get(id);
    if (!enr || enr.organizationId !== organizationId) return undefined;
    return enr;
  }

  createStudentEnrollment(
    data: Omit<StudentEnrollment, 'id' | 'enrolledAt' | 'updatedAt'>
  ): StudentEnrollment {
    const id = `enr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const student = this.getUserById(data.studentId, data.organizationId);
    const classroom = this.getClassroomById(data.classroomId, data.organizationId);
    const gradeLevel = classroom ? this.getGradeLevelById(classroom.gradeLevelId, data.organizationId) : undefined;
    const year = this.getAcademicYearById(data.academicYearId, data.organizationId);

    const now = new Date().toISOString();
    const enrollment: StudentEnrollment = {
      ...data,
      id,
      studentName: student?.fullName,
      studentEmail: student?.email,
      studentIdNumber: student?.studentIdNumber,
      classroomName: classroom?.name,
      gradeLevelId: classroom?.gradeLevelId,
      gradeLevelName: gradeLevel?.name,
      academicYearName: year?.name,
      enrolledAt: now,
      updatedAt: now,
    };
    this.studentEnrollments.set(id, enrollment);

    // Sync classroomId onto student user if active
    if (student && data.classroomId) {
      this.updateUser(student.id, data.organizationId, { classroomId: data.classroomId });
    }

    return enrollment;
  }

  updateStudentEnrollment(
    id: string,
    organizationId: string,
    updates: Partial<StudentEnrollment>
  ): StudentEnrollment | undefined {
    const enr = this.getStudentEnrollmentById(id, organizationId);
    if (!enr) return undefined;
    const classroom = lookupOptional(updates.classroomId, relatedId => this.getClassroomById(relatedId, organizationId));
    const gradeLevel = classroom ? this.getGradeLevelById(classroom.gradeLevelId, organizationId) : undefined;

    const updated: StudentEnrollment = {
      ...enr,
      ...updates,
      classroomName: relatedValue(classroom, 'name', enr.classroomName),
      gradeLevelId: relatedValue(classroom, 'gradeLevelId', enr.gradeLevelId),
      gradeLevelName: relatedValue(gradeLevel, 'name', enr.gradeLevelName),
      updatedAt: new Date().toISOString(),
    };
    this.studentEnrollments.set(id, updated);
    return updated;
  }

  deleteStudentEnrollment(id: string, organizationId: string): boolean {
    const enr = this.getStudentEnrollmentById(id, organizationId);
    if (!enr) return false;
    this.studentEnrollments.delete(id);
    return true;
  }

  getStudentsByClassroom(classroomId: string, organizationId: string): User[] {
    const orgEnrollments = this.getStudentEnrollments(organizationId);
    if (orgEnrollments.length > 0) {
      const enrollments = orgEnrollments.filter((enr) => enr.classroomId === classroomId && enr.status === 'ACTIVE');
      const students: User[] = [];
      for (const enr of enrollments) {
        const studentUser = this.getUserById(enr.studentId, organizationId);
        if (studentUser && !students.some((s) => s.id === studentUser.id)) students.push(studentUser);
      }
      return students;
    }
    return Array.from(this.users.values()).filter(
      (u) => u.organizationId === organizationId && u.role === 'STUDENT' && u.classroomId === classroomId
    );
  }

  // --- Parent Student Links ---
  getParentStudentLinks(
    organizationId: string,
    filters?: { parentId?: string; studentId?: string }
  ): ParentStudentLink[] {
    return Array.from(this.parentStudentLinks.values()).filter((link) => link.organizationId === organizationId && matchesOptionalFields(link, filters, ['parentId','studentId']));
  }

  createParentStudentLink(
    data: Omit<ParentStudentLink, 'id' | 'createdAt'>
  ): ParentStudentLink {
    const id = `psl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const parent = this.getUserById(data.parentId, data.organizationId);
    const student = this.getUserById(data.studentId, data.organizationId);

    const link: ParentStudentLink = {
      ...data,
      id,
      parentName: parent?.fullName,
      studentName: student?.fullName,
      createdAt: new Date().toISOString(),
    };
    this.parentStudentLinks.set(id, link);
    return link;
  }

  deleteParentStudentLink(id: string, organizationId: string): boolean {
    const link = this.parentStudentLinks.get(id);
    if (!link || link.organizationId !== organizationId) return false;
    this.parentStudentLinks.delete(id);
    return true;
  }

  // --- Student Records (Full SIS Profile, Demographics, Medical & Emergency) ---
  getStudentRecords(
    organizationId: string,
    filters?: { status?: StudentLifecycleStatus; search?: string; studentId?: string }
  ): StudentRecord[] {
    const { search, ...fields } = filters ?? {};
    return Array.from(this.studentRecords.values())
      .filter(record => record.organizationId === organizationId && matchesOptionalFields(record, fields, ['status','studentId']))
      .filter(record => {
        const user = this.getUserById(record.studentId, organizationId);
        return matchesSearch(search, [user?.fullName, user?.email, record.nationalId, user?.studentIdNumber]);
      });
  }

  getStudentRecordById(id: string, organizationId: string): StudentRecord | undefined {
    const rec = this.studentRecords.get(id);
    if (!rec || rec.organizationId !== organizationId) return undefined;
    return rec;
  }

  getStudentRecordByStudentId(studentId: string, organizationId: string): StudentRecord | undefined {
    return Array.from(this.studentRecords.values()).find(
      (rec) => rec.organizationId === organizationId && rec.studentId === studentId
    );
  }

  getStudentRecordByNationalId(nationalId: string, organizationId: string): StudentRecord | undefined {
    return Array.from(this.studentRecords.values()).find(
      (rec) => rec.organizationId === organizationId && rec.nationalId === nationalId
    );
  }

  createStudentRecord(
    data: Omit<StudentRecord, 'id' | 'createdAt' | 'updatedAt'>
  ): StudentRecord {
    const id = `std_rec_${data.studentId}`;
    const now = new Date().toISOString();
    const record: StudentRecord = {
      ...data,
      id,
      createdAt: now,
      updatedAt: now,
    };
    this.studentRecords.set(id, record);
    return record;
  }

  updateStudentRecord(
    studentId: string,
    organizationId: string,
    updates: Partial<StudentRecord>
  ): StudentRecord | undefined {
    const rec = this.getStudentRecordByStudentId(studentId, organizationId);
    if (!rec) return undefined;

    const updated: StudentRecord = {
      ...rec,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.studentRecords.set(rec.id, updated);
    return updated;
  }

  deleteStudentRecord(studentId: string, organizationId: string): boolean {
    const rec = this.getStudentRecordByStudentId(studentId, organizationId);
    if (!rec) return false;
    this.studentRecords.delete(rec.id);
    return true;
  }

  // --- Student Behavior & Merit Records ---
  getStudentBehaviorRecords(
    organizationId: string,
    filters?: { studentId?: string; type?: StudentBehaviorType; status?: string }
  ): StudentBehaviorRecord[] {
    return Array.from(this.studentBehaviorRecords.values())
      .filter((beh) => beh.organizationId === organizationId && matchesOptionalFields(beh, filters, ['studentId','type','status']))
      .sort((a, b) => new Date(b.incidentDate).getTime() - new Date(a.incidentDate).getTime());
  }

  getStudentBehaviorRecordById(id: string, organizationId: string): StudentBehaviorRecord | undefined {
    const beh = this.studentBehaviorRecords.get(id);
    if (!beh || beh.organizationId !== organizationId) return undefined;
    return beh;
  }

  createStudentBehaviorRecord(
    data: Omit<StudentBehaviorRecord, 'id' | 'createdAt'>
  ): StudentBehaviorRecord {
    const dedupKeys: Array<keyof typeof data> = [
      'organizationId',
      'studentId',
      'type',
      'title',
      'description',
      'points',
      'actionTaken',
      'status',
      'incidentDate',
      'recordedBy',
    ];
    const recentDuplicate = Array.from(this.studentBehaviorRecords.values()).find(
      (b) =>
        dedupKeys.every((key) => b[key] === data[key]) &&
        (Date.now() - new Date(b.createdAt).getTime()) < 30_000,
    );
    if (recentDuplicate) {
      return recentDuplicate;
    }

    const id = `beh_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const student = this.getUserById(data.studentId, data.organizationId);
    const recordedByUser = this.getUserById(data.recordedBy, data.organizationId);

    const record: StudentBehaviorRecord = {
      ...data,
      id,
      studentName: student?.fullName,
      recordedByName: recordedByUser?.fullName,
      createdAt: new Date().toISOString(),
    };
    this.studentBehaviorRecords.set(id, record);
    return record;
  }

  updateStudentBehaviorRecord(
    id: string,
    organizationId: string,
    updates: Partial<StudentBehaviorRecord>
  ): StudentBehaviorRecord | undefined {
    const beh = this.getStudentBehaviorRecordById(id, organizationId);
    if (!beh) return undefined;

    const updated: StudentBehaviorRecord = {
      ...beh,
      ...updates,
    };
    this.studentBehaviorRecords.set(id, updated);
    return updated;
  }

  deleteStudentBehaviorRecord(id: string, organizationId: string): boolean {
    const beh = this.getStudentBehaviorRecordById(id, organizationId);
    if (!beh) return false;
    this.studentBehaviorRecords.delete(id);
    return true;
  }

  // --- Student Lifecycle Events ---
  getStudentLifecycleEvents(organizationId: string, studentId?: string): StudentLifecycleEvent[] {
    return Array.from(this.studentLifecycleEvents.values())
      .filter((ev) => ev.organizationId === organizationId && matchesOptionalFields(ev, { studentId }, ['studentId']))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  createStudentLifecycleEvent(
    data: Omit<StudentLifecycleEvent, 'id' | 'timestamp'>
  ): StudentLifecycleEvent {
    const id = `lce_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const student = this.getUserById(data.studentId, data.organizationId);
    const actionUser = this.getUserById(data.actionBy, data.organizationId);

    const event: StudentLifecycleEvent = {
      ...data,
      id,
      studentName: student?.fullName,
      actionByName: actionUser?.fullName,
      timestamp: new Date().toISOString(),
    };
    this.studentLifecycleEvents.set(id, event);
    return event;
  }

  // --- Comprehensive Student Dossier (Holistic SIS Record) ---
  getStudentDossier(studentId: string, organizationId: string): StudentDossier | null {
    const student = this.getUserById(studentId, organizationId);
    if (!student || student.role !== 'STUDENT') return null;

    const record = this.getStudentRecordByStudentId(studentId, organizationId);
    const enrollments = this.getStudentEnrollments(organizationId, { studentId });
    const currentEnrollment = enrollments.find((e) => e.status === 'ACTIVE');
    const parents = this.getParentStudentLinks(organizationId, { studentId });
    const behaviorRecords = this.getStudentBehaviorRecords(organizationId, { studentId });
    const behaviorPointsTotal = behaviorRecords.reduce((acc, r) => acc + (r.points || 0), 0);

    // Attendance stats
    const studentAttendance = Array.from(this.attendanceRecords.values()).filter(
      (a) => a.organizationId === organizationId && a.studentId === studentId
    );
    const attendanceStats = attendanceStatistics(studentAttendance);

    // Academic performance stats (derived from ACTIVE student_enrollments, not organization_memberships.classroom_id)
    const submissions = this.getSubmissionsByStudent(studentId, organizationId);
    const courses = currentEnrollment
      ? this.getCoursesByClassroom(currentEnrollment.classroomId, organizationId).filter((c) => {
          const term = this.getTermById(c.termId, organizationId);
          return !term || term.academicYearId === currentEnrollment.academicYearId;
        })
      : [];
    const academicCourses = courses.map((c) => {
      const term = this.getTermById(c.termId, organizationId);
      const year = term ? this.getAcademicYearById(term.academicYearId, organizationId) : undefined;
      return {
        id: c.id,
        title: c.title,
        subjectId: c.subjectId,
        subjectName: c.subjectName,
        classroomId: c.classroomId,
        classroomName: c.classroomName,
        termId: c.termId,
        termName: term?.name,
        academicYearId: term?.academicYearId,
        academicYearName: year?.name,
        teacherId: c.teacherId,
        teacherName: c.teacherName,
      };
    });
    const averageScore = averageSubmissionScore(submissions, assignmentId =>
      this.getAssignmentById(assignmentId, organizationId)?.maxScore
    );

    const lifecycleHistory = this.getStudentLifecycleEvents(organizationId, studentId);

    return {
      student,
      record,
      enrollments,
      currentEnrollment,
      parents,
      behaviorRecords,
      behaviorPointsTotal,
      attendanceStats,
      academicStats: {
        enrolledCoursesCount: courses.length,
        submissionsCount: submissions.length,
        averageScore,
      },
      academicCourses,
      lifecycleHistory,
    };
  }

  // Lessons
  private hydrateLesson(lesson: Lesson): Lesson {
    const unit = lookupOptional(lesson.unitId, relatedId => this.curriculumUnits.get(relatedId));
    const validUnit = unit && unit.organizationId === lesson.organizationId && unit.courseId === lesson.courseId ? unit : undefined;
    return {
      ...lesson,
      ...(validUnit ? { unitId: validUnit.id, unitTitle: validUnit.title } : { unitId: undefined, unitTitle: undefined }),
    };
  }

  getLessonsByCourse(courseId: string, organizationId: string): Lesson[] {
    return Array.from(this.lessons.values())
      .filter((l) => l.organizationId === organizationId && l.courseId === courseId)
      .map((l) => this.hydrateLesson(l))
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }

  getLessonById(lessonId: string, organizationId: string): Lesson | undefined {
    const lesson = this.lessons.get(lessonId);
    if (!lesson || lesson.organizationId !== organizationId) return undefined;
    return this.hydrateLesson(lesson);
  }

  createLesson(data: Omit<Lesson, 'id' | 'createdAt' | 'updatedAt'>): Lesson {
    const id = generateId('les');
    const now = new Date().toISOString();
    const lesson: Lesson = this.hydrateLesson({ ...data, id, createdAt: now, updatedAt: now });
    this.lessons.set(id, lesson);
    return lesson;
  }

  updateLesson(id: string, organizationId: string, updates: Partial<Lesson>): Lesson | undefined {
    const lesson = this.lessons.get(id);
    if (!lesson || lesson.organizationId !== organizationId) return undefined;
    const nextUnitId = updates.unitId === '' ? undefined : (updates.unitId !== undefined ? updates.unitId : lesson.unitId);
    const updated: Lesson = this.hydrateLesson({
      ...lesson,
      ...updates,
      unitId: nextUnitId,
      updatedAt: new Date().toISOString(),
    });
    this.lessons.set(id, updated);
    return updated;
  }

  deleteLesson(id: string, organizationId: string): boolean {
    const lesson = this.getLessonById(id, organizationId);
    if (!lesson) return false;
    for (const [resId, res] of this.libraryResources.entries()) {
      if (res.organizationId === organizationId && res.lessonId === id) {
        this.libraryResources.set(resId, { ...res, lessonId: undefined, lessonTitle: undefined });
      }
    }
    this.lessons.delete(id);
    return true;
  }

  // Assignments and submissions
  getAssignmentsByCourse(courseId: string, organizationId: string): Assignment[] {
    return this.assignmentRepository.getAssignmentsByCourse(courseId, organizationId);
  }

  getAssignmentsByOrg(organizationId: string): Assignment[] {
    return this.assignmentRepository.getAssignmentsByOrg(organizationId);
  }

  getAssignmentById(id: string, organizationId: string): Assignment | undefined {
    return this.assignmentRepository.getAssignmentById(id, organizationId);
  }

  createAssignment(data: Omit<Assignment, 'id' | 'createdAt'>): Assignment {
    return this.assignmentRepository.createAssignment(data);
  }

  getSubmissionsByAssignment(assignmentId: string, organizationId: string): Submission[] {
    return this.assignmentRepository.getSubmissionsByAssignment(assignmentId, organizationId);
  }

  getSubmissionByStudent(assignmentId: string, studentId: string, organizationId: string): Submission | undefined {
    return this.assignmentRepository.getSubmissionByStudent(assignmentId, studentId, organizationId);
  }

  getSubmissionsByStudent(studentId: string, organizationId: string): Submission[] {
    return this.assignmentRepository.getSubmissionsByStudent(studentId, organizationId);
  }

  hasSubmissionReferencingFile(fileAttachmentUrl: string, organizationId: string): boolean {
    return this.assignmentRepository.hasSubmissionReferencingFile(fileAttachmentUrl, organizationId);
  }

  submitAssignment(data: Omit<Submission, 'id' | 'submittedAt'>): Submission {
    return this.assignmentRepository.submitAssignment(data);
  }

  gradeSubmission(
    submissionId: string,
    organizationId: string,
    score: number,
    teacherFeedback?: string
  ): Submission | undefined {
    return this.assignmentRepository.gradeSubmission(submissionId, organizationId, score, teacherFeedback);
  }

  // --- Attendance Sessions & Roll Calls ---
  async syncAcademicDataFromPostgres(organizationId?: string): Promise<void> {
    const pool = getPostgresPool();
    if (!pool) return;

    try {
      await this.attendanceRepository.syncAttendanceDataFromPostgres(organizationId);

      // 3. Sync Assessments
      let assessmentsQuery = 'SELECT * FROM assessments';
      const assessmentsParams: string[] = [];
      if (organizationId) {
        assessmentsQuery += ' WHERE organization_id = $1';
        assessmentsParams.push(organizationId);
      }
      const assRes = await pool.query(assessmentsQuery, assessmentsParams);
      for (const row of assRes.rows) {
        const course = this.getCourseById(row.course_id, row.organization_id);
        const subject = row.subject_id ? this.getSubjectById(row.subject_id, row.organization_id) : course ? this.getSubjectById(course.subjectId, row.organization_id) : undefined;
        const classroom = row.classroom_id ? this.getClassroomById(row.classroom_id, row.organization_id) : course?.classroomId ? this.getClassroomById(course.classroomId, row.organization_id) : undefined;
        const term = row.term_id ? this.getTermById(row.term_id, row.organization_id) : course?.termId ? this.getTermById(course.termId, row.organization_id) : undefined;
        const creator = lookupOptional(row.created_by, relatedId => this.getUserById(relatedId, row.organization_id));

        const assessment: Assessment = {
          id: row.id,
          organizationId: row.organization_id,
          courseId: row.course_id,
          courseTitle: course?.title,
          subjectId: row.subject_id || course?.subjectId,
          subjectName: subject?.name || course?.subjectName,
          classroomId: row.classroom_id || course?.classroomId,
          classroomName: classroom?.name || course?.classroomName,
          termId: row.term_id || course?.termId,
          termName: term?.name,
          academicYearId: row.academic_year_id || undefined,
          title: row.title,
          description: row.description || undefined,
          category: row.category,
          maxScore: numericDefault(row.max_score, 100),
          weightPercentage: numericDefault(row.weight_percentage, 100),
          dueDate: row.due_date?.toISOString ? row.due_date.toISOString() : row.due_date,
          assessmentDate: row.assessment_date ? new Date(row.assessment_date).toISOString().split('T')[0] : row.assessment_date,
          status: row.status,
          createdBy: row.created_by || undefined,
          createdByName: creator?.fullName,
          createdAt: storedTimestamp(row.created_at),
          updatedAt: storedTimestamp(row.updated_at),
        };
        this.assessments.set(assessment.id, assessment);
      }

      // 4. Sync Assessment Grades
      let gradesQuery = 'SELECT * FROM assessment_grades';
      const gradesParams: string[] = [];
      if (organizationId) {
        gradesQuery += ' WHERE organization_id = $1';
        gradesParams.push(organizationId);
      }
      const gradesRes = await pool.query(gradesQuery, gradesParams);
      for (const row of gradesRes.rows) {
        const student = this.getUserById(row.student_id, row.organization_id);
        const assessment = this.getAssessmentById(row.assessment_id, row.organization_id);
        const grader = lookupOptional(row.graded_by, relatedId => this.getUserById(relatedId, row.organization_id));
        const maxScore = assessment?.maxScore || 100;
        const score = numericDefault(row.score, 0);
        const percentage = maxScore > 0 ? Number(((score / maxScore) * 100).toFixed(2)) : 0;

        const grade: AssessmentGrade = {
          id: row.id,
          organizationId: row.organization_id,
          assessmentId: row.assessment_id,
          assessmentTitle: assessment?.title,
          studentId: row.student_id,
          studentName: student?.fullName,
          studentIdNumber: student?.studentIdNumber,
          score,
          maxScore,
          percentage,
          feedback: row.feedback || undefined,
          gradedBy: row.graded_by || undefined,
          gradedByName: grader?.fullName,
          gradedAt: storedTimestamp(row.graded_at),
          updatedAt: storedTimestamp(row.updated_at),
        };
        this.assessmentGrades.set(grade.id, grade);
      }
    } catch (err) {
      if (process.env.NODE_ENV === 'production') {
        throw err;
      }
      console.error('[PostgreSQL Academic Sync Warning]:', err instanceof Error ? err.message : String(err));
    }
  }

  private static getPersistencePool(): ReturnType<typeof getPostgresPool> {
    const pool = getPostgresPool();
    if (!pool && process.env.NODE_ENV === 'production') {
      throw new Error('PostgreSQL is required in production environment.');
    }
    return pool;
  }

  private static async persistAssessmentToPostgres(assessment: Assessment): Promise<void> {
    const pool = PlatformDatabase.getPersistencePool();
    if (!pool) return;
    try {
      await pool.query(
      `INSERT INTO assessments (
        id, organization_id, course_id, subject_id, classroom_id, term_id, academic_year_id,
        title, description, category, max_score, weight_percentage, due_date, assessment_date,
        status, created_by, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        description = EXCLUDED.description,
        category = EXCLUDED.category,
        max_score = EXCLUDED.max_score,
        weight_percentage = EXCLUDED.weight_percentage,
        due_date = EXCLUDED.due_date,
        assessment_date = EXCLUDED.assessment_date,
        status = EXCLUDED.status,
        updated_at = EXCLUDED.updated_at;`,
      [
        assessment.id,
        assessment.organizationId,
        assessment.courseId,
        sqlNullable(assessment.subjectId),
        sqlNullable(assessment.classroomId),
        sqlNullable(assessment.termId),
        sqlNullable(assessment.academicYearId),
        assessment.title,
        sqlNullable(assessment.description),
        assessment.category,
        assessment.maxScore,
        assessment.weightPercentage,
        sqlNullable(assessment.dueDate),
        sqlNullable(assessment.assessmentDate),
        assessment.status,
        sqlNullable(assessment.createdBy),
        assessment.createdAt,
        assessment.updatedAt,
      ]
      );
    } catch (err: unknown) {
      if (process.env.NODE_ENV === 'production') {
        console.error('[PostgreSQL Critical Error]: Failed to persist assessment', err);
        throw err;
      }
      console.error('[PostgreSQL Assessment Persist Warning]:', err instanceof Error ? err.message : String(err));
    }
  }

  private static async deleteAssessmentFromPostgres(id: string, organizationId: string): Promise<void> {
    const pool = PlatformDatabase.getPersistencePool();
    if (!pool) return;
    try {
      await pool.query('DELETE FROM assessments WHERE id = $1 AND organization_id = $2', [id, organizationId]);
    } catch (err: unknown) {
      if (process.env.NODE_ENV === 'production') {
        throw err;
      }
      console.error('[PostgreSQL Delete Assessment Warning]:', err instanceof Error ? err.message : String(err));
    }
  }

  private static async persistAssessmentGradeToPostgres(grade: AssessmentGrade): Promise<void> {
    const pool = PlatformDatabase.getPersistencePool();
    if (!pool) return;
    try {
      await pool.query(
      `INSERT INTO assessment_grades (
        id, organization_id, assessment_id, student_id, score, feedback, graded_by, graded_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (id) DO UPDATE SET
        score = EXCLUDED.score,
        feedback = EXCLUDED.feedback,
        graded_by = EXCLUDED.graded_by,
        graded_at = EXCLUDED.graded_at,
        updated_at = EXCLUDED.updated_at;`,
      [
        grade.id,
        grade.organizationId,
        grade.assessmentId,
        grade.studentId,
        grade.score,
        sqlNullable(grade.feedback),
        sqlNullable(grade.gradedBy),
        grade.gradedAt,
        grade.updatedAt,
      ]
      );
    } catch (err: unknown) {
      if (process.env.NODE_ENV === 'production') {
        console.error('[PostgreSQL Critical Error]: Failed to persist assessment grade', err);
        throw err;
      }
      console.error('[PostgreSQL Grade Persist Warning]:', err instanceof Error ? err.message : String(err));
    }
  }

  private static async deleteAssessmentGradeFromPostgres(id: string, organizationId: string): Promise<void> {
    const pool = PlatformDatabase.getPersistencePool();
    if (!pool) return;
    try {
      await pool.query('DELETE FROM assessment_grades WHERE id = $1 AND organization_id = $2', [id, organizationId]);
    } catch (err: unknown) {
      if (process.env.NODE_ENV === 'production') {
        throw err;
      }
      console.error('[PostgreSQL Delete Grade Warning]:', err instanceof Error ? err.message : String(err));
    }
  }

  getAttendanceSessions(
    organizationId: string,
    filters?: { classroomId?: string; courseId?: string; date?: string; status?: AttendanceSessionStatus }
  ): AttendanceSession[] {
    return this.attendanceRepository.getAttendanceSessions(organizationId, filters);
  }

  getAttendanceSessionById(id: string, organizationId: string): AttendanceSession | undefined {
    return this.attendanceRepository.getAttendanceSessionById(id, organizationId);
  }

  createAttendanceSession(
    data: Omit<AttendanceSession, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<AttendanceSession> {
    return this.attendanceRepository.createAttendanceSession(data);
  }

  updateAttendanceSession(
    id: string,
    organizationId: string,
    updates: Partial<AttendanceSession>
  ): Promise<AttendanceSession | undefined> {
    return this.attendanceRepository.updateAttendanceSession(id, organizationId, updates);
  }

  deleteAttendanceSession(id: string, organizationId: string): Promise<boolean> {
    return this.attendanceRepository.deleteAttendanceSession(id, organizationId);
  }

  // --- Attendance Records ---
  getAttendanceRecords(
    organizationId: string,
    filters?: { sessionId?: string; courseId?: string; classroomId?: string; studentId?: string; date?: string; status?: string }
  ): AttendanceRecord[] {
    return this.attendanceRepository.getAttendanceRecords(organizationId, filters);
  }

  getAttendance(organizationId: string, courseId?: string, classroomId?: string, date?: string): AttendanceRecord[] {
    return this.attendanceRepository.getAttendance(organizationId, courseId, classroomId, date);
  }

  getAttendanceRecordById(id: string, organizationId: string): AttendanceRecord | undefined {
    return this.attendanceRepository.getAttendanceRecordById(id, organizationId);
  }

  recordAttendanceBatch(
    organizationId: string,
    records: Omit<AttendanceRecord, 'id' | 'createdAt'>[],
    sessionId?: string
  ): Promise<AttendanceRecord[]> {
    return this.attendanceRepository.recordAttendanceBatch(organizationId, records, sessionId);
  }

  updateAttendanceRecord(
    id: string,
    organizationId: string,
    updates: Partial<AttendanceRecord>
  ): Promise<AttendanceRecord | undefined> {
    return this.attendanceRepository.updateAttendanceRecord(id, organizationId, updates);
  }

  getAttendanceSummaryForStudent(
    studentId: string,
    organizationId: string
  ): ReturnType<typeof studentAttendanceSummary> {
    return this.attendanceRepository.getAttendanceSummaryForStudent(studentId, organizationId);
  }

  // --- Assessments (Academic Evaluations & Gradebook) ---
  getAssessments(
    organizationId: string,
    filters?: { courseId?: string; classroomId?: string; termId?: string; category?: string; status?: string }
  ): Assessment[] {
    return Array.from(this.assessments.values())
      .filter((a) => a.organizationId === organizationId && matchesOptionalFields(a, filters, ['courseId','classroomId','termId','category','status']))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  getAssessmentById(id: string, organizationId: string): Assessment | undefined {
    const assessment = this.assessments.get(id);
    if (!assessment || assessment.organizationId !== organizationId) return undefined;
    return assessment;
  }

  async createAssessment(data: Omit<Assessment, 'id' | 'createdAt' | 'updatedAt'>): Promise<Assessment> {
    const id = `ass_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const course = this.getCourseById(data.courseId, data.organizationId);
    const subject = data.subjectId ? this.getSubjectById(data.subjectId, data.organizationId) : course ? this.getSubjectById(course.subjectId, data.organizationId) : undefined;
    const classroom = data.classroomId ? this.getClassroomById(data.classroomId, data.organizationId) : course?.classroomId ? this.getClassroomById(course.classroomId, data.organizationId) : undefined;
    const term = data.termId ? this.getTermById(data.termId, data.organizationId) : course?.termId ? this.getTermById(course.termId, data.organizationId) : undefined;
    const creator = lookupOptional(data.createdBy, relatedId => this.getUserById(relatedId, data.organizationId));

    const now = new Date().toISOString();
    const assessment: Assessment = {
      ...data,
      id,
      courseTitle: course?.title,
      subjectId: subject?.id || course?.subjectId,
      subjectName: subject?.name || course?.subjectName,
      classroomId: classroom?.id || course?.classroomId,
      classroomName: classroom?.name || course?.classroomName,
      termId: term?.id || course?.termId,
      termName: term?.name,
      createdByName: creator?.fullName,
      createdAt: now,
      updatedAt: now,
    };
    await PlatformDatabase.persistAssessmentToPostgres(assessment);
    this.assessments.set(id, assessment);
    return assessment;
  }

  async updateAssessment(
    id: string,
    organizationId: string,
    updates: Partial<Assessment>
  ): Promise<Assessment | undefined> {
    const assessment = this.getAssessmentById(id, organizationId);
    if (!assessment) return undefined;

    const updated: Assessment = {
      ...assessment,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    await PlatformDatabase.persistAssessmentToPostgres(updated);
    this.assessments.set(id, updated);
    return updated;
  }

  async deleteAssessment(id: string, organizationId: string): Promise<boolean> {
    const assessment = this.getAssessmentById(id, organizationId);
    if (!assessment) return false;
    if (this.getAssessmentGrades(organizationId, { assessmentId: id }).length) return false;
    await PlatformDatabase.deleteAssessmentFromPostgres(id, organizationId);
    this.assessments.delete(id);
    return true;
  }

  // --- Assessment Grades ---
  getAssessmentGrades(
    organizationId: string,
    filters?: { assessmentId?: string; studentId?: string }
  ): AssessmentGrade[] {
    return Array.from(this.assessmentGrades.values()).filter((g) => g.organizationId === organizationId && matchesOptionalFields(g, filters, ['assessmentId','studentId']));
  }

  getAssessmentGradeById(id: string, organizationId: string): AssessmentGrade | undefined {
    const grade = this.assessmentGrades.get(id);
    if (!grade || grade.organizationId !== organizationId) return undefined;
    return grade;
  }

  async deleteAssessmentGrade(id: string, organizationId: string): Promise<boolean> {
    const grade = this.getAssessmentGradeById(id, organizationId);
    if (!grade) return false;
    await PlatformDatabase.deleteAssessmentGradeFromPostgres(id, organizationId);
    this.assessmentGrades.delete(id);
    return true;
  }

  getAssessmentGradeByStudentAndAssessment(
    assessmentId: string,
    studentId: string,
    organizationId: string
  ): AssessmentGrade | undefined {
    return Array.from(this.assessmentGrades.values()).find(
      (g) => g.organizationId === organizationId && g.assessmentId === assessmentId && g.studentId === studentId
    );
  }

  async recordAssessmentGrade(
    data: Omit<AssessmentGrade, 'id' | 'gradedAt' | 'updatedAt'>
  ): Promise<AssessmentGrade> {
    const assessment = this.getAssessmentById(data.assessmentId, data.organizationId);
    const student = this.getUserById(data.studentId, data.organizationId);
    const grader = lookupOptional(data.gradedBy, relatedId => this.getUserById(relatedId, data.organizationId));
    const maxScore = assessment?.maxScore || data.maxScore || 100;
    const percentage = Number(((data.score / maxScore) * 100).toFixed(2));
    const now = new Date().toISOString();

    const existing = this.getAssessmentGradeByStudentAndAssessment(
      data.assessmentId,
      data.studentId,
      data.organizationId
    );

    if (existing) {
      const updated: AssessmentGrade = {
        ...existing,
        score: data.score,
        percentage,
        feedback: data.feedback !== undefined ? data.feedback : existing.feedback,
        gradedBy: data.gradedBy || existing.gradedBy,
        gradedByName: grader?.fullName || existing.gradedByName,
        updatedAt: now,
      };

      await PlatformDatabase.persistAssessmentGradeToPostgres(updated);
      this.assessmentGrades.set(existing.id, updated);
      return updated;
    }

    const id = `grd_${data.assessmentId}_${data.studentId}`;
    const grade: AssessmentGrade = {
      ...data,
      id,
      assessmentTitle: assessment?.title,
      assessmentCategory: assessment?.category,
      maxScore,
      percentage,
      studentName: student?.fullName,
      studentIdNumber: student?.studentIdNumber,
      gradedByName: grader?.fullName,
      gradedAt: now,
      updatedAt: now,
    };

    await PlatformDatabase.persistAssessmentGradeToPostgres(grade);
    this.assessmentGrades.set(id, grade);
    return grade;
  }

  async recordAssessmentGradesBatch(
    organizationId: string,
    grades: Omit<AssessmentGrade, 'id' | 'gradedAt' | 'updatedAt'>[]
  ): Promise<AssessmentGrade[]> {
    const recorded: AssessmentGrade[] = [];
    for (const grade of grades) {
      recorded.push(await this.recordAssessmentGrade({ ...grade, organizationId }));
    }
    return recorded;
  }

  // --- Gradebook Matrix Calculation (Course-Level Holistic Gradebook) ---
  getGradebookMatrix(courseId: string, organizationId: string): (GradebookMatrix & { matrix: GradebookMatrixRow[] }) | undefined {
    const course = this.getCourseById(courseId, organizationId);
    if (!course) return undefined;

    const assessments = this.getAssessments(organizationId, { courseId });
    const assignments = this.getAssignmentsByCourse(courseId, organizationId);

    // Build unified evaluation items
    const evalItems = buildEvaluationItems(assessments, assignments);

    // Find enrolled students for this course / classroom
    let students: User[] = [];
    if (course.classroomId) {
      students = this.getStudentsByClassroom(course.classroomId, organizationId);
    } else {
      // Fallback to students enrolled in the course directly or in org
      students = this.getUsersByOrg(organizationId, 'STUDENT');
    }

    let classTotalEarned = 0;
    let classTotalMax = 0;

    const matrixRows = students.map((student) => {
      const scoresRecord: Record<string, GradebookMatrixStudentScore> = {};
      let studentEarned = 0;
      let studentMax = 0;

      for (const item of evalItems) {
        if (item.isAssignment) {
          const sub = this.getSubmissionsByAssignment(item.id, organizationId).find((s) => s.studentId === student.id);
          if (sub && sub.score !== undefined) {
            const percentage = item.maxScore > 0 ? Number(((sub.score / item.maxScore) * 100).toFixed(2)) : 0;
            scoresRecord[item.id] = {
              score: sub.score,
              maxScore: item.maxScore,
              percentage,
              feedback: sub.teacherFeedback,
              gradedAt: sub.submittedAt,
              status: 'GRADED',
            };
            studentEarned += sub.score;
            studentMax += item.maxScore;
          } else {
            scoresRecord[item.id] = {
              maxScore: item.maxScore,
              status: 'PENDING',
            };
          }
        } else {
          const grade = this.getAssessmentGradeByStudentAndAssessment(item.id, student.id, organizationId);
          if (grade) {
            scoresRecord[item.id] = {
              score: grade.score,
              maxScore: item.maxScore,
              percentage: grade.percentage,
              feedback: grade.feedback,
              gradedAt: grade.gradedAt,
              status: 'GRADED',
            };
            studentEarned += grade.score;
            studentMax += item.maxScore;
          } else {
            scoresRecord[item.id] = {
              maxScore: item.maxScore,
              status: 'PENDING',
            };
          }
        }
      }

      const percentage = studentMax > 0 ? Number(((studentEarned / studentMax) * 100).toFixed(1)) : 0;
      classTotalEarned += studentEarned;
      classTotalMax += studentMax;

      const letterGrade = this.computeLetterGrade(percentage);

      return {
        studentId: student.id,
        studentName: student.fullName,
        studentIdNumber: student.studentIdNumber,
        classroomName: course.classroomName,
        scores: scoresRecord,
        totalEarned: Number(studentEarned.toFixed(1)),
        totalMax: studentMax,
        percentage,
        averagePercent: percentage,
        letterGrade,
      };
    });

    const classAveragePercentage =
      classTotalMax > 0 ? Number(((classTotalEarned / classTotalMax) * 100).toFixed(1)) : 0;

    return {
      course,
      assessments: evalItems.map((a) => ({
        id: a.id,
        title: a.title,
        category: a.category,
        isAssignment: a.isAssignment,
        maxScore: a.maxScore,
        weightPercentage: a.weightPercentage,
        dueDate: a.dueDate,
      })),
      students: matrixRows,
      matrix: matrixRows,
      classAveragePercentage,
    };
  }

  // --- Student Academic Performance Summary (Student & Parent Views) ---
  getStudentAcademicPerformance(
    studentId: string,
    organizationId: string
  ): StudentAcademicPerformanceSummary & { breakdown: StudentCoursePerformance[] } {
    const student = this.getUserById(studentId, organizationId);
    const classroomName = student?.classroomId
      ? this.getClassroomById(student.classroomId, organizationId)?.name
      : undefined;

    // Determine enrolled courses
    let courses: Course[] = [];
    if (student?.classroomId) {
      courses = this.getCoursesByClassroom(student.classroomId, organizationId);
    } else {
      courses = this.getCourses(organizationId);
    }

    let overallEarned = 0;
    let overallMax = 0;
    let totalAssessmentsCount = 0;
    let completedAssessmentsCount = 0;
    let pendingAssessmentsCount = 0;

    const coursePerformances = courses.map((c) => {
      const assessments = this.getAssessments(organizationId, { courseId: c.id });
      const assignments = this.getAssignmentsByCourse(c.id, organizationId);
      const evalItems = buildEvaluationItems(assessments, assignments);

      let cEarned = 0;
      let cMax = 0;
      let cGradedCount = 0;
      let cPendingCount = 0;

      const items: StudentAssessmentItem[] = evalItems.map((evalItem) => {
        totalAssessmentsCount++;
        let isGraded = false;
        let isSubmittedUngraded = false;
        let score: number | undefined;
        let feedback: string | undefined;
        let gradedAt: string | undefined;
        let submittedAt: string | undefined;

        if (evalItem.isAssignment) {
          const sub = this.getSubmissionsByAssignment(evalItem.id, organizationId).find((s) => s.studentId === studentId);
          if (sub && sub.score !== undefined && sub.score !== null) {
            isGraded = true;
            score = sub.score;
            feedback = sub.teacherFeedback;
            gradedAt = sub.gradedAt || sub.submittedAt;
          } else if (sub) {
            isSubmittedUngraded = true;
            feedback = sub.teacherFeedback;
            submittedAt = sub.submittedAt;
          }
        } else {
          const grade = this.getAssessmentGradeByStudentAndAssessment(evalItem.id, studentId, organizationId);
          if (grade) {
            isGraded = true;
            score = grade.score;
            feedback = grade.feedback;
            gradedAt = grade.gradedAt;
          }
        }

        if (isGraded && score !== undefined) {
          completedAssessmentsCount++;
          cGradedCount++;
          cEarned += score;
          cMax += evalItem.maxScore;
          const percentage = evalItem.maxScore > 0 ? Number(((score / evalItem.maxScore) * 100).toFixed(2)) : 0;
          return {
            assessmentId: evalItem.id,
            title: evalItem.title,
            category: evalItem.category,
            isAssignment: evalItem.isAssignment,
            maxScore: evalItem.maxScore,
            weightPercentage: evalItem.weightPercentage,
            score,
            percentage,
            feedback,
            gradedAt,
            dueDate: evalItem.dueDate,
            status: 'GRADED',
          };
        } else if (isSubmittedUngraded) {
          pendingAssessmentsCount++;
          cPendingCount++;
          return {
            assessmentId: evalItem.id,
            title: evalItem.title,
            category: evalItem.category,
            isAssignment: true,
            maxScore: evalItem.maxScore,
            weightPercentage: evalItem.weightPercentage,
            feedback,
            submittedAt,
            dueDate: evalItem.dueDate,
            status: 'SUBMITTED',
          };
        } else {
          pendingAssessmentsCount++;
          cPendingCount++;
          const isOverdue = evalItem.dueDate && new Date(evalItem.dueDate).getTime() < Date.now();
          return {
            assessmentId: evalItem.id,
            title: evalItem.title,
            category: evalItem.category,
            isAssignment: evalItem.isAssignment,
            maxScore: evalItem.maxScore,
            weightPercentage: evalItem.weightPercentage,
            dueDate: evalItem.dueDate,
            status: isOverdue ? 'MISSED' : 'PENDING',
          };
        }
      });

      overallEarned += cEarned;
      overallMax += cMax;

      const cPercent = cMax > 0 ? Number(((cEarned / cMax) * 100).toFixed(1)) : 0;
      const letterGrade = this.computeLetterGrade(cPercent);

      return {
        courseId: c.id,
        courseTitle: c.title,
        subjectId: c.subjectId,
        subjectName: c.subjectName,
        teacherName: c.teacherName,
        classroomName: c.classroomName,
        totalAssessments: evalItems.length,
        gradedAssessments: cGradedCount,
        pendingAssessments: cPendingCount,
        earnedPoints: Number(cEarned.toFixed(1)),
        earned: Number(cEarned.toFixed(1)),
        maxPossiblePoints: cMax,
        max: cMax,
        percentage: cPercent,
        average: cPercent,
        letterGrade,
        assessments: items,
      };
    });

    const overallGpaPercent =
      overallMax > 0 ? Number(((overallEarned / overallMax) * 100).toFixed(1)) : 0;
    const letterGrade = this.computeLetterGrade(overallGpaPercent);

    return {
      studentId,
      studentName: student?.fullName || 'الطالب',
      studentIdNumber: student?.studentIdNumber,
      classroomName,
      enrolledCoursesCount: courses.length,
      totalAssessmentsCount,
      completedAssessmentsCount,
      pendingAssessmentsCount,
      overallGpaPercent,
      letterGrade,
      courses: coursePerformances,
      breakdown: coursePerformances,
    };
  }

  readonly computeLetterGrade = letterGradeForPercentage;

  // Audit Logging
  logAction(organizationId: string, userId: string | undefined, userEmail: string | undefined, action: string, resourceType: string, resourceId: string, details?: Record<string, unknown>, ipAddress?: string): AuditLog {
    const id = `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const log: AuditLog = {
      id,
      organizationId,
      userId,
      userEmail,
      action,
      resourceType,
      resourceId,
      details,
      ipAddress,
      timestamp: new Date().toISOString(),
    };
    this.auditLogs.set(id, log);
    return log;
  }

  getAuditLogs(organizationId: string, limit = 50): AuditLog[] {
    return Array.from(this.auditLogs.values())
      .filter((l) => l.organizationId === organizationId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  // --- Invitations Management ---
  createInvitation(data: Omit<Invitation, 'id' | 'createdAt' | 'isUsed'>): Invitation {
    const id = `inv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const classroom = lookupOptional(data.classroomId, relatedId => this.classrooms.get(relatedId));
    const creator = lookupOptional(data.createdBy, relatedId => this.users.get(relatedId));

    const inv: Invitation = {
      id,
      ...data,
      classroomName: classroom?.name,
      createdByName: creator?.fullName,
      isUsed: false,
      createdAt: new Date().toISOString(),
    };
    this.invitations.set(id, inv);
    return inv;
  }

  getInvitationByCode(code: string): Invitation | undefined {
    const normalized = code.trim().toUpperCase();
    for (const inv of this.invitations.values()) {
      if (inv.inviteCode.toUpperCase() === normalized) {
        return inv;
      }
    }
    return undefined;
  }

  // Development/test adapter. PostgreSQL uses row locks for these methods.
  getInvitationByCodeForUpdate(code: string): Invitation | undefined {
    return this.getInvitationByCode(code);
  }

  getPendingInvitationsByEmail(email: string): Invitation[] {
    const normalized = email.toLowerCase().trim();
    const now = Date.now();
    return Array.from(this.invitations.values())
      .filter((inv) => inv.email.toLowerCase().trim() === normalized && !inv.isUsed && new Date(inv.expiresAt).getTime() > now)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  getPendingInvitationByEmailForUpdate(email: string): Invitation | undefined {
    return this.getPendingInvitationsByEmail(email)[0];
  }

  getInvitationsByOrg(organizationId: string): Invitation[] {
    return Array.from(this.invitations.values())
      .filter((inv) => inv.organizationId === organizationId)
      .map((inv) => {
        const classroom = inv.classroomId ? this.classrooms.get(inv.classroomId) : undefined;
        const creator = inv.createdBy ? this.users.get(inv.createdBy) : undefined;
        return {
          ...inv,
          classroomName: classroom?.name || inv.classroomName,
          createdByName: creator?.fullName || inv.createdByName,
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  revokeInvitation(id: string, organizationId: string): boolean {
    const inv = this.invitations.get(id);
    if (!inv || inv.organizationId !== organizationId) return false;
    return this.invitations.delete(id);
  }

  markInvitationUsed(id: string, organizationId: string): boolean {
    const inv = this.invitations.get(id);
    if (
      !inv ||
      inv.organizationId !== organizationId ||
      inv.isUsed ||
      new Date(inv.expiresAt).getTime() <= Date.now()
    ) return false;
    inv.isUsed = true;
    inv.usedAt = new Date().toISOString();
    this.invitations.set(id, inv);
    return true;
  }

  createOAuthState(data: Omit<OAuthState, 'id' | 'createdAt' | 'consumedAt'>): OAuthState {
    const state: OAuthState = {
      ...data,
      id: generateId('oas'),
      createdAt: new Date().toISOString(),
    };
    this.oauthStates.set(state.stateHash, state);
    return state;
  }

  consumeOAuthState(stateHash: string): OAuthState | undefined {
    const state = this.oauthStates.get(stateHash);
    if (!state || state.consumedAt || new Date(state.expiresAt).getTime() <= Date.now()) return undefined;
    const consumed = { ...state, consumedAt: new Date().toISOString() };
    this.oauthStates.set(stateHash, consumed);
    return consumed;
  }

  // ==========================================
  // Rtiqa AI Engine Database Methods (Multi-Tenant)
  // ==========================================

  // --- AI Conversations ---
  getAIConversations(organizationId: string, userId?: string): AIConversation[] {
    return this.aiRepository.getAIConversations(organizationId, userId);
  }

  getAIConversationById(id: string, organizationId: string, userId?: string): AIConversation | null {
    return this.aiRepository.getAIConversationById(id, organizationId, userId);
  }

  createAIConversation(conv: AIConversation): AIConversation {
    return this.aiRepository.createAIConversation(conv);
  }

  updateAIConversation(id: string, organizationId: string, updates: Partial<AIConversation>): AIConversation | null {
    return this.aiRepository.updateAIConversation(id, organizationId, updates);
  }

  deleteAIConversation(id: string, organizationId: string, userId?: string): boolean {
    return this.aiRepository.deleteAIConversation(id, organizationId, userId);
  }

  // --- AI Messages ---
  getAIMessages(conversationId: string, organizationId: string): AIMessage[] {
    return this.aiRepository.getAIMessages(conversationId, organizationId);
  }

  createAIMessage(msg: AIMessage): AIMessage {
    return this.aiRepository.createAIMessage(msg);
  }

  // --- AI Usage & Quotas ---
  recordAIUsage(usage: AIUsageRecord): AIUsageRecord {
    return this.aiRepository.recordAIUsage(usage);
  }

  getAIUsage(organizationId: string, userId?: string): AIUsageRecord[] {
    return this.aiRepository.getAIUsage(organizationId, userId);
  }

  getAIUsageSummary(organizationId: string): AIUsageSummary {
    return this.aiRepository.getAIUsageSummary(organizationId);
  }

  // --- AI Document Chunks (RAG Foundation) ---
  createAIDocumentChunk(chunk: AIDocumentChunk): AIDocumentChunk {
    return this.aiRepository.createAIDocumentChunk(chunk);
  }

  deleteAIDocumentChunksBySource(organizationId: string, sourceId: string): void {
    this.aiRepository.deleteAIDocumentChunksBySource(organizationId, sourceId);
  }

  getAIDocumentChunks(organizationId: string, documentId?: string): AIDocumentChunk[] {
    return this.aiRepository.getAIDocumentChunks(organizationId, documentId);
  }

  // ==========================================
  // Object Storage Metadata Methods (Multi-Tenant)
  // ==========================================

  createStorageObject(
    data: Omit<StorageObjectMetadata, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: string; updatedAt?: string }
  ): Promise<StorageObjectMetadata> {
    return this.storageRepository.createStorageObject(data);
  }

  getStorageObjectById(id: string, organizationId: string): StorageObjectMetadata | undefined {
    return this.storageRepository.getStorageObjectById(id, organizationId);
  }

  getStorageObjectsByResource(
    resourceType: StorageResourceType,
    resourceId: string,
    organizationId: string
  ): StorageObjectMetadata[] {
    return this.storageRepository.getStorageObjectsByResource(resourceType, resourceId, organizationId);
  }

  getStorageObjectsByOrg(organizationId: string): StorageObjectMetadata[] {
    return this.storageRepository.getStorageObjectsByOrg(organizationId);
  }

  updateStorageObject(
    id: string,
    organizationId: string,
    updates: Partial<StorageObjectMetadata>,
    expectedStatus?: StorageObjectMetadata['status']
  ): Promise<StorageObjectMetadata | undefined> {
    return this.storageRepository.updateStorageObject(id, organizationId, updates, expectedStatus);
  }

  deleteStorageObject(id: string, organizationId: string, hardDelete = false): Promise<boolean> {
    return this.storageRepository.deleteStorageObject(id, organizationId, hardDelete);
  }

  syncStorageObjectsFromPostgres(organizationId?: string): Promise<void> {
    return this.storageRepository.syncStorageObjectsFromPostgres(organizationId);
  }

  // Reset database state (useful for automated tests)
  resetData(): void {
    this.organizations.clear();
    this.users.clear();
    this.academicYears.clear();
    this.terms.clear();
    this.gradeLevels.clear();
    this.classrooms.clear();
    this.subjects.clear();
    this.courses.clear();
    this.lessons.clear();
    this.assignments.clear();
    this.submissions.clear();
    this.attendanceSessions.clear();
    this.attendanceRecords.clear();
    this.assessments.clear();
    this.assessmentGrades.clear();
    this.storageObjects.clear();
    this.auditLogs.clear();
    this.invitations.clear();
    this.organizationMemberships.clear();
    this.passwordResetTokens.clear();
    this.emailVerificationTokens.clear();
    this.phoneVerificationOtps.clear();
    this.oauthStates.clear();
    this.aiConversations.clear();
    this.aiMessages.clear();
    this.aiUsageRecords.clear();
    this.aiDocumentChunks.clear();
    this.teacherAssignments.clear();
    this.studentEnrollments.clear();
    this.parentStudentLinks.clear();
    this.studentRecords.clear();
    this.studentBehaviorRecords.clear();
    this.studentLifecycleEvents.clear();
    this.notifications.clear();
    this.seedInitialData();
  }

  // ==========================================
  // Notification Management Operations
  // ==========================================

  createNotification(data: Omit<NotificationItem, 'id' | 'createdAt' | 'isRead'>): NotificationItem {
    const id = `notif_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const notification: NotificationItem = {
      id,
      organizationId: data.organizationId,
      recipientId: data.recipientId,
      recipientRole: data.recipientRole,
      type: data.type,
      title: data.title,
      body: data.body,
      data: data.data || {},
      channels: data.channels || ['IN_APP'],
      isRead: false,
      createdAt: new Date().toISOString(),
    };

    this.notifications.set(id, notification);
    return notification;
  }

  getNotifications(
    orgId: string,
    recipientId: string,
    filter?: { unreadOnly?: boolean; limit?: number }
  ): NotificationItem[] {
    let items = Array.from(this.notifications.values()).filter(
      (n) => n.organizationId === orgId && n.recipientId === recipientId
    );

    if (filter?.unreadOnly) {
      items = items.filter((n) => !n.isRead);
    }

    // Sort newest first
    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    if (filter?.limit) {
      items = items.slice(0, filter.limit);
    }

    return items;
  }

  markNotificationAsRead(id: string, orgId: string, recipientId: string): boolean {
    const notif = this.notifications.get(id);
    if (!notif || notif.organizationId !== orgId || notif.recipientId !== recipientId) {
      return false;
    }

    notif.isRead = true;
    notif.readAt = new Date().toISOString();
    this.notifications.set(id, notif);
    return true;
  }

  markAllNotificationsAsRead(orgId: string, recipientId: string): number {
    let count = 0;
    const now = new Date().toISOString();

    for (const [id, notif] of this.notifications.entries()) {
      if (notif.organizationId === orgId && notif.recipientId === recipientId && !notif.isRead) {
        notif.isRead = true;
        notif.readAt = now;
        this.notifications.set(id, notif);
        count++;
      }
    }

    return count;
  }

  getUnreadNotificationCount(orgId: string, recipientId: string): number {
    let count = 0;
    for (const notif of this.notifications.values()) {
      if (notif.organizationId === orgId && notif.recipientId === recipientId && !notif.isRead) {
        count++;
      }
    }
    return count;
  }

  // Verification helpers
  isSubjectInOrg(subjectId: string, orgId: string): boolean {
    const subject = this.subjects.get(subjectId);
    return Boolean(subject && subject.organizationId === orgId);
  }

  isTermInOrg(termId: string, orgId: string): boolean {
    const term = this.terms.get(termId);
    return Boolean(term && term.organizationId === orgId);
  }

  isClassroomInOrg(classroomId: string, orgId: string): boolean {
    const classroom = this.classrooms.get(classroomId);
    return Boolean(classroom && classroom.organizationId === orgId);
  }

  isGradeLevelInOrg(gradeId: string, orgId: string): boolean {
    const gradeLevel = this.gradeLevels.get(gradeId);
    return Boolean(gradeLevel && gradeLevel.organizationId === orgId);
  }

  isAcademicYearInOrg(yearId: string, orgId: string): boolean {
    const y = this.academicYears.get(yearId);
    return Boolean(y && y.organizationId === orgId);
  }

  // ==========================================
  // Phase 5.1: Curriculum Units Management
  // ==========================================

  getUnitsByCourse(courseId: string, orgId: string): CurriculumUnit[] {
    return this.curriculumUnitRepository.getUnitsByCourse(courseId, orgId);
  }

  getUnitById(unitId: string, orgId: string): CurriculumUnit | undefined {
    return this.curriculumUnitRepository.getUnitById(unitId, orgId);
  }

  createUnit(data: Omit<CurriculumUnit, 'id' | 'createdAt' | 'updatedAt'>): CurriculumUnit {
    return this.curriculumUnitRepository.createUnit(data);
  }

  updateUnit(id: string, orgId: string, updates: Partial<CurriculumUnit>): CurriculumUnit | undefined {
    return this.curriculumUnitRepository.updateUnit(id, orgId, updates);
  }

  deleteUnit(id: string, orgId: string): boolean {
    return this.curriculumUnitRepository.deleteUnit(id, orgId);
  }

  reorderUnits(courseId: string, orgId: string, unitIds: string[]): CurriculumUnit[] | undefined {
    return this.curriculumUnitRepository.reorderUnits(courseId, orgId, unitIds);
  }

  private detachCurriculumUnitLinks(id: string, orgId: string): void {
    this.lessons.forEach((lesson, lessonId) => {
      if (lesson.organizationId === orgId && lesson.unitId === id) {
        this.lessons.set(lessonId, { ...lesson, unitId: undefined, unitTitle: undefined });
      }
    });
    this.libraryResources.forEach((resource, resourceId) => {
      if (resource.organizationId === orgId && resource.unitId === id) {
        this.libraryResources.set(resourceId, { ...resource, unitId: undefined, unitTitle: undefined });
      }
    });
  }

  // ==========================================
  // Phase 5.1: Digital Learning Library Resources
  // ==========================================

  getLibraryResources(
    orgId: string,
    filter?: {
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
    }
  ): LibraryResource[] {
    let resources = Array.from(this.libraryResources.values()).filter((r) => r.organizationId === orgId);
    const { termId, ...resourceFilter } = filter ?? {};

    resources = filterLibraryResourcesByRole(resources, filter);

    if (termId) {
      resources = resources.filter((resource) =>
        Boolean(resource.courseId && this.getCourseById(resource.courseId, orgId)?.termId === termId),
      );
    }

    return selectLibraryResources(resources, resourceFilter);
  }

  getLibraryResourceById(id: string, orgId: string): LibraryResource | undefined {
    const res = this.libraryResources.get(id);
    if (!res || res.organizationId !== orgId) return undefined;
    return res;
  }

  createLibraryResource(
    data: Omit<LibraryResource, 'id' | 'viewCount' | 'downloadCount' | 'completionCount' | 'createdAt' | 'updatedAt' | 'tags' | 'aiSearchable'> & {
      tags?: string[];
      aiSearchable?: boolean;
    }
  ): LibraryResource {
    const id = `res_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const subject = lookupOptional(data.subjectId, relatedId => this.subjects.get(relatedId));
    const gradeLevel = lookupOptional(data.gradeLevelId, relatedId => this.gradeLevels.get(relatedId));
    const course = lookupOptional(data.courseId, relatedId => this.courses.get(relatedId));
    const unit = lookupOptional(data.unitId, relatedId => this.curriculumUnits.get(relatedId));
    const lesson = lookupOptional(data.lessonId, relatedId => this.lessons.get(relatedId));
    const uploader = this.users.get(data.uploadedBy);

    const resource: LibraryResource = {
      ...data,
      id,
      tags: Array.isArray(data.tags) ? data.tags : [],
      aiSearchable: data.aiSearchable !== false,
      subjectName: subject?.name,
      gradeLevelName: gradeLevel?.name,
      courseTitle: course?.title,
      unitTitle: unit?.title,
      lessonTitle: lesson?.title,
      authorName: uploader?.fullName || data.authorName || 'معلم',
      viewCount: 0,
      downloadCount: 0,
      completionCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.libraryResources.set(id, resource);
    return resource;
  }

  updateLibraryResource(id: string, orgId: string, updates: Partial<LibraryResource>): LibraryResource | undefined {
    const res = this.getLibraryResourceById(id, orgId);
    if (!res) return undefined;

    const safeUpdates = pickLibraryResourceUpdates(updates);
    const next = { ...res, ...safeUpdates };

    if (next.subjectId && !this.getSubjectById(next.subjectId, orgId)) return undefined;
    if (next.gradeLevelId && !this.getGradeLevelById(next.gradeLevelId, orgId)) return undefined;
    const course = next.courseId ? this.getCourseById(next.courseId, orgId) : undefined;
    if (next.courseId && !course) return undefined;
    const unit = next.unitId ? this.getUnitById(next.unitId, orgId) : undefined;
    if (next.unitId && !unit) return undefined;
    if (unit && course && unit.courseId !== course.id) return undefined;
    const lesson = next.lessonId ? this.getLessonById(next.lessonId, orgId) : undefined;
    if (next.lessonId && !lesson) return undefined;
    if (lesson && course && lesson.courseId !== course.id) return undefined;
    const subject = next.subjectId ? this.getSubjectById(next.subjectId, orgId) : undefined;
    const gradeLevel = next.gradeLevelId ? this.getGradeLevelById(next.gradeLevelId, orgId) : undefined;

    const updated: LibraryResource = {
      ...next,
      subjectName: subject?.name,
      gradeLevelName: gradeLevel?.name,
      courseTitle: course?.title,
      unitTitle: unit?.title,
      lessonTitle: lesson?.title,
      updatedAt: new Date().toISOString(),
    };

    this.libraryResources.set(id, updated);
    return updated;
  }

  deleteLibraryResource(id: string, orgId: string): boolean {
    const res = this.getLibraryResourceById(id, orgId);
    if (!res) return false;
    this.libraryResources.delete(id);
    return true;
  }

  recordResourceActivity(data: Omit<ResourceActivity, 'id' | 'timestamp'>): ResourceActivity {
    const id = `act_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const user = this.users.get(data.userId);

    const activity: ResourceActivity = {
      ...data,
      id,
      userName: user?.fullName,
      timestamp: now,
    };
    this.resourceActivities.set(id, activity);

    // Increment resource stats
    const res = this.libraryResources.get(data.resourceId);
    if (res && res.organizationId === data.organizationId) {
      if (data.action === 'VIEWED') res.viewCount = (res.viewCount || 0) + 1;
      if (data.action === 'DOWNLOADED') res.downloadCount = (res.downloadCount || 0) + 1;
      if (data.action === 'COMPLETED') res.completionCount = (res.completionCount || 0) + 1;
      this.libraryResources.set(res.id, res);
    }

    return activity;
  }

  getLibraryStats(orgId: string): LibraryStats {
    const resources = Array.from(this.libraryResources.values()).filter((r) => r.organizationId === orgId);

    return summarizeLibraryResources(
      resources,
      id => this.subjects.get(id)?.name,
      id => this.gradeLevels.get(id)?.name,
    );
  }
}

export const db = new PlatformDatabase();
