import { PARENT_RELATIONSHIP_LABELS } from './studentPresentation';
import { StudentAcademicRecord } from './StudentAcademicRecord';

import { UserCheck, Award, Shield, Clock, Layers, X, Users, ArrowLeftRight, Link2, Trash2 } from 'lucide-react';
import { Badge } from '../../components/Badge';

import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentDossier = (model: StudentsPageModel) => {
  const {
    isAdmin,
    classrooms,
    dossier,
    isDossierLoading,
    isDossierOpen,
    setIsDossierOpen,
    isParentLinkOpen,
    isParentSaving,
    parentLinkError,
    openTransferModal,
    openParentLinkModal,
    handleUnlinkParent,
    getStatusBadge,
    getEnrollmentStatusBadge,
  } = model;

  const renderDossierLayout = () => {
    const renderDossierContent = () => {
      const renderParentLinksSection = (dossier: NonNullable<StudentsPageModel['dossier']>) => {
        const renderParentLinkActions = (dossier: NonNullable<StudentsPageModel['dossier']>) => (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-800/60">
            <div>
              <span className="text-[10px] text-slate-500 block">اسم جهة الاتصال للطوارئ (SIS)</span>
              <p className="text-slate-200 font-bold mt-0.5">{dossier.record?.emergencyContactName || 'ولي الأمر'}</p>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">رقم الهاتف</span>
              <a
                href={`tel:${dossier.record?.emergencyContactPhone}`}
                className="text-emerald-400 font-mono mt-0.5 block hover:underline"
                dir="ltr"
              >
                {dossier.record?.emergencyContactPhone}
              </a>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">صلة القرابة</span>
              <p className="text-slate-300 mt-0.5">
                {PARENT_RELATIONSHIP_LABELS[dossier.record?.emergencyContactRelationship || ''] ||
                  dossier.record?.emergencyContactRelationship ||
                  'ولي الأمر'}
              </p>
            </div>
          </div>
        );

        const renderParentLinksHeading = (dossier: NonNullable<StudentsPageModel['dossier']>) => (
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <h3 className="text-xs font-bold text-slate-100 flex items-center gap-2">
              <Users className="w-4 h-4 text-cyan-400" />
              <span>أولياء الأمور المرتبطون بالطالب وجهات الطوارئ</span>
            </h3>
            {isAdmin && (
              <button
                type="button"
                onClick={() => openParentLinkModal({ ...dossier.student, parents: dossier.parents })}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 font-bold"
              >
                + ربط ولي أمر
              </button>
            )}
          </div>
        );

        return (
          <div className="bg-slate-950/40 p-4 rounded-xl border border-slate-800/80 space-y-3">
            {renderParentLinksHeading(dossier)}

            {!isParentLinkOpen && parentLinkError && (
              <div role="alert" className="mb-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
                {parentLinkError}
              </div>
            )}
            {dossier.parents && dossier.parents.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {dossier.parents.map((parent) => (
                  <div
                    key={parent.id}
                    className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-100">{parent.parentName || 'ولي أمر'}</span>
                        <Badge variant="blue">
                          {PARENT_RELATIONSHIP_LABELS[parent.relationship] || parent.relationship}
                        </Badge>
                        {parent.isEmergencyContact && <Badge variant="emerald">طوارئ</Badge>}
                      </div>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleUnlinkParent(parent.id)}
                        disabled={isParentSaving}
                        title="فك ارتباط ولي الأمر"
                        className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-500 text-[11px]">لا يوجد حساب ولي أمر مرتبط إلكترونياً بهذا الطالب بعد.</p>
            )}

            {renderParentLinkActions(dossier)}
          </div>
        );
      };

      const renderEnrollmentSection = (dossier: NonNullable<StudentsPageModel['dossier']>) => {
        const renderCurrentEnrollmentDetails = (dossier: NonNullable<StudentsPageModel['dossier']>) => (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-900/70 p-3 rounded-xl border border-slate-800">
            <div>
              <span className="text-[10px] text-slate-500 block">الصف الدراسي الحالي</span>
              <p className="font-bold text-slate-100 mt-0.5">
                {dossier.currentEnrollment?.gradeLevelName || 'غير مسكن حالياً'}
              </p>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">الشعبة المعتمدة</span>
              <p className="font-bold text-emerald-400 mt-0.5">
                {dossier.currentEnrollment?.classroomName || 'لا يوجد قيد نشط'}
              </p>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">السنة الدراسية</span>
              <p className="text-slate-200 mt-0.5">{dossier.currentEnrollment?.academicYearName || '—'}</p>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">رقم الكشف / حالة القيد</span>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="font-mono text-slate-200">{dossier.currentEnrollment?.rollNumber || '—'}</span>
                {getEnrollmentStatusBadge(dossier.currentEnrollment?.status)}
              </div>
            </div>
          </div>
        );

        return (
          <div className="bg-slate-950/40 p-4 rounded-xl border border-slate-800/80 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-xs font-bold text-slate-100 flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-400" />
                <span>القيد الأكاديمي وسجل التسجيل في الصفوف (student_enrollments)</span>
              </h3>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() =>
                    openTransferModal({
                      ...dossier.student,
                      currentEnrollment: dossier.currentEnrollment,
                      enrollments: dossier.enrollments,
                    })
                  }
                  className="text-[11px] text-teal-400 hover:text-teal-300 font-bold"
                >
                  + تسكين / نقل شعبة
                </button>
              )}
            </div>

            {renderCurrentEnrollmentDetails(dossier)}

            {dossier.enrollments.length > 0 && (
              <div className="space-y-2 pt-1">
                <span className="text-[10px] text-slate-400 font-semibold block">سجل القيود حسب السنوات الدراسية:</span>
                {dossier.enrollments.map((enr) => {
                  const renderEnrollmentActions = () => (
                    <div className="flex items-center gap-2 flex-wrap">
                      {getEnrollmentStatusBadge(enr.status)}
                      <span className="font-bold text-slate-200">{enr.classroomName || enr.classroomId}</span>
                      {enr.gradeLevelName && <span className="text-slate-400">({enr.gradeLevelName})</span>}
                      {enr.academicYearName && (
                        <span className="text-[11px] text-teal-400 font-medium">• {enr.academicYearName}</span>
                      )}
                      {enr.rollNumber && (
                        <span className="text-[10px] text-slate-400 font-mono">• رقم الكشف: {enr.rollNumber}</span>
                      )}
                    </div>
                  );

                  return (
                    <div
                      key={enr.id}
                      className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      {renderEnrollmentActions()}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() =>
                            openTransferModal(
                              {
                                ...dossier.student,
                                currentEnrollment: dossier.currentEnrollment,
                                enrollments: dossier.enrollments,
                              },
                              enr,
                            )
                          }
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[10px] self-start sm:self-auto"
                        >
                          تغيير حالة التسجيل
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      };

      const renderBehaviorSection = (dossier: NonNullable<StudentsPageModel['dossier']>) => (
        <div className="bg-slate-950/40 p-4 rounded-xl border border-slate-800/80 space-y-3">
          <h3 className="text-xs font-bold text-slate-100 flex items-center gap-2 border-b border-slate-800 pb-2">
            <Award className="w-4 h-4 text-purple-400" />
            <span>سجل السلوك والتميز والتعزيز الإيجابي</span>
          </h3>
          {dossier.behaviorRecords.length === 0 ? (
            <p className="text-slate-500 py-2">لا توجد ملاحظات سلوكية مسجلة حتى الآن</p>
          ) : (
            <div className="space-y-2">
              {dossier.behaviorRecords.map((beh) => (
                <div
                  key={beh.id}
                  className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge variant={beh.points >= 0 ? 'emerald' : 'rose'}>
                        {beh.points >= 0 ? `+${beh.points} تميز` : `${beh.points} مخالفة`}
                      </Badge>
                      <span className="font-bold text-slate-200">{beh.title}</span>
                      <span className="text-[10px] text-slate-500">({beh.incidentDate})</span>
                    </div>
                    <p className="text-slate-400 text-[11px]">{beh.description}</p>
                    {beh.actionTaken && (
                      <p className="text-slate-500 text-[10px]">
                        الإجراء المتخذ: <span className="text-slate-300">{beh.actionTaken}</span>
                      </p>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-500 shrink-0">بواسطة: {beh.recordedByName || 'المعلم'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      );

      const renderPersonalHealthSection = (dossier: NonNullable<StudentsPageModel['dossier']>) => {
        const renderPersonalDetails = (dossier: NonNullable<StudentsPageModel['dossier']>) => (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <span className="text-[10px] text-slate-500 block">رقم الهوية / الإقامة</span>
              <p className="font-mono text-slate-200 mt-0.5">{dossier.record?.nationalId || '—'}</p>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">تاريخ الميلاد</span>
              <p className="text-slate-200 mt-0.5">{dossier.record?.dateOfBirth || '—'}</p>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">فصيلة الدم</span>
              <p className="font-bold text-rose-400 mt-0.5">{dossier.record?.bloodType || 'غير محددة'}</p>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 block">الجنسية</span>
              <p className="text-slate-200 mt-0.5">{dossier.record?.nationality || 'غير محددة'}</p>
            </div>
          </div>
        );

        return (
          <div className="bg-slate-950/40 p-4 rounded-xl border border-slate-800/80 space-y-3">
            <h3 className="text-xs font-bold text-slate-100 flex items-center gap-2 border-b border-slate-800 pb-2">
              <Shield className="w-4 h-4 text-emerald-400" />
              <span>البيانات الشخصية والرعاية الصحية</span>
            </h3>
            {renderPersonalDetails(dossier)}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800/60">
              <div>
                <span className="text-[10px] text-slate-500 block">الحالات الصحية والمزمنة</span>
                <p className="text-slate-300 mt-0.5">{dossier.record?.medicalConditions || 'سليم ولله الحمد'}</p>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 block">الحساسية والمحاذير الغذائية</span>
                <p className="text-slate-300 mt-0.5">{dossier.record?.allergies || 'لا توجد حساسية مسجلة'}</p>
              </div>
            </div>
          </div>
        );
      };

      const renderAttendanceSummary = (dossier: NonNullable<StudentsPageModel['dossier']>) => (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-950/50 p-4 rounded-xl border border-slate-800/80">
          <div>
            <span className="text-[10px] text-slate-500 block">الحالة الأكاديمية</span>
            <div className="mt-1">{getStatusBadge(dossier.record?.status || 'ACTIVE')}</div>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 block">نسبة الحضور</span>
            <p className="text-base font-black text-emerald-400 mt-0.5">
              {dossier.attendanceStats?.attendanceRate ?? '—'}%
            </p>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 block">المعدل التراكمي للواجبات</span>
            <p className="text-base font-black text-blue-400 mt-0.5">{dossier.academicStats?.averageScore ?? '—'}%</p>
          </div>
          <div>
            <span className="text-[10px] text-slate-500 block">رصيد السلوك والتميز</span>
            <p className="text-base font-black text-purple-400 mt-0.5">+{dossier.behaviorPointsTotal} نقطة</p>
          </div>
        </div>
      );

      const renderLifecycleHistory = (dossier: NonNullable<StudentsPageModel['dossier']>) => (
        <div className="bg-slate-950/40 p-4 rounded-xl border border-slate-800/80 space-y-3">
          <h3 className="text-xs font-bold text-slate-100 flex items-center gap-2 border-b border-slate-800 pb-2">
            <Clock className="w-4 h-4 text-amber-400" />
            <span>سجل التدرج والقرارات الأكاديمية (Lifecycle Audit)</span>
          </h3>
          {dossier.lifecycleHistory.length === 0 ? (
            <p className="text-slate-500 py-2">لا توجد تغييرات سابقة في الحالة</p>
          ) : (
            <div className="space-y-2">
              {dossier.lifecycleHistory.map((ev) => (
                <div
                  key={ev.id}
                  className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between text-[11px]"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-emerald-400 font-bold">{ev.newStatus}</span>
                    <span className="text-slate-300">{ev.reason}</span>
                  </div>
                  <span className="text-slate-500 text-[10px]">{ev.effectiveDate}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      );

      return (
        <div className="p-4 sm:p-6 overflow-y-auto space-y-6 text-xs text-slate-300">
          {isDossierLoading ? (
            <div className="py-12 text-center text-slate-500">جاري تجميع السجل الشامل للطالب...</div>
          ) : !dossier ? (
            <div className="py-12 text-center text-rose-400">تعذر تحميل بيانات الطالب</div>
          ) : (
            <>
              {/* Top Stats Banner */}
              {renderAttendanceSummary(dossier)}

              {/* Section 1: Academic Enrollment & Classroom Placement (student_enrollments) */}
              {renderEnrollmentSection(dossier)}

              <StudentAcademicRecord dossier={dossier} />

              {/* Section 3: Demographics & Medical */}
              {renderPersonalHealthSection(dossier)}

              {/* Section 4: Linked Parents & Emergency Contacts */}
              {renderParentLinksSection(dossier)}

              {/* Section 5: Behavior & Merits Log */}
              {renderBehaviorSection(dossier)}

              {/* Section 6: Lifecycle History */}
              {renderLifecycleHistory(dossier)}
              {Boolean(dossier.placementHistory?.length) && (
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
                  <h3 className="text-sm font-bold text-slate-200 mb-3">تاريخ الالتحاق والشعب</h3>
                  <div className="space-y-2">
                    {dossier.placementHistory?.map((entry) => (
                      <div key={entry.id} className="rounded-lg border border-slate-800 p-3 text-xs">
                        <p className="text-slate-200">{entry.reason}</p>
                        <p className="text-slate-400 mt-1">
                          {entry.before.membership.classroomId
                            ? classrooms.find((classroom) => classroom.id === entry.before.membership.classroomId)
                                ?.name || 'شعبة سابقة'
                            : 'دون شعبة'}
                          {' ← '}
                          {entry.after.membership.classroomId
                            ? classrooms.find((classroom) => classroom.id === entry.after.membership.classroomId)
                                ?.name || 'شعبة محفوظة'
                            : 'دون شعبة'}
                        </p>
                        <p className="text-slate-500 mt-1">{entry.effectiveDate}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      );
    };

    const renderDossierHeader = () => {
      const renderDossierActions = () => (
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && dossier && (
            <>
              <button
                type="button"
                onClick={() =>
                  openTransferModal({
                    ...dossier.student,
                    currentEnrollment: dossier.currentEnrollment,
                    enrollments: dossier.enrollments,
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-300 border border-teal-500/30 text-xs font-bold flex items-center gap-1.5"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>نقل الشعبة / التسجيل</span>
              </button>
              <button
                type="button"
                onClick={() => openParentLinkModal({ ...dossier.student, parents: dossier.parents })}
                className="px-3 py-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-xs font-bold flex items-center gap-1.5"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>ربط ولي أمر</span>
              </button>
            </>
          )}
          <button
            onClick={() => setIsDossierOpen(false)}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      );

      return (
        <div className="p-4 sm:p-5 bg-slate-950 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-slate-950 font-black shrink-0">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">الملف الشامل للطالب (360° SIS Dossier)</h2>
              <p className="text-xs text-slate-400">
                {dossier?.student.fullName} ({dossier?.student.studentIdNumber || dossier?.student.email})
              </p>
            </div>
          </div>
          {renderDossierActions()}
        </div>
      );
    };

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Dossier Header */}
        {renderDossierHeader()}

        {/* Dossier Content */}
        {renderDossierContent()}
      </div>
    );
  };

  return (
    isDossierOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
        {renderDossierLayout()}
      </div>
    )
  );
};
