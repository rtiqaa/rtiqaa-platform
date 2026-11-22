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
  Assessment,
  AssessmentGrade,
  CurriculumUnit,
  LibraryResource,
  ResourceActivity,
  TeacherAssignment,
  StudentEnrollment,
  StudentRecord,
  StudentBehaviorRecord,
  StudentLifecycleEvent,
  ParentStudentLink,
  OrganizationMembership,
  NotificationItem,
} from './types.ts';
import { hashPassword } from './security.ts';

export interface SeedTarget {
  setOrganization(id: string, value: Organization): void;
  setUser(id: string, value: User): void;
  getUsers(): User[];
  setAcademicYear(id: string, value: AcademicYear): void;
  setTerm(id: string, value: Term): void;
  setGradeLevel(id: string, value: GradeLevel): void;
  setClassroom(id: string, value: Classroom): void;
  setSubject(id: string, value: Subject): void;
  setCourse(id: string, value: Course): void;
  setLesson(id: string, value: Lesson): void;
  getLesson(id: string): Lesson | undefined;
  setAssignment(id: string, value: Assignment): void;
  setSubmission(id: string, value: Submission): void;
  setAttendanceSession(id: string, value: AttendanceSession): void;
  setAttendanceRecord(id: string, value: AttendanceRecord): void;
  getAttendanceRecord(id: string): AttendanceRecord | undefined;
  setAssessment(id: string, value: Assessment): void;
  setAssessmentGrade(id: string, value: AssessmentGrade): void;
  setTeacherAssignment(id: string, value: TeacherAssignment): void;
  setStudentEnrollment(id: string, value: StudentEnrollment): void;
  setStudentRecord(id: string, value: StudentRecord): void;
  setStudentBehaviorRecord(id: string, value: StudentBehaviorRecord): void;
  setStudentLifecycleEvent(id: string, value: StudentLifecycleEvent): void;
  setParentStudentLink(id: string, value: ParentStudentLink): void;
  setCurriculumUnit(id: string, value: CurriculumUnit): void;
  setLibraryResource(id: string, value: LibraryResource): void;
  setResourceActivity(id: string, value: ResourceActivity): void;
  addMembership(data: Omit<OrganizationMembership, 'id' | 'joinedAt'>): OrganizationMembership;
  createNotification(data: Omit<NotificationItem, 'id' | 'createdAt' | 'isRead'>): NotificationItem;
}

const seedHistoricAttendance = (
  target: SeedTarget,
  courseMath10AId: string,
  student1: User,
  schoolAId: string,
  class10AId: string,
  teacherMath: User,
): void => {
  const histDates = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-07'];
  for (let i = 0; i < histDates.length; i++) {
    const attendanceDate = histDates[i];
    const recKey = `att_${courseMath10AId}_${student1.id}_${attendanceDate}`;
    const isExcused = i === 3;
    target.setAttendanceRecord(recKey, {
      id: recKey,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      studentId: student1.id,
      studentName: student1.fullName,
      studentIdNumber: student1.studentIdNumber,
      recordedBy: teacherMath.id,
      recordedByName: teacherMath.fullName,
      date: attendanceDate,
      status: isExcused ? 'EXCUSED' : 'PRESENT',
      notes: isExcused ? 'إجازة مرضية معتمدة' : undefined,
      createdAt: `${attendanceDate}T08:00:00Z`,
    });
  }
};

interface SeedStudentEnrollmentItem {
  user: User;
  roll: string;
  classroomId: string;
  classroomName: string;
}

const seedStudentEnrollments = (
  target: SeedTarget,
  studentsList: SeedStudentEnrollmentItem[],
  schoolAId: string,
  grade10Id: string,
  yearAId: string,
): void => {
  for (const item of studentsList) {
    const enrId = `enr_horizon_${item.user.id}`;
    target.setStudentEnrollment(enrId, {
      id: enrId,
      organizationId: schoolAId,
      studentId: item.user.id,
      studentName: item.user.fullName,
      studentEmail: item.user.email,
      studentIdNumber: item.user.studentIdNumber,
      classroomId: item.classroomId,
      classroomName: item.classroomName,
      gradeLevelId: grade10Id,
      gradeLevelName: 'الصف العاشر (الأول الثانوي)',
      academicYearId: yearAId,
      academicYearName: 'العام الدراسي 2026-2027',
      rollNumber: item.roll,
      status: 'ACTIVE',
      enrolledAt: '2026-08-20T00:00:00Z',
      updatedAt: '2026-08-20T00:00:00Z',
    });
  }
};

const seedUsersMembershipsAndPasswords = (target: SeedTarget): void => {
  for (const user of target.getUsers()) {
    user.emailVerified = true;
    user.phoneVerified = true;
    user.authProviders = ['email'];
    if (!user.passwordHash) {
      user.passwordHash = hashPassword('Password@2026');
    }
    if (!user.organizationId) throw new Error('Seed user must belong to an organization');
    target.addMembership({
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
};

const updateLiveSessionRecord = (
  rec: ReturnType<SeedTarget['getAttendanceRecord']>,
  sess1Id: string,
  fullName: string,
): void => {
  if (!rec) return;
  rec.sessionId = sess1Id;
  rec.classroomName = 'شعبة 10-أ (علمي)';
  rec.recordedByName = fullName;
};

const updateLessonsWithUnits = (
  target: SeedTarget,
  lesson1Id: string,
  lesson2Id: string,
  unit1MathId: string,
  unit2MathId: string,
): void => {
  const les1 = target.getLesson(lesson1Id);
  if (les1) {
    les1.unitId = unit1MathId;
    les1.unitTitle = 'الوحدة الأولى: الجبر والتحليل الرياضي المتقدم';
  }
  const les2 = target.getLesson(lesson2Id);
  if (les2) {
    les2.unitId = unit2MathId;
    les2.unitTitle = 'الوحدة الثانية: الجبر الخطي والمصفوفات والمحددات';
  }
};
export const seedInitialData = (target: SeedTarget): void => {
    // 1. School A: Horizon Smart Schools
    const schoolAId = 'org_horizon_001';
    const schoolA: Organization = {
      id: schoolAId,
      slug: 'horizon',
      name: 'مدارس الأفق الذكية (Horizon Smart Schools)',
      legalName: 'شركة مدارس الأفق للتعليم والتربية الذكية',
      countryCode: 'SA',
      timezone: 'Asia/Riyadh',
      locale: 'ar',
      logoUrl: '',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setOrganization(schoolAId, schoolA);

    // 2. School B: Elite Model Schools (To verify tenant isolation)
    const schoolBId = 'org_elite_002';
    const schoolB: Organization = {
      id: schoolBId,
      slug: 'elite',
      name: 'أكاديمية النخبة الدولية (Elite International Academy)',
      legalName: 'شركة النخبة الدولية للتعليم المتقدم',
      countryCode: 'SA',
      timezone: 'Asia/Riyadh',
      locale: 'ar',
      logoUrl: '',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setOrganization(schoolBId, schoolB);

    // School A: Academic Year & Term
    const yearAId = 'ay_horizon_2026';
    target.setAcademicYear(yearAId, {
      id: yearAId,
      organizationId: schoolAId,
      name: 'العام الدراسي 2026-2027',
      startDate: '2026-08-20',
      endDate: '2027-06-15',
      isCurrent: true,
    });

    const termAId = 'term_horizon_t1';
    target.setTerm(termAId, {
      id: termAId,
      organizationId: schoolAId,
      academicYearId: yearAId,
      name: 'الفصل الدراسي الأول (الخريف)',
      startDate: '2026-08-20',
      endDate: '2026-11-25',
      isCurrent: true,
    });

    const termA2Id = 'term_horizon_t2';
    target.setTerm(termA2Id, {
      id: termA2Id,
      organizationId: schoolAId,
      academicYearId: yearAId,
      name: 'الفصل الدراسي الثاني (الربيع)',
      startDate: '2026-12-05',
      endDate: '2027-03-10',
      isCurrent: false,
    });

    // School A: Grade Level & Classrooms
    const grade10Id = 'grd_horizon_g10';
    target.setGradeLevel(grade10Id, {
      id: grade10Id,
      organizationId: schoolAId,
      name: 'الصف العاشر (الأول ثانوي)',
      sequenceOrder: 10,
    });

    const grade11Id = 'grd_horizon_g11';
    target.setGradeLevel(grade11Id, {
      id: grade11Id,
      organizationId: schoolAId,
      name: 'الصف الحادي عشر (الثاني ثانوي)',
      sequenceOrder: 11,
    });

    const class10AId = 'class_horizon_10a';
    target.setClassroom(class10AId, {
      id: class10AId,
      organizationId: schoolAId,
      gradeLevelId: grade10Id,
      name: 'شعبة 10-أ (علمي)',
      capacity: 32,
    });

    const class10BId = 'class_horizon_10b';
    target.setClassroom(class10BId, {
      id: class10BId,
      organizationId: schoolAId,
      gradeLevelId: grade10Id,
      name: 'شعبة 10-ب (عام)',
      capacity: 30,
    });

    // School A: Subjects
    const mathSubId = 'sub_horizon_math';
    target.setSubject(mathSubId, {
      id: mathSubId,
      organizationId: schoolAId,
      name: 'الرياضيات العامة والتحليل',
      code: 'MATH-101',
      color: '#10b981',
      description: 'منهج الجبر، التفاضل والتكامل للمرحلة الثانوية',
    });

    const physicsSubId = 'sub_horizon_phys';
    target.setSubject(physicsSubId, {
      id: physicsSubId,
      organizationId: schoolAId,
      name: 'الفيزياء التجريبية والميكانيكا',
      code: 'PHYS-101',
      color: '#3b82f6',
      description: 'قوانين الحركة والميكانيكا الكلاسيكية',
    });

    const arabicSubId = 'sub_horizon_arab';
    target.setSubject(arabicSubId, {
      id: arabicSubId,
      organizationId: schoolAId,
      name: 'اللغة العربية والأدب',
      code: 'ARAB-101',
      color: '#f59e0b',
      description: 'البلاغة، النحو، وقراءة النصوص التراثية',
    });

    // School A: Users (Admin, 2 Teachers, 4 Students)
    const adminA: User = {
      id: 'usr_horizon_admin',
      organizationId: schoolAId,
      email: 'admin@horizon.edu.sa',
      fullName: 'د. عبد الله المنصور (مدير المدرسة)',
      role: 'ORG_ADMIN',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(adminA.id, adminA);

    const teacherMath: User = {
      id: 'usr_horizon_teacher',
      organizationId: schoolAId,
      email: 'teacher@horizon.edu.sa',
      fullName: 'أ. أحمد الشمري (معلم الرياضيات)',
      role: 'TEACHER',
      teacherSpecialization: 'الرياضيات والفيزياء المتقدمة',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(teacherMath.id, teacherMath);

    const teacherArabic: User = {
      id: 'usr_horizon_t_sarah',
      organizationId: schoolAId,
      email: 'teacher2@horizon.edu.sa',
      fullName: 'أ. سارة الغامدي (معلمة اللغة العربية)',
      role: 'TEACHER',
      teacherSpecialization: 'اللغة العربية والبلاغة',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(teacherArabic.id, teacherArabic);

    const student1: User = {
      id: 'usr_horizon_s_omar',
      organizationId: schoolAId,
      email: 'student@horizon.edu.sa',
      fullName: 'عمر خالد السعيد',
      role: 'STUDENT',
      studentIdNumber: 'STD-2026-001',
      classroomId: class10AId,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(student1.id, student1);

    const student2: User = {
      id: 'usr_horizon_s_noura',
      organizationId: schoolAId,
      email: 'student2@horizon.edu.sa',
      fullName: 'نورة العتيبي',
      role: 'STUDENT',
      studentIdNumber: 'STD-2026-002',
      classroomId: class10AId,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(student2.id, student2);

    const student3: User = {
      id: 'usr_horizon_s_faisal',
      organizationId: schoolAId,
      email: 'faisal.m@horizon.edu.sa',
      fullName: 'فيصل المطيري',
      role: 'STUDENT',
      studentIdNumber: 'STD-2026-003',
      classroomId: class10AId,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(student3.id, student3);

    const student4: User = {
      id: 'usr_horizon_s_reem',
      organizationId: schoolAId,
      email: 'reem.k@horizon.edu.sa',
      fullName: 'ريم القحطاني',
      role: 'STUDENT',
      studentIdNumber: 'STD-2026-004',
      classroomId: class10BId,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(student4.id, student4);

    const parent1: User = {
      id: 'usr_horizon_p_khalid',
      organizationId: schoolAId,
      email: 'parent@horizon.edu.sa',
      fullName: 'خالد السعيد (ولي أمر)',
      role: 'PARENT',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(parent1.id, parent1);

    // School A: Courses
    const courseMath10AId = 'crs_horizon_math_10a';
    target.setCourse(courseMath10AId, {
      id: courseMath10AId,
      organizationId: schoolAId,
      subjectId: mathSubId,
      termId: termAId,
      teacherId: teacherMath.id,
      classroomId: class10AId,
      title: 'الرياضيات - الصف العاشر (شعبة أ)',
      description: 'شرح شامل للمصفوفات والدوال اللوغاريتمية وحساب المثلثات',
      subjectName: 'الرياضيات العامة والتحليل',
      teacherName: teacherMath.fullName,
      classroomName: 'شعبة 10-أ (علمي)',
    });

    const coursePhy10AId = 'crs_horizon_phys_10a';
    target.setCourse(coursePhy10AId, {
      id: coursePhy10AId,
      organizationId: schoolAId,
      subjectId: physicsSubId,
      termId: termAId,
      teacherId: teacherMath.id,
      classroomId: class10AId,
      title: 'الفيزياء - الصف العاشر (شعبة أ)',
      description: 'مقرر الفيزياء التفاعلي والتجارب المعملية الرقمية',
      subjectName: 'الفيزياء التجريبية والميكانيكا',
      teacherName: teacherMath.fullName,
      classroomName: 'شعبة 10-أ (علمي)',
    });

    const courseArabic10AId = 'crs_horizon_arab_10a';
    target.setCourse(courseArabic10AId, {
      id: courseArabic10AId,
      organizationId: schoolAId,
      subjectId: arabicSubId,
      termId: termAId,
      teacherId: teacherArabic.id,
      classroomId: class10AId,
      title: 'اللغة العربية والبلاغة - الصف العاشر (شعبة أ)',
      description: 'مقرر اللغة العربية والأدب والبلاغة والنقد',
      subjectName: 'اللغة العربية والأدب',
      teacherName: teacherArabic.fullName,
      classroomName: 'شعبة 10-أ (علمي)',
    });

    // School A: Lessons
    const lesson1Id = 'lsn_horizon_math_01';
    target.setLesson(lesson1Id, {
      id: lesson1Id,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      title: 'مقدمة في الدوال الأسية واللوغاريتمات',
      contentHtml: `
        <h3>مقدمة في الدوال الأسية</h3>
        <p>في هذا الدرس سنتعرف على خصائص الدوال الأسية، كيفية تحويل المعادلات الأسية إلى لوغاريتمية، وتطبيقاتها في النمو السكاني والحسابات المالية.</p>
        <h4>الأهداف التعليمية للدرس:</h4>
        <ul>
          <li>فهم المفهوم الهندسي لميل الخط المستقيم ومعدل التغير.</li>
          <li>تمثيل المعادلات الخطية بيانياً على المستوى الإحداثي.</li>
          <li>حل أنظمة المعادلات الخطية بطريقة الحذف والتعويض.</li>
        </ul>
      `,
      mediaUrl: 'https://images.unsplash.com/photo-1635070041078-e363dbe005cb?w=1200&auto=format&fit=crop&q=80',
      attachments: [
        { name: 'ملخص_الدوال_الخطية.pdf', url: '#', size: '1.4 MB' },
        { name: 'تمارين_تطبيقية_محلولة.pdf', url: '#', size: '850 KB' },
      ],
      orderIndex: 1,
      isPublished: true,
      createdAt: '2026-09-02T08:00:00Z',
      updatedAt: '2026-09-02T08:00:00Z',
    });

    const lesson2Id = 'lsn_horizon_math_02';
    target.setLesson(lesson2Id, {
      id: lesson2Id,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      title: 'المصفوفات والعمليات الجبرية الخطية',
      contentHtml: `
        <h3>المصفوفات وتطبيقاتها في الحوسبة</h3>
        <p>المصفوفة هي جدول مستطيل من الأعداد مرتبة في صفوف وأعمدة. تُستخدم المصفوفات كأساس لمعالجة الصور وخوارزميات الذكاء الاصطناعي.</p>
      `,
      orderIndex: 2,
      isPublished: true,
      createdAt: '2026-09-09T08:00:00Z',
      updatedAt: '2026-09-09T08:00:00Z',
    });

    // School A: Assignments
    const assign1Id = 'asg_horizon_math_01';
    target.setAssignment(assign1Id, {
      id: assign1Id,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      title: 'الواجب الأول: حل معادلات اللوغاريتمات المركبة',
      description: 'حل المسائل من 1 إلى 8 في صفحة 42، مع كتابة خطوات التحويل والتبسيط كاملة.',
      maxScore: 20,
      dueDate: '2026-10-15T23:59:00Z',
      createdAt: '2026-09-03T10:00:00Z',
    });

    const assign2Id = 'asg_horizon_math_02';
    target.setAssignment(assign2Id, {
      id: assign2Id,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      title: 'المهمة الأدائية: ضرب المصفوفات والتطبيقات الواقعية',
      description: 'تصميم مسألة واقعية وتطبيق مصفوفة 3x3 لحلها.',
      maxScore: 30,
      dueDate: '2026-10-30T23:59:00Z',
      createdAt: '2026-09-10T10:00:00Z',
    });

    // School A: Submissions & Grades
    const sub1Id = 'sub_omar_01';
    target.setSubmission(sub1Id, {
      id: sub1Id,
      organizationId: schoolAId,
      assignmentId: assign1Id,
      studentId: student1.id,
      studentName: student1.fullName,
      submissionText: 'تم حل جميع المسائل الثمانية وتدوين خطوات التحويل بالتفصيل في المرفق.',
      fileAttachmentUrl: 'حل_عمر_السعيد_رياضيات.pdf',
      score: 19.5,
      teacherFeedback: 'إجابة نموذجية ومنظمة جداً يا عمر. أحسنت!',
      submittedAt: '2026-10-14T15:30:00Z',
      gradedAt: '2026-10-15T10:00:00Z',
    });

    const sub2Id = 'sub_noura_01';
    target.setSubmission(sub2Id, {
      id: sub2Id,
      organizationId: schoolAId,
      assignmentId: assign1Id,
      studentId: student2.id,
      studentName: student2.fullName,
      submissionText: 'مرفق حلول المعادلات الستة الأولى والمسألة الإضافية.',
      fileAttachmentUrl: 'حل_نورة_الفهد_رياضيات.pdf',
      score: 18.0,
      teacherFeedback: 'عمل ممتاز، راجعي فقط إشارة الحد الأخير في المسألة 5.',
      submittedAt: '2026-10-14T18:45:00Z',
      gradedAt: '2026-10-15T11:20:00Z',
    });

    // School A: Attendance Records
    const today = new Date().toISOString().split('T')[0];
    target.setAttendanceRecord(`att_${courseMath10AId}_${student1.id}_${today}`, {
      id: `att_${courseMath10AId}_${student1.id}_${today}`,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      classroomId: class10AId,
      studentId: student1.id,
      studentName: student1.fullName,
      recordedBy: teacherMath.id,
      date: today,
      status: 'PRESENT',
      createdAt: new Date().toISOString(),
    });

    target.setAttendanceRecord(`att_${courseMath10AId}_${student2.id}_${today}`, {
      id: `att_${courseMath10AId}_${student2.id}_${today}`,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      classroomId: class10AId,
      studentId: student2.id,
      studentName: student2.fullName,
      recordedBy: teacherMath.id,
      date: today,
      status: 'PRESENT',
      createdAt: new Date().toISOString(),
    });

    target.setAttendanceRecord(`att_${courseMath10AId}_${student3.id}_${today}`, {
      id: `att_${courseMath10AId}_${student3.id}_${today}`,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      classroomId: class10AId,
      studentId: student3.id,
      studentName: student3.fullName,
      recordedBy: teacherMath.id,
      date: today,
      status: 'LATE',
      notes: 'تأخر 10 دقائق بعذر مقبول',
      createdAt: new Date().toISOString(),
    });

    // --- School B: Elite Model Schools (Isolated Tenant) ---
    const adminB: User = {
      id: 'usr_elite_admin',
      organizationId: schoolBId,
      email: 'admin@elite.edu.sa',
      fullName: 'Dr. Sarah Jenkins (Elite Admin)',
      role: 'ORG_ADMIN',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(adminB.id, adminB);

    const teacherB: User = {
      id: 'usr_elite_teacher',
      organizationId: schoolBId,
      email: 'teacher.sara@elite.edu.sa',
      fullName: 'Prof. Marcus Vance (Elite Teacher)',
      role: 'TEACHER',
      teacherSpecialization: 'Advanced Physics & AI',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(teacherB.id, teacherB);

    const studentB: User = {
      id: 'usr_elite_student',
      organizationId: schoolBId,
      email: 'student@elite.edu.sa',
      fullName: 'Zaid Al-Harbi (Elite Student)',
      role: 'STUDENT',
      studentIdNumber: 'ELT-2026-099',
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setUser(studentB.id, studentB);

    // School B: Academic Structure & Courses
    const yearBId = 'year_elite_1448';
    target.setAcademicYear(yearBId, {
      id: yearBId,
      organizationId: schoolBId,
      name: 'Academic Year 2026-2027 (1448H)',
      startDate: '2026-09-01',
      endDate: '2027-06-30',
      isCurrent: true,
    });

    const termBId = 'term_elite_t1';
    target.setTerm(termBId, {
      id: termBId,
      organizationId: schoolBId,
      academicYearId: yearBId,
      name: 'Trimester 1',
      startDate: '2026-09-01',
      endDate: '2026-11-30',
      isCurrent: true,
    });

    const gradeBId = 'grd_elite_10';
    target.setGradeLevel(gradeBId, {
      id: gradeBId,
      organizationId: schoolBId,
      name: 'Grade 10 (Advanced)',
      sequenceOrder: 10,
    });

    const classBId = 'cls_elite_10a';
    target.setClassroom(classBId, {
      id: classBId,
      organizationId: schoolBId,
      gradeLevelId: gradeBId,
      name: 'Section 10-Alpha',
      capacity: 25,
    });

    const physSubId = 'sbj_elite_phys';
    target.setSubject(physSubId, {
      id: physSubId,
      organizationId: schoolBId,
      name: 'Advanced Physics',
      code: 'PHY-101',
    });

    const coursePhys10AId = 'crs_elite_phys_10a';
    target.setCourse(coursePhys10AId, {
      id: coursePhys10AId,
      organizationId: schoolBId,
      subjectId: physSubId,
      termId: termBId,
      teacherId: teacherB.id,
      classroomId: classBId,
      title: 'Advanced Physics - Grade 10',
      description: 'Quantum mechanics and classical kinematics',
      subjectName: 'Advanced Physics',
      teacherName: teacherB.fullName,
      classroomName: 'Section 10-Alpha',
    });

    // School A: Teacher Assignments
    const taMathAId = 'ta_horizon_math_10a';
    target.setTeacherAssignment(taMathAId, {
      id: taMathAId,
      organizationId: schoolAId,
      teacherId: teacherMath.id,
      teacherName: teacherMath.fullName,
      teacherEmail: teacherMath.email,
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات المتقدمة - الصف العاشر',
      subjectId: mathSubId,
      subjectName: 'الرياضيات العامة والتحليل',
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      academicYearId: yearAId,
      academicYearName: 'العام الدراسي 2026-2027',
      role: 'PRIMARY_TEACHER',
      weeklyHours: 5,
      status: 'ACTIVE',
      createdAt: '2026-08-20T00:00:00Z',
      updatedAt: '2026-08-20T00:00:00Z',
    });

    const taArabAId = 'ta_horizon_arab_10a';
    target.setTeacherAssignment(taArabAId, {
      id: taArabAId,
      organizationId: schoolAId,
      teacherId: teacherArabic.id,
      teacherName: teacherArabic.fullName,
      teacherEmail: teacherArabic.email,
      courseId: courseArabic10AId,
      courseTitle: 'اللغة العربية والبلاغة - الصف العاشر',
      subjectId: arabicSubId,
      subjectName: 'اللغة العربية والأدب',
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      academicYearId: yearAId,
      academicYearName: 'العام الدراسي 2026-2027',
      role: 'PRIMARY_TEACHER',
      weeklyHours: 4,
      status: 'ACTIVE',
      createdAt: '2026-08-20T00:00:00Z',
      updatedAt: '2026-08-20T00:00:00Z',
    });

    // School A: Student Enrollments
    const studentsListA = [
      { user: student1, roll: '10A-01', classroomId: class10AId, classroomName: 'شعبة 10-أ (علمي)' },
      { user: student2, roll: '10A-02', classroomId: class10AId, classroomName: 'شعبة 10-أ (علمي)' },
      { user: student3, roll: '10A-03', classroomId: class10AId, classroomName: 'شعبة 10-أ (علمي)' },
      { user: student4, roll: '10B-01', classroomId: class10BId, classroomName: 'شعبة 10-ب (عام)' },
    ];
    seedStudentEnrollments(target, studentsListA, schoolAId, grade10Id, yearAId);

    // School B: Teacher Assignment & Student Enrollment
    const taPhysBId = 'ta_elite_phys_10a';
    target.setTeacherAssignment(taPhysBId, {
      id: taPhysBId,
      organizationId: schoolBId,
      teacherId: teacherB.id,
      teacherName: teacherB.fullName,
      teacherEmail: teacherB.email,
      courseId: coursePhys10AId,
      courseTitle: 'Advanced Physics - Grade 10',
      subjectId: physSubId,
      subjectName: 'Advanced Physics',
      classroomId: classBId,
      classroomName: 'Section 10-Alpha',
      academicYearId: yearBId,
      academicYearName: 'Academic Year 2026-2027 (1448H)',
      role: 'PRIMARY_TEACHER',
      weeklyHours: 6,
      status: 'ACTIVE',
      createdAt: '2026-09-01T00:00:00Z',
      updatedAt: '2026-09-01T00:00:00Z',
    });

    const enrBId = `enr_elite_${studentB.id}`;
    target.setStudentEnrollment(enrBId, {
      id: enrBId,
      organizationId: schoolBId,
      studentId: studentB.id,
      studentName: studentB.fullName,
      studentEmail: studentB.email,
      studentIdNumber: studentB.studentIdNumber,
      classroomId: classBId,
      classroomName: 'Section 10-Alpha',
      gradeLevelId: gradeBId,
      gradeLevelName: 'Grade 10 (Advanced)',
      academicYearId: yearBId,
      academicYearName: 'Academic Year 2026-2027 (1448H)',
      rollNumber: 'ELT-10A-01',
      status: 'ACTIVE',
      enrolledAt: '2026-09-01T00:00:00Z',
      updatedAt: '2026-09-01T00:00:00Z',
    });

    // School A: Student Records (Comprehensive SIS Profiles)
    const stdRec1: StudentRecord = {
      id: `std_rec_${student1.id}`,
      organizationId: schoolAId,
      studentId: student1.id,
      nationalId: '1098765432',
      dateOfBirth: '2010-04-15',
      gender: 'MALE',
      bloodType: 'O+',
      nationality: 'سعودي',
      admissionDate: '2024-09-01',
      status: 'ACTIVE',
      medicalConditions: 'لا توجد حالات مزمنة',
      allergies: 'حساسية خفيفة من الفول السوداني',
      specialDietaryNeeds: 'وجبات خالية من المكسرات',
      emergencyContactName: 'خالد السعيد (الأب)',
      emergencyContactPhone: '+966501234567',
      emergencyContactRelationship: 'FATHER',
      previousSchool: 'مدارس الرواد النموذجية',
      giftedProgram: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setStudentRecord(stdRec1.id, stdRec1);

    const stdRec2: StudentRecord = {
      id: `std_rec_${student2.id}`,
      organizationId: schoolAId,
      studentId: student2.id,
      nationalId: '1087654321',
      dateOfBirth: '2010-08-22',
      gender: 'FEMALE',
      bloodType: 'A+',
      nationality: 'سعودية',
      admissionDate: '2024-09-01',
      status: 'ACTIVE',
      emergencyContactName: 'فاطمة العتيبي (الأم)',
      emergencyContactPhone: '+966507654321',
      emergencyContactRelationship: 'MOTHER',
      previousSchool: 'مدارس المستقبل الأهلية',
      giftedProgram: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setStudentRecord(stdRec2.id, stdRec2);

    const stdRec3: StudentRecord = {
      id: `std_rec_${student3.id}`,
      organizationId: schoolAId,
      studentId: student3.id,
      nationalId: '1076543210',
      dateOfBirth: '2010-11-03',
      gender: 'MALE',
      bloodType: 'B+',
      nationality: 'سعودي',
      admissionDate: '2024-09-01',
      status: 'ACTIVE',
      medicalConditions: 'ربو تحسسي خفيف عند ممارسة المجهود الشديد',
      allergies: 'غبار الطلع والأتربة',
      emergencyContactName: 'محمد المطيري (الأب)',
      emergencyContactPhone: '+966509988776',
      emergencyContactRelationship: 'FATHER',
      giftedProgram: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setStudentRecord(stdRec3.id, stdRec3);

    const stdRec4: StudentRecord = {
      id: `std_rec_${student4.id}`,
      organizationId: schoolAId,
      studentId: student4.id,
      nationalId: '1065432109',
      dateOfBirth: '2010-02-18',
      gender: 'FEMALE',
      bloodType: 'AB+',
      nationality: 'سعودية',
      admissionDate: '2024-09-01',
      status: 'ACTIVE',
      emergencyContactName: 'سلطان القحطاني (الأب)',
      emergencyContactPhone: '+966505544332',
      emergencyContactRelationship: 'FATHER',
      giftedProgram: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setStudentRecord(stdRec4.id, stdRec4);

    // School B Student Record (Elite)
    const stdRecB: StudentRecord = {
      id: `std_rec_${studentB.id}`,
      organizationId: schoolBId,
      studentId: studentB.id,
      nationalId: '2098765432',
      dateOfBirth: '2010-06-10',
      gender: 'MALE',
      bloodType: 'O+',
      nationality: 'سعودي',
      admissionDate: '2024-09-01',
      status: 'ACTIVE',
      emergencyContactName: 'James Hayes (Father)',
      emergencyContactPhone: '+966551122334',
      emergencyContactRelationship: 'FATHER',
      giftedProgram: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    target.setStudentRecord(stdRecB.id, stdRecB);

    // School A: Student Behavior & Merit Records
    const beh1: StudentBehaviorRecord = {
      id: 'beh_horizon_001',
      organizationId: schoolAId,
      studentId: student1.id,
      studentName: student1.fullName,
      type: 'MERIT',
      title: 'التفوق في أولمبياد الرياضيات المدرسي',
      description: 'حقق المركز الأول على مستوى المدرسة في مسابقة حل المسائل المتقدمة',
      points: 10,
      actionTaken: 'منح شهادة تفوق مع إشعار ولي الأمر',
      incidentDate: '2026-09-15',
      recordedBy: teacherMath.id,
      recordedByName: teacherMath.fullName,
      status: 'RESOLVED',
      createdAt: '2026-09-15T10:00:00Z',
    };
    target.setStudentBehaviorRecord(beh1.id, beh1);

    const beh2: StudentBehaviorRecord = {
      id: 'beh_horizon_002',
      organizationId: schoolAId,
      studentId: student2.id,
      studentName: student2.fullName,
      type: 'POSITIVE_PRAISE',
      title: 'مشاركة متميزة في الإذاعة المدرسية',
      description: 'إلقاء مميز وإعداد محتوى ثقافي هادف للإذاعة المدرسية الصباحية',
      points: 5,
      actionTaken: 'تسجيل بطاقة تميز سلوكي',
      incidentDate: '2026-09-20',
      recordedBy: teacherArabic.id,
      recordedByName: teacherArabic.fullName,
      status: 'RESOLVED',
      createdAt: '2026-09-20T08:30:00Z',
    };
    target.setStudentBehaviorRecord(beh2.id, beh2);

    const beh3: StudentBehaviorRecord = {
      id: 'beh_horizon_003',
      organizationId: schoolAId,
      studentId: student3.id,
      studentName: student3.fullName,
      type: 'MINOR_INFRACTION',
      title: 'تأخر متكرر عن الحصة الأولى',
      description: 'تأخر 3 مرات خلال الأسبوع دون إحضار عذر مسبق',
      points: -2,
      actionTaken: 'تنبيه شفهي والتواصل مع ولي الأمر',
      incidentDate: '2026-09-28',
      recordedBy: teacherMath.id,
      recordedByName: teacherMath.fullName,
      status: 'RESOLVED',
      createdAt: '2026-09-28T09:00:00Z',
    };
    target.setStudentBehaviorRecord(beh3.id, beh3);

    // School A: Student Lifecycle Events
    const lce1: StudentLifecycleEvent = {
      id: 'lce_horizon_001',
      organizationId: schoolAId,
      studentId: student1.id,
      studentName: student1.fullName,
      previousStatus: 'ACTIVE',
      newStatus: 'ACTIVE',
      reason: 'القبول والتسجيل الأكاديمي للعام الدراسي 2026-2027',
      actionBy: adminA.id,
      actionByName: adminA.fullName,
      effectiveDate: '2026-08-20',
      timestamp: '2026-08-20T08:00:00Z',
    };
    target.setStudentLifecycleEvent(lce1.id, lce1);

    // School A: Parent Student Links
    const psl1: ParentStudentLink = {
      id: 'psl_horizon_001',
      organizationId: schoolAId,
      parentId: parent1.id,
      parentName: parent1.fullName,
      studentId: student1.id,
      studentName: student1.fullName,
      relationship: 'FATHER',
      isEmergencyContact: true,
      createdAt: '2026-01-01T00:00:00Z',
    };
    target.setParentStudentLink(psl1.id, psl1);

    const psl2: ParentStudentLink = {
      id: 'psl_horizon_002',
      organizationId: schoolAId,
      parentId: parent1.id,
      parentName: parent1.fullName,
      studentId: student3.id,
      studentName: student3.fullName,
      relationship: 'FATHER',
      isEmergencyContact: true,
      createdAt: '2026-01-01T00:00:00Z',
    };
    target.setParentStudentLink(psl2.id, psl2);

    // School A: Attendance Sessions
    const sess1Id = 'att_sess_horizon_001';
    target.setAttendanceSession(sess1Id, {
      id: sess1Id,
      organizationId: schoolAId,
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات - الصف العاشر (شعبة أ)',
      date: today,
      periodNumber: 1,
      title: 'جلسة تحضير الحصة الأولى - الجبر الخطي',
      status: 'COMPLETED',
      openedBy: teacherMath.id,
      openedByName: teacherMath.fullName,
      presentCount: 2,
      absentCount: 0,
      lateCount: 1,
      excusedCount: 0,
      totalStudents: 3,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Update existing attendance records with sessionId
    updateLiveSessionRecord(target.getAttendanceRecord(`att_${courseMath10AId}_${student1.id}_${today}`), sess1Id, teacherMath.fullName);
    updateLiveSessionRecord(target.getAttendanceRecord(`att_${courseMath10AId}_${student2.id}_${today}`), sess1Id, teacherMath.fullName);
    updateLiveSessionRecord(target.getAttendanceRecord(`att_${courseMath10AId}_${student3.id}_${today}`), sess1Id, teacherMath.fullName);

    seedHistoricAttendance(target, courseMath10AId, student1, schoolAId, class10AId, teacherMath);

    // School A: Assessments (Course-based evaluations)
    const assMathMidterm: Assessment = {
      id: 'ass_math_midterm_10a',
      organizationId: schoolAId,
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات - الصف العاشر (شعبة أ)',
      subjectId: mathSubId,
      subjectName: 'الرياضيات العامة والتحليل',
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      termId: termAId,
      title: 'اختبار منتصف الفصل الأول في الرياضيات',
      description: 'يشمل وحدات الدوال والمصفوفات والمتجهات',
      category: 'MIDTERM',
      maxScore: 100,
      weightPercentage: 30,
      dueDate: '2026-10-15T12:00:00Z',
      assessmentDate: '2026-10-15',
      status: 'PUBLISHED',
      createdBy: teacherMath.id,
      createdByName: teacherMath.fullName,
      createdAt: '2026-09-01T08:00:00Z',
      updatedAt: '2026-09-01T08:00:00Z',
    };
    target.setAssessment(assMathMidterm.id, assMathMidterm);

    const assMathQuiz1: Assessment = {
      id: 'ass_math_quiz1_10a',
      organizationId: schoolAId,
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات - الصف العاشر (شعبة أ)',
      subjectId: mathSubId,
      subjectName: 'الرياضيات العامة والتحليل',
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      termId: termAId,
      title: 'اختبار قصير (1): الدوال واللوغاريتمات',
      description: 'تقييم سريع على فهم التحويل اللوغاريتمي',
      category: 'QUIZ',
      maxScore: 20,
      weightPercentage: 10,
      dueDate: '2026-09-25T10:00:00Z',
      assessmentDate: '2026-09-25',
      status: 'PUBLISHED',
      createdBy: teacherMath.id,
      createdByName: teacherMath.fullName,
      createdAt: '2026-09-05T08:00:00Z',
      updatedAt: '2026-09-05T08:00:00Z',
    };
    target.setAssessment(assMathQuiz1.id, assMathQuiz1);

    const assMathProject: Assessment = {
      id: 'ass_math_project_10a',
      organizationId: schoolAId,
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات - الصف العاشر (شعبة أ)',
      subjectId: mathSubId,
      subjectName: 'الرياضيات العامة والتحليل',
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      termId: termAId,
      title: 'مشروع الفصل: التطبيقات الواقعية للجبر',
      description: 'بحث جماعي عن استخدام الخوارزميات المصفوفية في الرسوم الحاسوبية',
      category: 'PROJECT',
      maxScore: 50,
      weightPercentage: 20,
      dueDate: '2026-11-10T23:59:00Z',
      assessmentDate: '2026-11-10',
      status: 'PUBLISHED',
      createdBy: teacherMath.id,
      createdByName: teacherMath.fullName,
      createdAt: '2026-09-10T08:00:00Z',
      updatedAt: '2026-09-10T08:00:00Z',
    };
    target.setAssessment(assMathProject.id, assMathProject);

    const assArabExam: Assessment = {
      id: 'ass_arab_exam_10a',
      organizationId: schoolAId,
      courseId: courseArabic10AId,
      courseTitle: 'اللغة العربية والبلاغة - الصف العاشر (شعبة أ)',
      subjectId: arabicSubId,
      subjectName: 'اللغة العربية والأدب',
      classroomId: class10AId,
      classroomName: 'شعبة 10-أ (علمي)',
      termId: termAId,
      title: 'اختبار النحو والبلاغة التحليلي',
      description: 'إعراب نصوص شعرية وتحليل الاستعارة والمجاز',
      category: 'EXAM',
      maxScore: 100,
      weightPercentage: 40,
      dueDate: '2026-10-20T11:00:00Z',
      assessmentDate: '2026-10-20',
      status: 'PUBLISHED',
      createdBy: teacherArabic.id,
      createdByName: teacherArabic.fullName,
      createdAt: '2026-09-02T08:00:00Z',
      updatedAt: '2026-09-02T08:00:00Z',
    };
    target.setAssessment(assArabExam.id, assArabExam);

    // School A: Assessment Grades
    // Student 1 (عمر خالد السعيد)
    const gr1_1: AssessmentGrade = {
      id: `grd_${assMathMidterm.id}_${student1.id}`,
      organizationId: schoolAId,
      assessmentId: assMathMidterm.id,
      assessmentTitle: assMathMidterm.title,
      assessmentCategory: assMathMidterm.category,
      maxScore: assMathMidterm.maxScore,
      studentId: student1.id,
      studentName: student1.fullName,
      studentIdNumber: student1.studentIdNumber,
      score: 96,
      percentage: 96,
      feedback: 'أداء ممتاز وتحليل رياضي دقيق جداً',
      gradedBy: teacherMath.id,
      gradedByName: teacherMath.fullName,
      gradedAt: '2026-10-16T10:00:00Z',
      updatedAt: '2026-10-16T10:00:00Z',
    };
    target.setAssessmentGrade(gr1_1.id, gr1_1);

    const gr1_2: AssessmentGrade = {
      id: `grd_${assMathQuiz1.id}_${student1.id}`,
      organizationId: schoolAId,
      assessmentId: assMathQuiz1.id,
      assessmentTitle: assMathQuiz1.title,
      assessmentCategory: assMathQuiz1.category,
      maxScore: assMathQuiz1.maxScore,
      studentId: student1.id,
      studentName: student1.fullName,
      studentIdNumber: student1.studentIdNumber,
      score: 19.5,
      percentage: 97.5,
      feedback: 'إجابة نموذجية وسريعة',
      gradedBy: teacherMath.id,
      gradedByName: teacherMath.fullName,
      gradedAt: '2026-09-26T11:00:00Z',
      updatedAt: '2026-09-26T11:00:00Z',
    };
    target.setAssessmentGrade(gr1_2.id, gr1_2);

    const gr1_3: AssessmentGrade = {
      id: `grd_${assArabExam.id}_${student1.id}`,
      organizationId: schoolAId,
      assessmentId: assArabExam.id,
      assessmentTitle: assArabExam.title,
      assessmentCategory: assArabExam.category,
      maxScore: assArabExam.maxScore,
      studentId: student1.id,
      studentName: student1.fullName,
      studentIdNumber: student1.studentIdNumber,
      score: 93,
      percentage: 93,
      feedback: 'أسلوب لغوي رصين وإعراب دقيق',
      gradedBy: teacherArabic.id,
      gradedByName: teacherArabic.fullName,
      gradedAt: '2026-10-21T09:00:00Z',
      updatedAt: '2026-10-21T09:00:00Z',
    };
    target.setAssessmentGrade(gr1_3.id, gr1_3);

    // Student 2 (نورة العتيبي)
    const gr2_1: AssessmentGrade = {
      id: `grd_${assMathMidterm.id}_${student2.id}`,
      organizationId: schoolAId,
      assessmentId: assMathMidterm.id,
      assessmentTitle: assMathMidterm.title,
      assessmentCategory: assMathMidterm.category,
      maxScore: assMathMidterm.maxScore,
      studentId: student2.id,
      studentName: student2.fullName,
      studentIdNumber: student2.studentIdNumber,
      score: 91,
      percentage: 91,
      feedback: 'مستوى رائع ومتقن',
      gradedBy: teacherMath.id,
      gradedByName: teacherMath.fullName,
      gradedAt: '2026-10-16T10:30:00Z',
      updatedAt: '2026-10-16T10:30:00Z',
    };
    target.setAssessmentGrade(gr2_1.id, gr2_1);

    const gr2_2: AssessmentGrade = {
      id: `grd_${assMathQuiz1.id}_${student2.id}`,
      organizationId: schoolAId,
      assessmentId: assMathQuiz1.id,
      assessmentTitle: assMathQuiz1.title,
      assessmentCategory: assMathQuiz1.category,
      maxScore: assMathQuiz1.maxScore,
      studentId: student2.id,
      studentName: student2.fullName,
      studentIdNumber: student2.studentIdNumber,
      score: 18,
      percentage: 90,
      feedback: 'أحسنتِ يا نورة',
      gradedBy: teacherMath.id,
      gradedByName: teacherMath.fullName,
      gradedAt: '2026-09-26T11:30:00Z',
      updatedAt: '2026-09-26T11:30:00Z',
    };
    target.setAssessmentGrade(gr2_2.id, gr2_2);

    // Student 3 (فيصل المطيري)
    const gr3_1: AssessmentGrade = {
      id: `grd_${assMathMidterm.id}_${student3.id}`,
      organizationId: schoolAId,
      assessmentId: assMathMidterm.id,
      assessmentTitle: assMathMidterm.title,
      assessmentCategory: assMathMidterm.category,
      maxScore: assMathMidterm.maxScore,
      studentId: student3.id,
      studentName: student3.fullName,
      studentIdNumber: student3.studentIdNumber,
      score: 82,
      percentage: 82,
      feedback: 'جهد طيب مع الحاجة لمزيد من التمرن على المصفوفات',
      gradedBy: teacherMath.id,
      gradedByName: teacherMath.fullName,
      gradedAt: '2026-10-16T11:00:00Z',
      updatedAt: '2026-10-16T11:00:00Z',
    };
    target.setAssessmentGrade(gr3_1.id, gr3_1);

    // School B: Assessments & Grades (Tenant Isolation Test Verification)
    const assPhysB: Assessment = {
      id: 'ass_elite_phys_midterm',
      organizationId: schoolBId,
      courseId: coursePhys10AId,
      courseTitle: 'Advanced Physics - Grade 10',
      subjectId: physSubId,
      subjectName: 'Advanced Physics',
      classroomId: classBId,
      classroomName: 'Section 10-Alpha',
      termId: termBId,
      title: 'Midterm Exam - Classical & Modern Physics',
      description: 'Kinematics, dynamics, and quantum fundamentals',
      category: 'MIDTERM',
      maxScore: 100,
      weightPercentage: 35,
      dueDate: '2026-10-25T14:00:00Z',
      assessmentDate: '2026-10-25',
      status: 'PUBLISHED',
      createdBy: teacherB.id,
      createdByName: teacherB.fullName,
      createdAt: '2026-09-05T08:00:00Z',
      updatedAt: '2026-09-05T08:00:00Z',
    };
    target.setAssessment(assPhysB.id, assPhysB);

    const grB_1: AssessmentGrade = {
      id: `grd_${assPhysB.id}_${studentB.id}`,
      organizationId: schoolBId,
      assessmentId: assPhysB.id,
      assessmentTitle: assPhysB.title,
      assessmentCategory: assPhysB.category,
      maxScore: assPhysB.maxScore,
      studentId: studentB.id,
      studentName: studentB.fullName,
      studentIdNumber: studentB.studentIdNumber,
      score: 95,
      percentage: 95,
      feedback: 'Outstanding analytical rigor',
      gradedBy: teacherB.id,
      gradedByName: teacherB.fullName,
      gradedAt: '2026-10-26T10:00:00Z',
      updatedAt: '2026-10-26T10:00:00Z',
    };
    target.setAssessmentGrade(grB_1.id, grB_1);

    const sessBId = 'att_sess_elite_001';
    target.setAttendanceSession(sessBId, {
      id: sessBId,
      organizationId: schoolBId,
      classroomId: classBId,
      classroomName: 'Section 10-Alpha',
      courseId: coursePhys10AId,
      courseTitle: 'Advanced Physics - Grade 10',
      date: today,
      periodNumber: 2,
      title: 'Morning Lab Session Roll Call',
      status: 'COMPLETED',
      openedBy: teacherB.id,
      openedByName: teacherB.fullName,
      presentCount: 1,
      absentCount: 0,
      lateCount: 0,
      excusedCount: 0,
      totalStudents: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const attRecB: AttendanceRecord = {
      id: `att_${coursePhys10AId}_${studentB.id}_${today}`,
      organizationId: schoolBId,
      sessionId: sessBId,
      courseId: coursePhys10AId,
      classroomId: classBId,
      classroomName: 'Section 10-Alpha',
      studentId: studentB.id,
      studentName: studentB.fullName,
      studentIdNumber: studentB.studentIdNumber,
      recordedBy: teacherB.id,
      recordedByName: teacherB.fullName,
      date: today,
      status: 'PRESENT',
      createdAt: new Date().toISOString(),
    };
    target.setAttendanceRecord(attRecB.id, attRecB);

    seedUsersMembershipsAndPasswords(target);

    // Seed realistic notifications
    target.createNotification({
      organizationId: schoolAId,
      recipientId: student1.id,
      recipientRole: 'STUDENT',
      type: 'ASSIGNMENT_CREATED',
      title: 'واجب جديد: الدوال الأسية واللوغاريتمات',
      body: 'قام أستاذ الرياضيات بإضافة واجب جديد في مقرر الرياضيات - شعبة 10-أ.',
      channels: ['IN_APP', 'EMAIL'],
      data: { courseId: courseMath10AId },
    });

    target.createNotification({
      organizationId: schoolAId,
      recipientId: parent1.id,
      recipientRole: 'PARENT',
      type: 'BEHAVIOR_LOGGED',
      title: 'إشادة تفوق وتميز أكاديمي',
      body: 'تم تسجيل بطاقة تفوق للطالب عمر خالد السعيد لحصوله على المركز الأول في أولمبياد الرياضيات.',
      channels: ['IN_APP', 'EMAIL', 'WHATSAPP'],
      data: { studentId: student1.id },
    });

    target.createNotification({
      organizationId: schoolAId,
      recipientId: teacherMath.id,
      recipientRole: 'TEACHER',
      type: 'ANNOUNCEMENT',
      title: 'تذكير: رصد درجات الاختبارات التكوينية',
      body: 'يرجى مراجعة سجلات الدرجات وإتمام اعتماد نتائج الاختبارات للفصل الدراسي الأول.',
      channels: ['IN_APP'],
    });

    target.createNotification({
      organizationId: schoolAId,
      recipientId: adminA.id,
      recipientRole: 'ORG_ADMIN',
      type: 'SYSTEM_ALERT',
      title: 'تقرير التحليلات الأكاديمية الأسبوعي جاهز',
      body: 'تم توليد تقرير مؤشرات الأداء والتدخل المبكر للمدرسة تلقائياً عبر الذكاء الاصطناعي.',
      channels: ['IN_APP'],
    });

    // School A: Curriculum Units (Structured Units)
    const unit1MathId = 'unit_horizon_math_01';
    target.setCurriculumUnit(unit1MathId, {
      id: unit1MathId,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات المتقدمة - الصف العاشر',
      title: 'الوحدة الأولى: الجبر والتحليل الرياضي المتقدم',
      description: 'الدوال الأسية واللوغاريتمية، حل المعادلات غير الخطية، وتطبيقات النمذجة الرياضية',
      orderIndex: 1,
      isPublished: true,
      createdAt: '2026-08-25T08:00:00Z',
      updatedAt: '2026-08-25T08:00:00Z',
    });

    const unit2MathId = 'unit_horizon_math_02';
    target.setCurriculumUnit(unit2MathId, {
      id: unit2MathId,
      organizationId: schoolAId,
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات المتقدمة - الصف العاشر',
      title: 'الوحدة الثانية: الجبر الخطي والمصفوفات والمحددات',
      description: 'العمليات على المصفوفات، إيجاد النظير الضربي، وتطبيقات حل أنظمة المعادلات الخطية',
      orderIndex: 2,
      isPublished: true,
      createdAt: '2026-08-25T08:00:00Z',
      updatedAt: '2026-08-25T08:00:00Z',
    });

    const unit1PhysId = 'unit_horizon_phys_01';
    target.setCurriculumUnit(unit1PhysId, {
      id: unit1PhysId,
      organizationId: schoolAId,
      courseId: coursePhys10AId,
      courseTitle: 'الفيزياء التجريبية والميكانيكا',
      title: 'الوحدة الأولى: علم الحركة والميكانيكا الكلاسيكية',
      description: 'قوانين نيوتن للحركة، كمية الحركة والاصطدامات، والطاقة والشغل الميكانيكي',
      orderIndex: 1,
      isPublished: true,
      createdAt: '2026-08-25T08:00:00Z',
      updatedAt: '2026-08-25T08:00:00Z',
    });

    updateLessonsWithUnits(target, lesson1Id, lesson2Id, unit1MathId, unit2MathId);

    // School A: Digital Learning Library Resources (Multi-Format, Rich Educational Assets)
    const res1Id = 'res_horizon_math_doc1';
    target.setLibraryResource(res1Id, {
      id: res1Id,
      organizationId: schoolAId,
      title: 'الدليل الشامل في حل المعادلات اللوغاريتمية والأسية',
      description: 'مذكرة تدريبية مكثفة تحوي 50 مسألة محلولة بالتفصيل مع خرائط مفاهيمية للتحويل اللوغاريتمي.',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      subjectId: mathSubId,
      subjectName: 'الرياضيات العامة والتحليل',
      gradeLevelId: grade10Id,
      gradeLevelName: 'الصف العاشر (الأول ثانوي)',
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات - الصف العاشر (شعبة أ)',
      unitId: unit1MathId,
      unitTitle: 'الوحدة الأولى: الجبر والتحليل الرياضي المتقدم',
      lessonId: lesson1Id,
      lessonTitle: 'مقدمة في الدوال الأسية واللوغاريتمات',
      externalUrl: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      fileSize: 2450000,
      fileType: 'application/pdf',
      tags: ['رياضيات', 'لوغاريتمات', 'دوال أسية', 'أول ثانوي', 'حلول نموذجية'],
      uploadedBy: teacherMath.id,
      authorName: teacherMath.fullName,
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      viewCount: 142,
      downloadCount: 88,
      completionCount: 65,
      aiSearchable: true,
      aiSummary: 'دليل تدريبي شامل يركز على قوانين اللوغاريتمات الطبيعية والمعتادة وخطوات تبسيط المعادلات الأسية.',
      createdAt: '2026-09-01T10:00:00Z',
      updatedAt: '2026-09-01T10:00:00Z',
    });

    const res2Id = 'res_horizon_math_video1';
    target.setLibraryResource(res2Id, {
      id: res2Id,
      organizationId: schoolAId,
      title: 'شرح مرئي: التطبيقات الحقيقية للمصفوفات في الذكاء الاصطناعي',
      description: 'فيديو تفاعلي عالي الدقة يشرح كيفية تحويل الصور إلى مصفوفات ثنائية وتطبيق فلاتر الالتفاف الجبري.',
      resourceType: 'VIDEO',
      format: 'youtube',
      subjectId: mathSubId,
      subjectName: 'الرياضيات العامة والتحليل',
      gradeLevelId: grade10Id,
      gradeLevelName: 'الصف العاشر (الأول ثانوي)',
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات - الصف العاشر (شعبة أ)',
      unitId: unit2MathId,
      unitTitle: 'الوحدة الثانية: الجبر الخطي والمصفوفات والمحددات',
      lessonId: lesson2Id,
      lessonTitle: 'المصفوفات والعمليات الجبرية الخطية',
      externalUrl: 'https://www.youtube.com/watch?v=fNk_zzaMoSs',
      fileSize: 0,
      fileType: 'video/youtube',
      tags: ['مصفوفات', 'ذكاء اصطناعي', 'شرح مرئي', 'جبر خطي'],
      uploadedBy: teacherMath.id,
      authorName: teacherMath.fullName,
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      viewCount: 290,
      downloadCount: 45,
      completionCount: 180,
      aiSearchable: true,
      aiSummary: 'فيديو تعليمي يوضح العلاقة بين العمليات المصفوفية وتدريب الشبكات العصبية ومعالجة الصور الرقمية.',
      createdAt: '2026-09-08T11:00:00Z',
      updatedAt: '2026-09-08T11:00:00Z',
    });

    const res3Id = 'res_horizon_phys_sim1';
    target.setLibraryResource(res3Id, {
      id: res3Id,
      organizationId: schoolAId,
      title: 'مختبر افتراضي تفاعلي: محاكاة قوانين الحركة وقوى الاحتكاك',
      description: 'تطبيق محاكاة فيزيائي تفاعلي يسمح للطالب بتغيير زاوية السطح المائل ومعامل الاحتكاك وملاحظة التسارع بيانياً.',
      resourceType: 'INTERACTIVE',
      format: 'web_link',
      subjectId: physicsSubId,
      subjectName: 'الفيزياء التجريبية والميكانيكا',
      gradeLevelId: grade10Id,
      gradeLevelName: 'الصف العاشر (الأول ثانوي)',
      courseId: coursePhys10AId,
      courseTitle: 'الفيزياء - الصف العاشر (شعبة أ)',
      unitId: unit1PhysId,
      unitTitle: 'الوحدة الأولى: علم الحركة والميكانيكا الكلاسيكية',
      externalUrl: 'https://phet.colorado.edu/sims/html/forces-and-motion-basics/latest/forces-and-motion-basics_all.html',
      fileSize: 0,
      fileType: 'text/html',
      tags: ['فيزياء', 'مختبر افتراضي', 'قوانين نيوتن', 'محاكاة', 'تجارب تفاعلية'],
      uploadedBy: teacherMath.id,
      authorName: teacherMath.fullName,
      visibility: 'COURSE_STUDENTS',
      status: 'PUBLISHED',
      viewCount: 185,
      downloadCount: 0,
      completionCount: 110,
      aiSearchable: true,
      aiSummary: 'محاكاة تفاعلية لفهم محصلة القوى، التسارع، والتأثير المباشر للكتلة وقوة الاحتكاك على الأجسام.',
      createdAt: '2026-09-12T09:00:00Z',
      updatedAt: '2026-09-12T09:00:00Z',
    });

    const res4Id = 'res_horizon_arab_pres1';
    target.setLibraryResource(res4Id, {
      id: res4Id,
      organizationId: schoolAId,
      title: 'عرض تقديمي: فنون البلاغة العربية وعلم البيان',
      description: 'شرائح عرض تفاعلية مع شواهد قرآنية وأبيات شعرية معربة توضح الفروق بين الاستعارة التصريحية والمكنية.',
      resourceType: 'PRESENTATION',
      format: 'pptx',
      subjectId: arabicSubId,
      subjectName: 'اللغة العربية والأدب',
      gradeLevelId: grade10Id,
      gradeLevelName: 'الصف العاشر (الأول ثانوي)',
      courseId: courseArabic10AId,
      courseTitle: 'اللغة العربية والبلاغة - الصف العاشر (شعبة أ)',
      externalUrl: 'https://view.officeapps.live.com/op/view.aspx',
      fileSize: 5200000,
      fileType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      tags: ['لغة عربية', 'بلاغة', 'عرض تقديمي', 'استعارة', 'بيان'],
      uploadedBy: teacherArabic.id,
      authorName: teacherArabic.fullName,
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      viewCount: 96,
      downloadCount: 42,
      completionCount: 50,
      aiSearchable: true,
      aiSummary: 'عرض تقديمي تعليمي شامل في علم البيان والبلاغة مع تمارين تطبيقية لتحليل الاستعارة والكناية.',
      createdAt: '2026-09-15T12:00:00Z',
      updatedAt: '2026-09-15T12:00:00Z',
    });

    const res5Id = 'res_horizon_math_sheet1';
    target.setLibraryResource(res5Id, {
      id: res5Id,
      organizationId: schoolAId,
      title: 'جدول حاسبي: حاسبة المصفوفات وحل المعادلات الآنية 3x3',
      description: 'جدول إكسيل احترافي مبرمج بالمعادلات الرياضية للتحقق الذاتي من حسابات محدد المصفوفة والمعكوس.',
      resourceType: 'SPREADSHEET',
      format: 'xlsx',
      subjectId: mathSubId,
      subjectName: 'الرياضيات العامة والتحليل',
      gradeLevelId: grade10Id,
      gradeLevelName: 'الصف العاشر (الأول ثانوي)',
      courseId: courseMath10AId,
      courseTitle: 'الرياضيات - الصف العاشر (شعبة أ)',
      unitId: unit2MathId,
      unitTitle: 'الوحدة الثانية: الجبر الخطي والمصفوفات والمحددات',
      externalUrl: 'https://view.officeapps.live.com/op/view.aspx',
      fileSize: 850000,
      fileType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      tags: ['جداول', 'إكسيل', 'حاسبة مصفوفات', 'تحقق ذاتي'],
      uploadedBy: teacherMath.id,
      authorName: teacherMath.fullName,
      visibility: 'TEACHERS_ONLY',
      status: 'PUBLISHED',
      viewCount: 38,
      downloadCount: 22,
      completionCount: 15,
      aiSearchable: true,
      aiSummary: 'نموذج جدول إلكتروني يساعد المعلمين على إعداد وتصحيح مسائل المصفوفات 3x3 بسرعة ودقة.',
      createdAt: '2026-09-18T14:00:00Z',
      updatedAt: '2026-09-18T14:00:00Z',
    });

    // Seed realistic learning activities
    target.setResourceActivity('act_seed_01', {
      id: 'act_seed_01',
      organizationId: schoolAId,
      resourceId: res1Id,
      userId: student1.id,
      userName: student1.fullName,
      userRole: 'STUDENT',
      action: 'VIEWED',
      courseId: courseMath10AId,
      lessonId: lesson1Id,
      timestamp: '2026-09-05T14:20:00Z',
    });

    target.setResourceActivity('act_seed_02', {
      id: 'act_seed_02',
      organizationId: schoolAId,
      resourceId: res1Id,
      userId: student1.id,
      userName: student1.fullName,
      userRole: 'STUDENT',
      action: 'DOWNLOADED',
      courseId: courseMath10AId,
      lessonId: lesson1Id,
      timestamp: '2026-09-05T14:25:00Z',
    });

    target.setResourceActivity('act_seed_03', {
      id: 'act_seed_03',
      organizationId: schoolAId,
      resourceId: res2Id,
      userId: student2.id,
      userName: student2.fullName,
      userRole: 'STUDENT',
      action: 'COMPLETED',
      courseId: courseMath10AId,
      lessonId: lesson2Id,
      timestamp: '2026-09-10T16:00:00Z',
    });

};
