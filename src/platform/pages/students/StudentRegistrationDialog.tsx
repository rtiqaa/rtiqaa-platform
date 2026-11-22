import { StudentRegistrationFields } from './StudentRegistrationFields';

import { Plus, X } from 'lucide-react';

import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentRegistration = (model: StudentsPageModel) => {
  const {
    classrooms,
    academicYears,
    isRegisterOpen,
    setIsRegisterOpen,
    registrationError,
    isRegistering,
    registerForm,
    setRegisterForm,
    handleRegisterStudent,
  } = model;

  const renderFooter = () => {
    const renderForm = () => (
      <form
        onSubmit={handleRegisterStudent}
        className="p-6 overflow-y-auto space-y-4 text-xs"
        aria-busy={isRegistering}
      >
        {registrationError && (
          <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
            {registrationError}
          </div>
        )}
        <fieldset disabled={isRegistering} className="space-y-4">
          <StudentRegistrationFields
            registerForm={registerForm}
            setRegisterForm={setRegisterForm}
            classrooms={classrooms}
            academicYears={academicYears}
          />

          <div className="pt-4 border-t border-slate-800 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setIsRegisterOpen(false)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isRegistering}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold disabled:opacity-50"
            >
              {isRegistering ? 'جارٍ تسجيل الطالب...' : 'حفظ وتسجيل الطالب'}
            </button>
          </div>
        </fieldset>
      </form>
    );

    const renderHeader = () => (
      <div className="p-5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
            <Plus className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-bold text-white">تسجيل وقبول طالب جديد (SIS Registration)</h2>
        </div>
        <button
          aria-label="إغلاق تسجيل الطالب"
          disabled={isRegistering}
          onClick={() => setIsRegisterOpen(false)}
          className="text-slate-400 hover:text-white disabled:opacity-50"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
    );

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {renderHeader()}

        {renderForm()}
      </div>
    );
  };

  return (
    isRegisterOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        {renderFooter()}
      </div>
    )
  );
};
