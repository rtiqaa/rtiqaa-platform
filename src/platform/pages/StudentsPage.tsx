import {
  renderStudentSuccess,
  renderStudentError,
  renderStudentsHeader,
  renderStudentsMetrics,
  renderStudentsFilters,
} from './students/StudentsOverview';
import { renderStudentsDirectory } from './students/StudentsDirectory';
import { renderStudentDossier } from './students/StudentDossierDialog';
import { renderStudentRegistration } from './students/StudentRegistrationDialog';
import { renderStudentBehavior } from './students/StudentBehaviorDialog';
import { renderStudentLifecycle } from './students/StudentLifecycleDialog';
import { renderStudentPromotion } from './students/StudentPromotionDialog';
import { renderStudentProfile } from './students/StudentProfileDialog';
import { renderStudentPlacement } from './students/StudentPlacementDialog';
import { renderStudentParentLinks } from './students/StudentParentLinksDialog';

import { type StudentRegistrationForm } from './students/StudentRegistrationFields';
import React, { useState, useEffect, useRef } from 'react';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { platformApi } from '../services/api';

import { Badge } from '../components/Badge';
import type {
  StudentDossier,
  StudentLifecycleStatus,
  StudentEnrollmentStatus,
  StudentEnrollment,
  ParentStudentLink,
  ParentRelationshipType,
  StudentBehaviorType,
  Classroom,
  GradeLevel,
  AcademicYear,
  User,
} from '../types';

const studentFormErrorMessage = (message?: string): string => {
  const messages: Record<string, string> = {
    EMAIL_EXISTS: 'هذا البريد الإلكتروني مستخدم بالفعل. تحقق من الحساب قبل إعادة المحاولة.',
    NATIONAL_ID_EXISTS: 'رقم الهوية مسجل بالفعل. تحقق من سجل الطالب أو صحح رقم الهوية.',
    STUDENT_RECORD_REQUIRED: 'أكمل رقم الهوية وتاريخ الميلاد والجنس واسم جهة الطوارئ وهاتفها لإنشاء سجل الطالب.',
    'يجب استكمال سجل SIS للطالب أولًا.':
      'أكمل رقم الهوية وتاريخ الميلاد والجنس واسم جهة الطوارئ وهاتفها لإنشاء سجل الطالب.',
    INVALID_NATIONAL_ID: 'أدخل رقم هوية صالحًا للطالب.',
    INVALID_DOB: 'أدخل تاريخ ميلاد الطالب الصحيح.',
    INVALID_DATE: 'تحقق من صحة تاريخ الميلاد المدخل.',
    INVALID_GENDER: 'اختر جنس الطالب.',
    INVALID_STUDENT_RECORD: 'تحقق من بيانات سجل الطالب المطلوبة ثم أعد المحاولة.',
    INVALID_CLASSROOM: 'تعذر اعتماد الشعبة. اختر شعبة صالحة أو اختر تسكين لاحقاً دون عام دراسي.',
    INVALID_ACADEMIC_YEAR: 'العام الدراسي غير صالح. اختر عاماً متاحاً أو العام الحالي الافتراضي.',
    'الشعبة غير صالحة في هذه المدرسة.': 'الشعبة غير صالحة في هذه المدرسة. اختر شعبة متاحة أو تسكين لاحقاً.',
    'العام الدراسي غير صالح في هذه المدرسة.':
      'العام الدراسي غير صالح في هذه المدرسة. اختر عاماً متاحاً أو العام الحالي الافتراضي.',
  };
  return (message && messages[message]) || 'تعذر حفظ بيانات الطالب. تحقق من البيانات والاتصال ثم أعد المحاولة.';
};

const useStudentsPageModel = () => {
  const { user } = usePlatformAuth();
  const isAdmin = ['ORG_ADMIN', 'SUPER_ADMIN'].includes(user?.role || '');

  // State
  const [students, setStudents] = useState<any[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [gradeLevels, setGradeLevels] = useState<GradeLevel[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedClassroomId, setSelectedClassroomId] = useState('');
  const [selectedGradeLevelId, setSelectedGradeLevelId] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<string>('');

  // Selected Student & Modals
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [dossier, setDossier] = useState<StudentDossier | null>(null);
  const [isDossierLoading, setIsDossierLoading] = useState(false);
  const [isDossierOpen, setIsDossierOpen] = useState(false);

  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [registrationError, setRegistrationError] = useState<string | null>(null);
  const [isRegistering, setIsRegistering] = useState(false);
  const registerInFlight = useRef(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isCompletingStudentRecord, setIsCompletingStudentRecord] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const profileInFlight = useRef(false);
  const [isBehaviorOpen, setIsBehaviorOpen] = useState(false);
  const [isBehaviorSaving, setIsBehaviorSaving] = useState(false);
  const [behaviorError, setBehaviorError] = useState<string | null>(null);
  const behaviorInFlight = useRef(false);
  const [isTransitionOpen, setIsTransitionOpen] = useState(false);
  const [isTransitionSaving, setIsTransitionSaving] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const transitionInFlight = useRef(false);
  const [isBatchPromoteOpen, setIsBatchPromoteOpen] = useState(false);

  // Enrollment / Classroom Transfer Modal State
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [isTransferSaving, setIsTransferSaving] = useState(false);
  const transferInFlight = useRef(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferForm, setTransferForm] = useState({
    mode: 'TRANSFER' as 'TRANSFER' | 'ENROLLMENT_STATUS',
    enrollmentId: '',
    classroomId: '',
    academicYearId: '',
    rollNumber: '',
    enrollmentStatus: 'ACTIVE' as StudentEnrollmentStatus,
    reason: '',
    effectiveDate: new Date().toISOString().split('T')[0],
  });

  // Parent-Student Link Modal State
  const [isParentLinkOpen, setIsParentLinkOpen] = useState(false);
  const [parentUsers, setParentUsers] = useState<User[]>([]);
  const [studentParentLinks, setStudentParentLinks] = useState<ParentStudentLink[]>([]);
  const [isParentLoading, setIsParentLoading] = useState(false);
  const [isParentSaving, setIsParentSaving] = useState(false);
  const parentLinkInFlight = useRef(false);
  const [parentLinkError, setParentLinkError] = useState<string | null>(null);
  const [parentLinkForm, setParentLinkForm] = useState({
    parentId: '',
    relationship: 'FATHER' as ParentRelationshipType,
    isEmergencyContact: true,
  });

  // Batch Selection
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);

  // Form states
  const [registerForm, setRegisterForm] = useState<StudentRegistrationForm>({
    fullName: '',
    email: '',
    nationalId: '',
    dateOfBirth: '2010-01-01',
    gender: 'MALE',
    bloodType: 'UNKNOWN',
    nationality: '',
    phone: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    emergencyContactRelationship: 'FATHER',
    medicalConditions: '',
    allergies: '',
    specialDietaryNeeds: '',
    previousSchool: '',
    giftedProgram: false,
    classroomId: '',
    academicYearId: '',
  });

  const [editForm, setEditForm] = useState<any>({});

  const [behaviorForm, setBehaviorForm] = useState({
    type: 'MERIT' as StudentBehaviorType,
    title: '',
    description: '',
    points: 5,
    actionTaken: '',
    incidentDate: new Date().toISOString().split('T')[0],
  });

  const [transitionForm, setTransitionForm] = useState({
    newStatus: 'ACTIVE' as StudentLifecycleStatus,
    reason: '',
    effectiveDate: new Date().toISOString().split('T')[0],
    classroomId: '',
    academicYearId: '',
  });

  const [batchForm, setBatchForm] = useState({
    targetClassroomId: '',
    targetAcademicYearId: '',
    reason: '',
  });

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const loadData = async () => {
    setIsLoading(true);
    try {
      // 1. Load Students with filters
      const query = new URLSearchParams();
      if (selectedClassroomId) query.set('classroomId', selectedClassroomId);
      if (selectedGradeLevelId) query.set('gradeLevelId', selectedGradeLevelId);
      if (selectedStatus) query.set('status', selectedStatus);
      if (searchTerm) query.set('search', searchTerm);

      const [resStudents, resClassrooms, resGradeLevels, resYears] = await Promise.all([
        platformApi.getStudents(query),
        platformApi.getClassrooms(),
        platformApi.getGradeLevels(),
        platformApi.getAcademicYears(),
      ]);

      if (resStudents?.success) {
        setStudents(resStudents.data || []);
      }
      setClassrooms(resClassrooms.data);
      setGradeLevels(resGradeLevels.data);
      setAcademicYears(resYears.data);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'تعذر تحميل بيانات الطلاب');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [selectedClassroomId, selectedGradeLevelId, selectedStatus]);

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const openDossier = async (studentId: string) => {
    setDossier(null);
    setSelectedStudentId(studentId);
    setIsDossierOpen(true);
    setIsDossierLoading(true);
    try {
      const res = await platformApi.getStudentDossier(studentId);
      if (res?.success) {
        setDossier(res.data);
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'تعذر تحميل ملف الطالب');
    } finally {
      setIsDossierLoading(false);
    }
  };

  const handleRegisterStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (registerInFlight.current) return;
    registerInFlight.current = true;
    setIsRegistering(true);
    setRegistrationError(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await platformApi.registerStudent({
        ...registerForm,
        academicYearId: registerForm.classroomId ? registerForm.academicYearId : '',
      });
      if (res?.success) {
        setActionSuccess(
          'status' in res.data && res.data.status === 'INVITED'
            ? 'أُنشئت دعوة للحساب الموجود للانضمام إلى المدرسة.'
            : res.setupDelivery === 'FAILED'
              ? 'تم تسجيل الطالب، لكن تعذر إرسال رابط إعداد الدخول. يمكنك إعادة إرساله من إدارة المستخدمين.'
              : 'تم تسجيل الطالب وإرسال رابط إعداد الدخول إلى بريده.',
        );
        setIsRegisterOpen(false);
        setRegisterForm({
          fullName: '',
          email: '',
          nationalId: '',
          dateOfBirth: '2010-01-01',
          gender: 'MALE',
          bloodType: 'UNKNOWN',
          nationality: '',
          phone: '',
          emergencyContactName: '',
          emergencyContactPhone: '',
          emergencyContactRelationship: 'FATHER',
          medicalConditions: '',
          allergies: '',
          specialDietaryNeeds: '',
          previousSchool: '',
          giftedProgram: false,
          classroomId: '',
          academicYearId: '',
        });
        loadData();
      } else {
        setRegistrationError(studentFormErrorMessage(res?.message));
      }
    } catch (error) {
      setRegistrationError(studentFormErrorMessage(error instanceof Error ? error.message : undefined));
    } finally {
      registerInFlight.current = false;
      setIsRegistering(false);
    }
  };

  const openEditModal = (student: any) => {
    setSelectedStudentId(student.id);
    setIsCompletingStudentRecord(!student.record);
    setProfileError(null);
    setActionError(null);
    setActionSuccess(null);
    setEditForm({
      fullName: student.fullName,
      phone: student.phone || '',
      studentIdNumber: student.studentIdNumber || '',
      nationalId: student.nationalId || student.record?.nationalId || '',
      dateOfBirth: student.dateOfBirth || student.record?.dateOfBirth || '',
      gender: student.gender || student.record?.gender || '',
      bloodType: student.bloodType || student.record?.bloodType || 'UNKNOWN',
      nationality: student.record?.nationality || '',
      emergencyContactName: student.emergencyContactName || student.record?.emergencyContactName || '',
      emergencyContactPhone: student.emergencyContactPhone || student.record?.emergencyContactPhone || '',
      emergencyContactRelationship: student.record?.emergencyContactRelationship || 'FATHER',
      medicalConditions: student.record?.medicalConditions || '',
      allergies: student.record?.allergies || '',
      specialDietaryNeeds: student.record?.specialDietaryNeeds || '',
      previousSchool: student.record?.previousSchool || '',
      specialNeedsNotes: student.record?.specialNeedsNotes || '',
      giftedProgram: student.giftedProgram || student.record?.giftedProgram || false,
      classroomId: student.classroomId || '',
      academicYearId: '',
    });
    setIsEditOpen(true);
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || profileInFlight.current) return;
    profileInFlight.current = true;
    setIsSavingProfile(true);
    setProfileError(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      const schoolProfile = { ...editForm };
      delete schoolProfile.fullName;
      delete schoolProfile.phone;
      const currentStudent = students.find((student) => student.id === selectedStudentId);
      if (
        !isCompletingStudentRecord &&
        schoolProfile.classroomId === (currentStudent?.classroomId || '') &&
        !schoolProfile.academicYearId
      )
        delete schoolProfile.classroomId;
      if (!schoolProfile.academicYearId) delete schoolProfile.academicYearId;
      if (!schoolProfile.classroomId) delete schoolProfile.academicYearId;
      const res = await platformApi.updateStudentProfile(selectedStudentId, schoolProfile);
      if (res?.success) {
        setActionSuccess('تم تحديث ملف الطالب بنجاح');
        setIsEditOpen(false);
        loadData();
        if (isDossierOpen) openDossier(selectedStudentId);
      } else {
        setProfileError(studentFormErrorMessage(res?.message));
      }
    } catch (error) {
      setProfileError(studentFormErrorMessage(error instanceof Error ? error.message : undefined));
    } finally {
      profileInFlight.current = false;
      setIsSavingProfile(false);
    }
  };

  const closeTransferModal = () => {
    if (!transferInFlight.current) setIsTransferOpen(false);
  };

  const openTransferModal = (student: any, targetEnrollment?: StudentEnrollment) => {
    if (transferInFlight.current) return;
    setSelectedStudentId(student.id);
    setTransferError(null);
    setActionError(null);
    const activeEnr: StudentEnrollment | undefined =
      targetEnrollment ||
      student.currentEnrollment ||
      (student.enrollments || []).find((e: StudentEnrollment) => e.status === 'ACTIVE') ||
      (student.enrollments || [])[0];
    const currentYear = academicYears.find((y) => y.isCurrent) || academicYears[0];
    setTransferForm({
      mode: targetEnrollment ? 'ENROLLMENT_STATUS' : 'TRANSFER',
      enrollmentId: activeEnr?.id || '',
      classroomId: activeEnr?.classroomId || student.classroomId || '',
      academicYearId: activeEnr?.academicYearId || student.academicYearId || currentYear?.id || '',
      rollNumber: activeEnr?.rollNumber || student.rollNumber || '',
      enrollmentStatus: activeEnr?.status || 'ACTIVE',
      reason: '',
      effectiveDate: new Date().toISOString().split('T')[0],
    });
    setIsTransferOpen(true);
  };

  const handleSaveTransferOrEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || transferInFlight.current) return;
    transferInFlight.current = true;
    setIsTransferSaving(true);
    setTransferError(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      if (transferForm.mode === 'ENROLLMENT_STATUS' && transferForm.enrollmentId) {
        const res = await platformApi.updateStudentEnrollment(transferForm.enrollmentId, {
          classroomId: transferForm.classroomId || undefined,
          rollNumber: transferForm.rollNumber,
          status: transferForm.enrollmentStatus,
        });
        if (res?.success) {
          setActionSuccess('تم تحديث حالة التسجيل الأكاديمي بنجاح');
          setIsTransferOpen(false);
          loadData();
          if (isDossierOpen) openDossier(selectedStudentId);
        } else {
          setTransferError('تعذر تحديث حالة التسجيل الأكاديمي.');
        }
      } else {
        if (!transferForm.classroomId) {
          setTransferError('اختر الشعبة الدراسية المستهدفة أولاً.');
          return;
        }
        const res = await platformApi.transferStudentClassroom(selectedStudentId, {
          classroomId: transferForm.classroomId,
          academicYearId: transferForm.academicYearId || undefined,
          rollNumber: transferForm.rollNumber || undefined,
          reason: transferForm.reason || 'تسكين / نقل الشعبة الدراسية للطالب',
          effectiveDate: transferForm.effectiveDate,
        });
        if (res?.success) {
          setActionSuccess('تم حفظ التسكين / نقل الشعبة الدراسية بنجاح');
          setIsTransferOpen(false);
          loadData();
          if (isDossierOpen) openDossier(selectedStudentId);
        } else {
          setTransferError(res?.message || 'تعذر حفظ نقل الشعبة الدراسية');
        }
      }
    } catch (error) {
      setTransferError(error instanceof Error ? error.message : 'تعذر تنفيذ عملية التسكين أو النقل');
    } finally {
      transferInFlight.current = false;
      setIsTransferSaving(false);
    }
  };

  const closeParentLinkModal = () => {
    if (!parentLinkInFlight.current) setIsParentLinkOpen(false);
  };

  const openParentLinkModal = async (student: any) => {
    if (parentLinkInFlight.current) return;
    setSelectedStudentId(student.id);
    setParentLinkError(null);
    setActionError(null);
    setStudentParentLinks(student.parents || dossier?.parents || []);
    setParentLinkForm({
      parentId: '',
      relationship: 'FATHER',
      isEmergencyContact: true,
    });
    setIsParentLinkOpen(true);
    setIsParentLoading(true);
    try {
      const [usersRes, linksRes] = await Promise.all([
        platformApi.getUsers
          ? platformApi.getUsers({ role: 'PARENT' })
          : Promise.resolve({ success: true, data: [] as User[] }),
        platformApi.getParentStudentLinks
          ? platformApi.getParentStudentLinks({ studentId: student.id })
          : Promise.resolve({ success: true, data: (student.parents || []) as ParentStudentLink[] }),
      ]);
      if (usersRes?.success) {
        setParentUsers(usersRes.data || []);
      }
      if (linksRes?.success) {
        setStudentParentLinks(linksRes.data || []);
      }
    } catch (error) {
      setParentLinkError(error instanceof Error ? error.message : 'تعذر تحميل قائمة أولياء الأمور');
    } finally {
      setIsParentLoading(false);
    }
  };

  const handleLinkParent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || !parentLinkForm.parentId || parentLinkInFlight.current) return;
    parentLinkInFlight.current = true;
    setIsParentSaving(true);
    setParentLinkError(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await platformApi.createParentStudentLink({
        studentId: selectedStudentId,
        parentId: parentLinkForm.parentId,
        relationship: parentLinkForm.relationship,
        isEmergencyContact: parentLinkForm.isEmergencyContact,
      });
      if (res?.success) {
        setActionSuccess('تم ربط ولي الأمر بالطالب بنجاح');
        setParentLinkForm({ parentId: '', relationship: 'FATHER', isEmergencyContact: true });
        const linksRes = await platformApi.getParentStudentLinks({ studentId: selectedStudentId });
        if (linksRes?.success) {
          setStudentParentLinks(linksRes.data || []);
        }
        loadData();
        if (isDossierOpen) openDossier(selectedStudentId);
      }
    } catch (error) {
      setParentLinkError(error instanceof Error ? error.message : 'تعذر ربط ولي الأمر بالطالب');
    } finally {
      parentLinkInFlight.current = false;
      setIsParentSaving(false);
    }
  };

  const handleUnlinkParent = async (linkId: string) => {
    if (!selectedStudentId || parentLinkInFlight.current) return;
    parentLinkInFlight.current = true;
    setIsParentSaving(true);
    setParentLinkError(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await platformApi.deleteParentStudentLink(linkId);
      if (res?.success) {
        setActionSuccess('تم فك ارتباط ولي الأمر بالطالب');
        setStudentParentLinks((prev) => prev.filter((item) => item.id !== linkId));
        loadData();
        if (isDossierOpen) openDossier(selectedStudentId);
      } else {
        setParentLinkError(res?.message || 'تعذر فك ارتباط ولي الأمر');
      }
    } catch (error) {
      setParentLinkError(error instanceof Error ? error.message : 'تعذر فك ارتباط ولي الأمر');
    } finally {
      parentLinkInFlight.current = false;
      setIsParentSaving(false);
    }
  };

  const closeBehaviorModal = () => {
    if (!behaviorInFlight.current) setIsBehaviorOpen(false);
  };

  const openBehaviorModal = (studentId: string) => {
    if (behaviorInFlight.current) return;
    setBehaviorError(null);
    setActionError(null);
    setActionSuccess(null);
    setSelectedStudentId(studentId);
    setBehaviorForm({
      type: 'MERIT',
      title: '',
      description: '',
      points: 5,
      actionTaken: '',
      incidentDate: new Date().toISOString().split('T')[0],
    });
    setIsBehaviorOpen(true);
  };

  const handleLogBehavior = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || behaviorInFlight.current) return;
    behaviorInFlight.current = true;
    setIsBehaviorSaving(true);
    setBehaviorError(null);
    setActionSuccess(null);
    setActionError(null);
    try {
      const res = await platformApi.logStudentBehavior(selectedStudentId, behaviorForm);
      if (res?.success) {
        setActionSuccess('تم تسجيل الملاحظة السلوكية بنجاح');
        setIsBehaviorOpen(false);
        loadData();
        if (isDossierOpen) openDossier(selectedStudentId);
      } else {
        setBehaviorError(res?.message || 'فشل تسجيل الملاحظة');
      }
    } catch (error) {
      setBehaviorError(error instanceof Error ? error.message : 'حدث خطأ أثناء التسجيل');
    } finally {
      behaviorInFlight.current = false;
      setIsBehaviorSaving(false);
    }
  };

  const closeTransitionModal = () => {
    if (!transitionInFlight.current) setIsTransitionOpen(false);
  };

  const openTransitionModal = (student: any) => {
    if (transitionInFlight.current) return;
    setTransitionError(null);
    setActionError(null);
    setActionSuccess(null);
    setSelectedStudentId(student.id);
    setTransitionForm({
      newStatus: student.status || 'ACTIVE',
      reason: '',
      effectiveDate: new Date().toISOString().split('T')[0],
      classroomId: '',
      academicYearId: '',
    });
    setIsTransitionOpen(true);
  };

  const handleStatusTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId || transitionInFlight.current) return;
    transitionInFlight.current = true;
    setIsTransitionSaving(true);
    setTransitionError(null);
    setActionSuccess(null);
    setActionError(null);
    try {
      const activation = transitionForm.newStatus === 'ACTIVE' || transitionForm.newStatus === 'PROBATION';
      const res = await platformApi.transitionStudentStatus(selectedStudentId, {
        newStatus: transitionForm.newStatus,
        reason: transitionForm.reason,
        effectiveDate: transitionForm.effectiveDate,
        ...(activation && transitionForm.classroomId
          ? {
              classroomId: transitionForm.classroomId === 'UNPLACED' ? null : transitionForm.classroomId,
              ...(transitionForm.classroomId !== 'UNPLACED' && transitionForm.academicYearId
                ? { academicYearId: transitionForm.academicYearId }
                : {}),
            }
          : {}),
      });
      if (res?.success) {
        setActionSuccess('تم تغيير الحالة الأكاديمية للطالب بنجاح');
        setIsTransitionOpen(false);
        loadData();
        if (isDossierOpen) openDossier(selectedStudentId);
      } else {
        setTransitionError(res?.message || 'فشل تغيير الحالة');
      }
    } catch (error) {
      setTransitionError(error instanceof Error ? error.message : 'حدث خطأ في تنفيذ الانتقال');
    } finally {
      transitionInFlight.current = false;
      setIsTransitionSaving(false);
    }
  };

  const handleBatchPromote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStudentIds.length === 0) return;
    setActionError(null);
    try {
      const res = await platformApi.promoteStudents({
        studentIds: selectedStudentIds,
        targetClassroomId: batchForm.targetClassroomId,
        targetAcademicYearId: batchForm.targetAcademicYearId,
        reason: batchForm.reason,
      });
      if (res?.success) {
        setActionSuccess(`تم ترقية ${res.data?.promotedCount || selectedStudentIds.length} طالب بنجاح`);
        setIsBatchPromoteOpen(false);
        setSelectedStudentIds([]);
        loadData();
      } else {
        setActionError(res?.message || 'فشل الترقية الجماعية');
      }
    } catch {
      setActionError('حدث خطأ أثناء الترقية الجماعية');
    }
  };

  const toggleSelectStudent = (id: string) => {
    if (selectedStudentIds.includes(id)) {
      setSelectedStudentIds(selectedStudentIds.filter((item) => item !== id));
    } else {
      setSelectedStudentIds([...selectedStudentIds, id]);
    }
  };

  const toggleSelectAll = () => {
    if (selectedStudentIds.length === students.length) {
      setSelectedStudentIds([]);
    } else {
      setSelectedStudentIds(students.map((s) => s.id));
    }
  };

  // Status Badge Helper
  const getStatusBadge = (status: StudentLifecycleStatus) => {
    switch (status) {
      case 'ACTIVE':
        return <Badge variant="emerald">نشط ومنتظم</Badge>;
      case 'PROBATION':
        return <Badge variant="amber">تحت الملاحظة</Badge>;
      case 'SUSPENDED':
        return <Badge variant="rose">موقوف مؤقتاً</Badge>;
      case 'WITHDRAWN':
        return <Badge variant="slate">منسحب</Badge>;
      case 'TRANSFERRED':
        return <Badge variant="blue">منقول لمدرسة أخرى</Badge>;
      case 'GRADUATED':
        return <Badge variant="purple">متخرج</Badge>;
      default:
        return <Badge variant="slate">{status}</Badge>;
    }
  };

  const getEnrollmentStatusBadge = (status?: StudentEnrollmentStatus) => {
    switch (status) {
      case 'ACTIVE':
        return <Badge variant="emerald">قيد نشط</Badge>;
      case 'TRANSFERRED':
        return <Badge variant="blue">منقول</Badge>;
      case 'GRADUATED':
        return <Badge variant="purple">متخرج</Badge>;
      case 'SUSPENDED':
        return <Badge variant="rose">موقوف</Badge>;
      default:
        return <Badge variant="slate">غير مسجل</Badge>;
    }
  };

  const totalActive = students.filter((s) => s.status === 'ACTIVE').length;
  const totalGifted = students.filter((s) => s.giftedProgram).length;
  const totalBehaviorBalance = students.reduce((acc, s) => acc + (s.behaviorPoints || 0), 0);
  const selectedStudentObj = students.find((s) => s.id === selectedStudentId) || dossier?.student;

  return {
    isAdmin,
    students,
    classrooms,
    gradeLevels,
    academicYears,
    isLoading,
    searchTerm,
    setSearchTerm,
    selectedClassroomId,
    setSelectedClassroomId,
    selectedGradeLevelId,
    setSelectedGradeLevelId,
    selectedStatus,
    setSelectedStatus,
    dossier,
    isDossierLoading,
    isDossierOpen,
    setIsDossierOpen,
    isRegisterOpen,
    setIsRegisterOpen,
    registrationError,
    setRegistrationError,
    isRegistering,
    isEditOpen,
    setIsEditOpen,
    isCompletingStudentRecord,
    profileError,
    isSavingProfile,
    isBehaviorOpen,
    isBehaviorSaving,
    behaviorError,
    isTransitionOpen,
    isTransitionSaving,
    transitionError,
    isBatchPromoteOpen,
    setIsBatchPromoteOpen,
    isTransferOpen,
    isTransferSaving,
    transferError,
    transferForm,
    setTransferForm,
    isParentLinkOpen,
    parentUsers,
    studentParentLinks,
    isParentLoading,
    isParentSaving,
    parentLinkError,
    parentLinkForm,
    setParentLinkForm,
    selectedStudentIds,
    registerForm,
    setRegisterForm,
    editForm,
    setEditForm,
    behaviorForm,
    setBehaviorForm,
    transitionForm,
    setTransitionForm,
    batchForm,
    setBatchForm,
    actionError,
    setActionError,
    actionSuccess,
    setActionSuccess,
    openDossier,
    handleRegisterStudent,
    openEditModal,
    handleUpdateProfile,
    closeTransferModal,
    openTransferModal,
    handleSaveTransferOrEnrollment,
    closeParentLinkModal,
    openParentLinkModal,
    handleLinkParent,
    handleUnlinkParent,
    closeBehaviorModal,
    openBehaviorModal,
    handleLogBehavior,
    closeTransitionModal,
    openTransitionModal,
    handleStatusTransition,
    handleBatchPromote,
    toggleSelectStudent,
    toggleSelectAll,
    getStatusBadge,
    getEnrollmentStatusBadge,
    totalActive,
    totalGifted,
    totalBehaviorBalance,
    selectedStudentObj,
  };
};

export type StudentsPageModel = ReturnType<typeof useStudentsPageModel>;

export const StudentsPage: React.FC = () => {
  const model = useStudentsPageModel();
  return (
    <div className="space-y-6 pb-12 font-sans" dir="rtl">
      {renderStudentSuccess(model)}
      {renderStudentError(model)}
      {renderStudentsHeader(model)}
      {renderStudentsMetrics(model)}
      {renderStudentsFilters(model)}
      {renderStudentsDirectory(model)}
      {renderStudentDossier(model)}
      {renderStudentRegistration(model)}
      {renderStudentBehavior(model)}
      {renderStudentLifecycle(model)}
      {renderStudentPromotion(model)}
      {renderStudentProfile(model)}
      {renderStudentPlacement(model)}
      {renderStudentParentLinks(model)}
    </div>
  );
};
