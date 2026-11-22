import { Edit, X } from 'lucide-react';

import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentProfile = (model: StudentsPageModel) => {
  const {
    classrooms,
    academicYears,
    isEditOpen,
    setIsEditOpen,
    isCompletingStudentRecord,
    profileError,
    isSavingProfile,
    editForm,
    setEditForm,
    handleUpdateProfile,
  } = model;

  const renderFooter = () => {
    const renderForm = () => {
      const renderFields = () => {
        const renderGrid = () => {
          const renderPanel = () => (
            <div>
              <label className="block text-slate-400 mb-1 font-medium">فصيلة الدم</label>
              <select
                value={editForm.bloodType || 'UNKNOWN'}
                onChange={(e) => setEditForm({ ...editForm, bloodType: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="UNKNOWN">غير محددة</option>
                <option value="A+">A+</option>
                <option value="A-">A-</option>
                <option value="B+">B+</option>
                <option value="B-">B-</option>
                <option value="AB+">AB+</option>
                <option value="AB-">AB-</option>
                <option value="O+">O+</option>
                <option value="O-">O-</option>
              </select>
            </div>
          );

          return (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-slate-400 mb-1 font-medium">تاريخ الميلاد</label>
                <input
                  type="date"
                  required={isCompletingStudentRecord}
                  value={editForm.dateOfBirth || ''}
                  onChange={(e) => setEditForm({ ...editForm, dateOfBirth: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-medium">الجنس</label>
                <select
                  required={isCompletingStudentRecord}
                  value={editForm.gender || ''}
                  onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="">اختر الجنس</option>
                  <option value="MALE">ذكر</option>
                  <option value="FEMALE">أنثى</option>
                </select>
              </div>
              {renderPanel()}
              <div>
                <label className="block text-slate-400 mb-1 font-medium">الشعبة الدراسية</label>
                <select
                  value={editForm.classroomId || ''}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      classroomId: e.target.value,
                      academicYearId: e.target.value ? editForm.academicYearId : '',
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="">لا توجد شعبة</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-medium">عام الشعبة المحددة</label>
                <select
                  disabled={!editForm.classroomId}
                  value={editForm.academicYearId || ''}
                  onChange={(e) => setEditForm({ ...editForm, academicYearId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="">العام الحالي</option>
                  {academicYears.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          );
        };

        const renderFooter2 = () => (
          <div className="pt-2 border-t border-slate-800">
            <h4 className="font-bold text-slate-200 mb-2">الملاحظات الصحية والموهبة</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-slate-400 mb-1">الحالات الصحية أو المزمنة</label>
                <input
                  type="text"
                  value={editForm.medicalConditions || ''}
                  onChange={(e) => setEditForm({ ...editForm, medicalConditions: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">الحساسية والمحاذير الغذائية</label>
                <input
                  type="text"
                  value={editForm.allergies || ''}
                  onChange={(e) => setEditForm({ ...editForm, allergies: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="mt-3 flex items-center gap-2">
              <input
                type="checkbox"
                id="editGiftedCheck"
                checked={editForm.giftedProgram || false}
                onChange={(e) => setEditForm({ ...editForm, giftedProgram: e.target.checked })}
                className="rounded border-slate-700 bg-slate-900 text-blue-500 focus:ring-blue-500/30"
              />
              <label htmlFor="editGiftedCheck" className="text-slate-300 font-medium cursor-pointer">
                برامج الموهوبين والتفوق
              </label>
            </div>
          </div>
        );

        const renderFooter3 = () => (
          <div className="pt-2 border-t border-slate-800">
            <h4 className="font-bold text-slate-200 mb-2">جهة الاتصال للطوارئ</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-slate-400 mb-1">اسم جهة الطوارئ</label>
                <input
                  type="text"
                  required={isCompletingStudentRecord}
                  value={editForm.emergencyContactName || ''}
                  onChange={(e) => setEditForm({ ...editForm, emergencyContactName: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">رقم الهاتف للطوارئ</label>
                <input
                  type="text"
                  required={isCompletingStudentRecord}
                  value={editForm.emergencyContactPhone || ''}
                  onChange={(e) => setEditForm({ ...editForm, emergencyContactPhone: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>
        );

        return (
          <fieldset disabled={isSavingProfile} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-slate-400 mb-1 font-medium">الاسم الكامل</label>
                <input
                  type="text"
                  required
                  value={editForm.fullName || ''}
                  readOnly
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
                />
                <p className="mt-1 text-slate-500">بيانات الهوية يحدّثها صاحب الحساب.</p>
              </div>
              <div>
                <label className="block text-slate-400 mb-1 font-medium">رقم الهوية الوطنية / الإقامة</label>
                <input
                  type="text"
                  required={isCompletingStudentRecord}
                  value={editForm.nationalId || ''}
                  onChange={(e) => setEditForm({ ...editForm, nationalId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {renderGrid()}

            {/* Emergency Contacts */}
            {renderFooter3()}

            {/* Health Notes */}
            {renderFooter2()}

            <div className="pt-4 border-t border-slate-800 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsEditOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isSavingProfile}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold disabled:opacity-50"
              >
                {isSavingProfile ? 'جارٍ حفظ ملف الطالب...' : 'حفظ التعديلات'}
              </button>
            </div>
          </fieldset>
        );
      };

      return (
        <form
          onSubmit={handleUpdateProfile}
          className="p-6 overflow-y-auto space-y-4 text-xs"
          aria-busy={isSavingProfile}
        >
          {isCompletingStudentRecord && (
            <p className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3 text-blue-200">
              استكمال السجل: هذا الحساب منضم إلى المدرسة. أكمل رقم الهوية وتاريخ الميلاد والجنس وبيانات جهة الطوارئ لحفظ
              سجله الدراسي.
            </p>
          )}
          {profileError && (
            <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
              {profileError}
            </div>
          )}
          {renderFields()}
        </form>
      );
    };

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Edit className="w-4 h-4 text-blue-400" />
            <span>تعديل السجل وملف الطالب</span>
          </h2>
          <button
            aria-label="إغلاق ملف الطالب"
            disabled={isSavingProfile}
            onClick={() => setIsEditOpen(false)}
            className="text-slate-400 hover:text-white disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {renderForm()}
      </div>
    );
  };

  return (
    isEditOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        {renderFooter()}
      </div>
    )
  );
};
