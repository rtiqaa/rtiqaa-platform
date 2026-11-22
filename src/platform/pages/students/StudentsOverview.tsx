import { UserCheck, Search, Plus, Award, Sparkles, TrendingUp, CheckCircle2, X, AlertCircle } from 'lucide-react';

import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentSuccess = (model: StudentsPageModel) => {
  const { actionSuccess, setActionSuccess } = model;
  return (
    actionSuccess && (
      <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-emerald-300">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span className="text-sm font-medium">{actionSuccess}</span>
        </div>
        <button onClick={() => setActionSuccess(null)} className="text-emerald-400 hover:text-emerald-200">
          <X className="w-4 h-4" />
        </button>
      </div>
    )
  );
};

export const renderStudentError = (model: StudentsPageModel) => {
  const { actionError, setActionError } = model;
  return (
    actionError && (
      <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between text-rose-300">
        <div className="flex items-center gap-3">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span className="text-sm font-medium">{actionError}</span>
        </div>
        <button onClick={() => setActionError(null)} className="text-rose-400 hover:text-rose-200">
          <X className="w-4 h-4" />
        </button>
      </div>
    )
  );
};

export const renderStudentsHeader = (model: StudentsPageModel) => {
  const {
    isAdmin,
    setIsRegisterOpen,
    setRegistrationError,
    setIsBatchPromoteOpen,
    selectedStudentIds,
    setActionError,
    setActionSuccess,
  } = model;
  return (
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-4 sm:p-6 rounded-2xl border border-slate-800/80 backdrop-blur-xl">
      <div className="flex items-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/20 text-slate-950 font-black shrink-0">
          <UserCheck className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">شؤون الطلاب وسجل المعلومات (SIS)</h1>
          <p className="text-xs text-slate-400 mt-1">
            إدارة شاملة للملف الأكاديمي، التسجيل في الصفوف، أولياء الأمور، الرعاية الصحية، والسلوك
          </p>
        </div>
      </div>

      {isAdmin && (
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button
            onClick={() => setIsBatchPromoteOpen(true)}
            disabled={selectedStudentIds.length === 0}
            className={`px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all ${
              selectedStudentIds.length > 0
                ? 'bg-purple-600 hover:bg-purple-500 text-white shadow-lg shadow-purple-600/20'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>ترقية جماعية ({selectedStudentIds.length})</span>
          </button>

          <button
            onClick={() => {
              setRegistrationError(null);
              setActionError(null);
              setActionSuccess(null);
              setIsRegisterOpen(true);
            }}
            className="px-3 sm:px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-all active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل طالب جديد</span>
          </button>
        </div>
      )}
    </div>
  );
};

export const renderStudentsMetrics = (model: StudentsPageModel) => {
  const { students, totalActive, totalGifted, totalBehaviorBalance } = model;
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/40 border border-slate-800/80 backdrop-blur-xl">
        <div className="flex items-center justify-between text-slate-400 mb-2">
          <span className="text-xs font-semibold">إجمالي الطلاب المسجلين</span>
          <UserCheck className="w-4 h-4 text-emerald-400" />
        </div>
        <p className="text-2xl font-black text-white">{students.length}</p>
        <span className="text-[10px] text-slate-500 mt-1 block">في قاعدة بيانات المدرسة الحالية</span>
      </div>

      <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/40 border border-slate-800/80 backdrop-blur-xl">
        <div className="flex items-center justify-between text-slate-400 mb-2">
          <span className="text-xs font-semibold">الطلاب المنتظمون (نشط)</span>
          <CheckCircle2 className="w-4 h-4 text-teal-400" />
        </div>
        <p className="text-2xl font-black text-white">{totalActive}</p>
        <span className="text-[10px] text-teal-400 mt-1 block font-medium">
          {students.length > 0 ? `${Math.round((totalActive / students.length) * 100)}% نسبة الانتظام` : '100%'}
        </span>
      </div>

      <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/40 border border-slate-800/80 backdrop-blur-xl">
        <div className="flex items-center justify-between text-slate-400 mb-2">
          <span className="text-xs font-semibold">برامج الموهوبين والتفوق</span>
          <Sparkles className="w-4 h-4 text-amber-400" />
        </div>
        <p className="text-2xl font-black text-white">{totalGifted}</p>
        <span className="text-[10px] text-amber-400/80 mt-1 block">مسجلون في مسارات الرعاية الإثرائية</span>
      </div>

      <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/40 border border-slate-800/80 backdrop-blur-xl">
        <div className="flex items-center justify-between text-slate-400 mb-2">
          <span className="text-xs font-semibold">صافي نقاط السلوك والتميز</span>
          <Award className="w-4 h-4 text-purple-400" />
        </div>
        <p className="text-2xl font-black text-white">+{totalBehaviorBalance}</p>
        <span className="text-[10px] text-purple-400/80 mt-1 block">إجمالي أوسمة وبطاقات السلوك الإيجابي</span>
      </div>
    </div>
  );
};

export const renderStudentsFilters = (model: StudentsPageModel) => {
  const {
    classrooms,
    gradeLevels,
    searchTerm,
    setSearchTerm,
    selectedClassroomId,
    setSelectedClassroomId,
    selectedGradeLevelId,
    setSelectedGradeLevelId,
    selectedStatus,
    setSelectedStatus,
  } = model;
  return (
    <div className="p-4 rounded-2xl bg-slate-900/50 border border-slate-800/80 backdrop-blur-xl grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-row items-center gap-3">
      {/* Search */}
      <div className="relative w-full lg:w-72">
        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          placeholder="بحث بالاسم، الهوية، أو الرقم..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full bg-slate-950/70 border border-slate-800 rounded-xl pr-9 pl-4 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
        />
      </div>

      {/* Grade Level Filter */}
      <select
        value={selectedGradeLevelId}
        onChange={(e) => setSelectedGradeLevelId(e.target.value)}
        className="w-full lg:w-48 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-emerald-500/50"
      >
        <option value="">جميع الصفوف الدراسية</option>
        {gradeLevels.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>

      {/* Classroom Filter */}
      <select
        value={selectedClassroomId}
        onChange={(e) => setSelectedClassroomId(e.target.value)}
        className="w-full lg:w-48 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-emerald-500/50"
      >
        <option value="">جميع الشعب والفصول</option>
        {classrooms.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>

      {/* Status Filter */}
      <select
        value={selectedStatus}
        onChange={(e) => setSelectedStatus(e.target.value)}
        className="w-full lg:w-44 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-emerald-500/50"
      >
        <option value="">جميع الحالات الأكاديمية</option>
        <option value="ACTIVE">نشط ومنتظم</option>
        <option value="PROBATION">تحت الملاحظة</option>
        <option value="SUSPENDED">موقوف مؤقتاً</option>
        <option value="WITHDRAWN">منسحب</option>
        <option value="TRANSFERRED">منقول</option>
        <option value="GRADUATED">متخرج</option>
      </select>

      {(searchTerm || selectedClassroomId || selectedGradeLevelId || selectedStatus) && (
        <button
          onClick={() => {
            setSearchTerm('');
            setSelectedClassroomId('');
            setSelectedGradeLevelId('');
            setSelectedStatus('');
          }}
          className="text-xs text-rose-400 hover:text-rose-300 px-3 py-1.5 transition-colors whitespace-nowrap"
        >
          إعادة تعيين التصفية
        </button>
      )}
    </div>
  );
};
