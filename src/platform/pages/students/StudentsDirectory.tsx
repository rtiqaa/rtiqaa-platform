import { PARENT_RELATIONSHIP_LABELS } from './studentPresentation';

import { Eye, Edit, Award, Heart, Phone, Sparkles, Activity, ArrowLeftRight, Link2 } from 'lucide-react';

import type { ParentStudentLink } from '../../types';
import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentsDirectory = (model: StudentsPageModel) => {
  const {
    isAdmin,
    students,
    isLoading,
    selectedStudentIds,
    openDossier,
    openEditModal,
    openTransferModal,
    openParentLinkModal,
    openBehaviorModal,
    openTransitionModal,
    toggleSelectStudent,
    toggleSelectAll,
    getStatusBadge,
  } = model;

  const renderDirectoryViewport = () => {
    const renderDirectoryTable = () => {
      const renderTableHeader = () => (
        <thead className="bg-slate-950/80 text-slate-400 border-b border-slate-800">
          <tr>
            {isAdmin && (
              <th className="p-4 w-10 text-center">
                <input
                  type="checkbox"
                  checked={students.length > 0 && selectedStudentIds.length === students.length}
                  onChange={toggleSelectAll}
                  className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500/30"
                />
              </th>
            )}
            <th className="p-4 font-bold">الطالب</th>
            <th className="p-4 font-bold">الهوية الوطنية / الإقامة</th>
            <th className="p-4 font-bold">الصف والشعبة (التسجيل الأكاديمي)</th>
            <th className="p-4 font-bold">الحالة الأكاديمية</th>
            <th className="p-4 font-bold">ولي الأمر / جهة الطوارئ</th>
            <th className="p-4 font-bold text-center">نقاط السلوك</th>
            <th className="p-4 font-bold text-center">الرعاية</th>
            <th className="p-4 font-bold text-center">الإجراءات</th>
          </tr>
        </thead>
      );

      return (
        <table className="w-full min-w-[780px] text-right text-xs">
          {renderTableHeader()}
          <tbody className="divide-y divide-slate-800/60 text-slate-300">
            {isLoading ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-slate-500">
                  جاري تحميل سجلات الطلاب...
                </td>
              </tr>
            ) : students.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-slate-500">
                  لا يوجد طلاب مطابقين لمعايير البحث الحالية
                </td>
              </tr>
            ) : (
              students.map((student) => {
                const isSelected = selectedStudentIds.includes(student.id);
                const linkedParents: ParentStudentLink[] = student.parents || [];

                const renderActionsCell = () => {
                  const renderRowActions = () => (
                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                      <button
                        onClick={() => openDossier(student.id)}
                        title="الملف الشامل للطالب (Dossier)"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-slate-700 transition-colors"
                      >
                        <Eye className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => openBehaviorModal(student.id)}
                        title="تسجيل سلوك / تميز"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-purple-400 border border-slate-700 transition-colors"
                      >
                        <Award className="w-4 h-4" />
                      </button>

                      {isAdmin && (
                        <>
                          <button
                            onClick={() => openEditModal(student)}
                            title={student.record ? 'تعديل بيانات الطالب' : 'استكمال سجل الطالب'}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-400 border border-slate-700 transition-colors flex items-center"
                          >
                            <Edit className="w-4 h-4" />
                            {!student.record && <span className="mr-1 text-[10px]">استكمال السجل</span>}
                          </button>

                          <button
                            onClick={() => openTransferModal(student)}
                            title="تسكين أو نقل الشعبة الدراسية"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-400 border border-slate-700 transition-colors"
                          >
                            <ArrowLeftRight className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => openParentLinkModal(student)}
                            title="ربط ولي أمر بالطالب"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-400 border border-slate-700 transition-colors"
                          >
                            <Link2 className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => openTransitionModal(student)}
                            title="تغيير الحالة الأكاديمية"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 border border-slate-700 transition-colors"
                          >
                            <Activity className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  );

                  return <td className="p-4 text-center">{renderRowActions()}</td>;
                };

                const renderGuardianContactCell = () => {
                  const renderEmergencyPhone = () => (
                    <a
                      href={`tel:${student.emergencyContactPhone || student.record?.emergencyContactPhone}`}
                      className="text-[11px] text-emerald-400 hover:underline flex items-center gap-1 mt-0.5"
                    >
                      <Phone className="w-3 h-3" />
                      <span dir="ltr">{student.emergencyContactPhone || student.record?.emergencyContactPhone}</span>
                    </a>
                  );

                  const renderEmergencyContactName = () => (
                    <p className="font-medium text-slate-200">
                      {student.emergencyContactName || student.record?.emergencyContactName || '—'}
                    </p>
                  );

                  return (
                    <td className="p-4">
                      {linkedParents.length > 0 ? (
                        <div className="space-y-1">
                          {linkedParents.map((p) => (
                            <div key={p.id} className="text-[11px]">
                              <span className="font-bold text-slate-100">{p.parentName || 'ولي أمر'}</span>
                              <span className="mr-1 px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-300 text-[10px]">
                                {PARENT_RELATIONSHIP_LABELS[p.relationship] || p.relationship}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <>
                          {renderEmergencyContactName()}
                          {(student.emergencyContactPhone || student.record?.emergencyContactPhone) && renderEmergencyPhone()}
                        </>
                      )}
                    </td>
                  );
                };

                const renderCareCell = () => {
                  const renderCareIndicators = () => {
                    const renderEmptyCareIndicator = () =>
                      !student.giftedProgram &&
                      !student.record?.allergies &&
                      !student.record?.medicalConditions && <span className="text-slate-600 text-xs">—</span>;

                    return (
                      <div className="flex items-center justify-center gap-1.5">
                        {student.giftedProgram && (
                          <span
                            title="طالب موهوب"
                            className="p-1 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                          </span>
                        )}
                        {(student.record?.allergies || student.record?.medicalConditions) && (
                          <span
                            title="تنبيه صحي / حساسية"
                            className="p-1 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20"
                          >
                            <Heart className="w-3.5 h-3.5" />
                          </span>
                        )}
                        {renderEmptyCareIndicator()}
                      </div>
                    );
                  };

                  return <td className="p-4 text-center">{renderCareIndicators()}</td>;
                };

                const renderStudentIdentityCell = () => (
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-emerald-400 shrink-0">
                        {student.fullName.charAt(0)}
                      </div>
                      <div>
                        <p className="font-bold text-slate-100">{student.fullName}</p>
                        <p className="text-[11px] text-slate-400">{student.email}</p>
                        <span className="text-[10px] text-slate-500 block">
                          رقم القيد: {student.studentIdNumber || '—'}
                          {student.rollNumber ? ` • كشف: ${student.rollNumber}` : ''}
                        </span>
                      </div>
                    </div>
                  </td>
                );

                const renderAcademicPlacementCell = () => (
                  <td className="p-4">
                    <p className="font-medium text-slate-200">{student.gradeLevelName || 'غير مسكن'}</p>
                    <p className="text-[11px] text-emerald-400 font-medium">
                      {student.classroomName || 'لا توجد شعبة'}
                    </p>
                    {student.academicYearName && (
                      <span className="text-[10px] text-slate-500 block mt-0.5">العام: {student.academicYearName}</span>
                    )}
                  </td>
                );

                const renderBehaviorBalanceCell = () => (
                  <td className="p-4 text-center">
                    <span
                      className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold ${
                        student.behaviorPoints >= 0
                          ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                          : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                      }`}
                    >
                      {student.behaviorPoints >= 0 ? `+${student.behaviorPoints}` : student.behaviorPoints}
                    </span>
                  </td>
                );

                const renderNationalIdCell = () => (
                  <td className="p-4 font-mono text-slate-300 text-xs">
                    {student.nationalId || student.record?.nationalId || '—'}
                  </td>
                );

                return (
                  <tr
                    key={student.id}
                    className={`hover:bg-slate-800/40 transition-colors ${isSelected ? 'bg-emerald-500/5' : ''}`}
                  >
                    {isAdmin && (
                      <td className="p-4 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectStudent(student.id)}
                          className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500/30"
                        />
                      </td>
                    )}
                    {renderStudentIdentityCell()}
                    {renderNationalIdCell()}
                    {renderAcademicPlacementCell()}
                    <td className="p-4">{getStatusBadge(student.status)}</td>
                    {renderGuardianContactCell()}
                    {renderBehaviorBalanceCell()}
                    {renderCareCell()}
                    {renderActionsCell()}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      );
    };

    return <div className="overflow-x-auto">{renderDirectoryTable()}</div>;
  };

  return (
    <div className="bg-slate-900/60 rounded-2xl border border-slate-800/80 backdrop-blur-xl overflow-hidden shadow-xl">
      {renderDirectoryViewport()}
    </div>
  );
};
