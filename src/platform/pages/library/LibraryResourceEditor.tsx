import { LibraryResourceType } from '../../types';

import { Modal } from '../../components/Modal';

import { Sparkles, Upload, AlertCircle } from 'lucide-react';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

export const renderLibraryResourceEditor = (model: DigitalLibraryPageModel) => {
  const {
    courses,
    subjects,
    gradeLevels,
    units,
    lessons,
    courseUnitsLoading,
    courseUnitsErrors,
    lessonsLoading,
    lessonsErrors,
    loadUnitsForCourse,
    loadLessonsForCourse,
    isAddResourceModalOpen,
    setIsAddResourceModalOpen,
    editingResource,
    isSubmitting,
    uploadProgress,
    selectedFile,
    setSelectedFile,
    newTitle,
    setNewTitle,
    newDescription,
    setNewDescription,
    newType,
    setNewType,
    newFormat,
    setNewFormat,
    newExternalUrl,
    setNewExternalUrl,
    newSubjectId,
    setNewSubjectId,
    newGradeLevelId,
    setNewGradeLevelId,
    newCourseId,
    setNewCourseId,
    newUnitId,
    setNewUnitId,
    newLessonId,
    setNewLessonId,
    newVisibility,
    setNewVisibility,
    newStatus,
    setNewStatus,
    removeExistingFile,
    setRemoveExistingFile,
    newTags,
    setNewTags,
    isGeneratingAISummary,
    newAiSummary,
    formError,
    handleAIAssistSummary,
    handleCreateResource,
    resetForm,
  } = model;

  const renderForm = () => {
    const renderGrid = () => {
      const renderContent = () => {
        const renderPanel2 = () => (
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-700 bg-slate-950 p-3 text-xs text-slate-300 hover:border-cyan-500/60">
            <Upload className="h-4 w-4 shrink-0 text-cyan-400" />
            <span className="min-w-0 flex-1 truncate">
              {selectedFile?.name || 'PDF، Word، Excel، PowerPoint أو صورة (حتى 100MB)'}
            </span>
            <input
              type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.txt,.zip"
              disabled={isSubmitting}
              onChange={(event) => {
                const file = event.target.files?.[0] || null;
                setSelectedFile(file);
                if (file) setRemoveExistingFile(false);
              }}
              className="sr-only"
            />
          </label>
        );

        const renderConditionalContent = () =>
          editingResource?.storageObjectId &&
          !selectedFile &&
          !removeExistingFile && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-300">
              <span>يوجد ملف مرتبط بهذا المورد. اختر ملفًا جديدًا لاستبداله.</span>
              <button type="button" onClick={() => setRemoveExistingFile(true)} className="text-rose-300 underline">
                إزالة الملف المرفق الحالي
              </button>
            </div>
          );

        return (
          <div className="space-y-2 md:col-span-2">
            <label className="block text-xs font-bold text-slate-300">أو ارفع ملفًا من جهازك</label>
            {renderConditionalContent()}
            {removeExistingFile && !selectedFile && (
              <p className="text-[11px] text-amber-300">سيتم فصل وحذف الملف المرفق الحالي عند حفظ التعديلات.</p>
            )}
            {renderPanel2()}
            {selectedFile && (
              <button
                type="button"
                onClick={() => setSelectedFile(null)}
                disabled={isSubmitting}
                className="text-[11px] text-rose-300 underline disabled:opacity-50"
              >
                إزالة الملف المحدد
              </button>
            )}
            {uploadProgress !== null && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>رفع الملف إلى التخزين الآمن...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full bg-cyan-400 transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              </div>
            )}
          </div>
        );
      };

      const renderPanel = () => (
        <div className="space-y-1.5 md:col-span-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-300">وصف المورد والأهداف التعليمية</label>
            <button
              type="button"
              onClick={handleAIAssistSummary}
              disabled={isGeneratingAISummary}
              className="text-[11px] font-bold text-purple-400 hover:text-purple-300 flex items-center gap-1 transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isGeneratingAISummary ? 'جاري التوليد الذكي...' : 'توليد ملخص عبر AI'}</span>
            </button>
          </div>
          <textarea
            rows={3}
            placeholder="اكتب شرحاً للمحتوى أو اضغط على التوليد الذكي..."
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          />
        </div>
      );

      const renderUnitError = () =>
        newCourseId && courseUnitsErrors[newCourseId] && (
          <div role="alert" className="flex items-center justify-between gap-2 text-[11px] text-rose-300">
            <span>{courseUnitsErrors[newCourseId]}</span>
            <button type="button" onClick={() => { loadUnitsForCourse(newCourseId); }} className="shrink-0 underline">
              إعادة المحاولة
            </button>
          </div>
        );

      const renderLessonError = () =>
        newCourseId && lessonsErrors[newCourseId] && (
          <div role="alert" className="flex items-center justify-between gap-2 text-[11px] text-rose-300">
            <span>{lessonsErrors[newCourseId]}</span>
            <button type="button" onClick={() => { loadLessonsForCourse(newCourseId); }} className="shrink-0 underline">
              إعادة المحاولة
            </button>
          </div>
        );

      const renderAiSummary = () =>
        newAiSummary && (
          <div className="md:col-span-2 p-3 bg-purple-950/30 border border-purple-900/40 rounded-xl text-xs text-purple-200 space-y-1">
            <span className="font-bold flex items-center gap-1 text-purple-300">
              <Sparkles className="w-3.5 h-3.5" />
              الملخص المقترح من الذكاء الاصطناعي:
            </span>
            <p>{newAiSummary}</p>
          </div>
        );

      return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5 md:col-span-2">
            <label className="text-xs font-bold text-slate-300">عنوان الأصل التعليمي *</label>
            <input
              type="text"
              required
              placeholder="مثال: مذكرة تدريبية في حل معادلات اللوغاريتمات"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">نوع المورد *</label>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as LibraryResourceType)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="DOCUMENT">مستند نصي / PDF (Document)</option>
              <option value="PRESENTATION">عرض تقديمي (Presentation / Slides)</option>
              <option value="SPREADSHEET">جدول بيانات (Spreadsheet / Excel)</option>
              <option value="IMAGE">صورة أو مخطط توضيحي (Image)</option>
              <option value="VIDEO">مقطع مرئي (Video / YouTube)</option>
              <option value="AUDIO">ملف صوتي تعليمي (Audio)</option>
              <option value="EXTERNAL_LINK">رابط تعليمي خارجي (External Link)</option>
              <option value="INTERACTIVE">تطبيق تفاعلي / محاكاة (Interactive Sim)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">الصيغة *</label>
            <input
              type="text"
              required
              placeholder="pdf, youtube, mp4, pptx, xlsx, web"
              value={newFormat}
              onChange={(e) => setNewFormat(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <label className="text-xs font-bold text-slate-300">الرابط المباشر / المصدر الخارجي</label>
            <input
              type="url"
              placeholder="https://..."
              value={newExternalUrl}
              onChange={(e) => setNewExternalUrl(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>

          {renderContent()}

          {/* Subject & Grade Level Association */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">المادة الدراسية (Subject)</label>
            <select
              value={newSubjectId}
              onChange={(e) => setNewSubjectId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="">-- اختياري: جميع المواد / تلقائي من المقرر --</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">المرحلة أو الصف الدراسي (Grade Level)</label>
            <select
              value={newGradeLevelId}
              onChange={(e) => setNewGradeLevelId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="">-- اختياري: جميع الصفوف / تلقائي من المقرر --</option>
              {gradeLevels.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          {/* Course & Unit Association */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">المقرر الدراسي المرتبط</label>
            <select
              value={newCourseId}
              onChange={(e) => {
                const cid = e.target.value;
                setNewCourseId(cid);
                setNewUnitId('');
                setNewLessonId('');
                if (cid) {
                  const matchedCourse = courses.find((c) => c.id === cid);
                  if (matchedCourse?.subjectId && !newSubjectId) {
                    setNewSubjectId(matchedCourse.subjectId);
                  }
                }
              }}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="">-- اختياري: عام على مستوى المدرسة --</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">الوحدة المنهجية (Chapter / Unit)</label>
            <select
              value={newUnitId}
              disabled={!newCourseId || Boolean(courseUnitsLoading[newCourseId])}
              onChange={(e) => {
                setNewUnitId(e.target.value);
                setNewLessonId('');
              }}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="">
                {courseUnitsLoading[newCourseId] ? 'جاري تحميل الوحدات...' : '-- اختياري: بدون وحدة محددة --'}
              </option>
              {units
                .filter((unit) => unit.courseId === newCourseId)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.title}
                  </option>
                ))}
            </select>
            {renderUnitError()}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">الدرس المرتبط</label>
            <select
              value={newLessonId}
              onChange={(e) => setNewLessonId(e.target.value)}
              disabled={!newCourseId || Boolean(lessonsLoading[newCourseId])}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-60"
            >
              <option value="">
                {lessonsLoading[newCourseId] ? 'جاري تحميل الدروس...' : '-- اختياري: بدون درس محدد --'}
              </option>
              {lessons
                .filter((lesson) => lesson.courseId === newCourseId && (!newUnitId || lesson.unitId === newUnitId))
                .map((lesson) => (
                  <option key={lesson.id} value={lesson.id}>
                    {lesson.title}
                  </option>
                ))}
            </select>
            {renderLessonError()}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">صلاحيات الظهور والخصوصية</label>
            <select
              value={newVisibility}
              onChange={(e) => setNewVisibility(e.target.value as DigitalLibraryPageModel['newVisibility'])}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="PUBLIC_SCHOOL">عام لجميع منسوبي المدرسة (طلاب ومعلمون)</option>
              <option value="COURSE_STUDENTS">مقتصر على طلاب المقرر الدراسي المسجلين فقط</option>
              <option value="TEACHERS_ONLY">للمعلمين والكادر الأكاديمي فقط</option>
              <option value="PRIVATE">خاص بي فقط (مسودة عمل)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">حالة النشر (Lifecycle Status)</label>
            <select
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value as 'PUBLISHED' | 'DRAFT' | 'ARCHIVED')}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value="PUBLISHED">منشور ومتاح للوصول (PUBLISHED)</option>
              <option value="DRAFT">مسودة قيد الإعداد (DRAFT)</option>
              <option value="ARCHIVED">مؤرشف (ARCHIVED)</option>
            </select>
          </div>

          {renderPanel()}

          {renderAiSummary()}

          <div className="space-y-1.5 md:col-span-2">
            <label className="text-xs font-bold text-slate-300">الكلمات المفتاحية (Tags - مفصولة بفواصل)</label>
            <input
              type="text"
              placeholder="رياضيات، لوغاريتمات، شرح، اختبارات"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>
      );
    };

    return (
      <form onSubmit={handleCreateResource} className="space-y-4">
        {formError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{formError}</span>
          </div>
        )}
        {renderGrid()}

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setIsAddResourceModalOpen(false)}
            className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold hover:bg-slate-700 transition"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-cyan-500/20"
          >
            {isSubmitting ? 'جاري الحفظ...' : 'حفظ ونشر المورد'}
          </button>
        </div>
      </form>
    );
  };

  return (
    isAddResourceModalOpen && (
      <Modal
        isOpen
        onClose={() => {
          if (isSubmitting) return;
          setIsAddResourceModalOpen(false);
          resetForm();
        }}
        title={editingResource ? 'تعديل المورد التعليمي' : 'إضافة مورد تعليمي رقمي جديد'}
        maxWidth="lg"
      >
        {renderForm()}
      </Modal>
    )
  );
};
