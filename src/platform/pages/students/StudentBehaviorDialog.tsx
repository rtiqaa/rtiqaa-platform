import { Award, X } from 'lucide-react';

import type { StudentBehaviorType } from '../../types';
import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentBehavior = (model: StudentsPageModel) => {
  const {
    isBehaviorOpen,
    isBehaviorSaving,
    behaviorError,
    behaviorForm,
    setBehaviorForm,
    closeBehaviorModal,
    handleLogBehavior,
  } = model;

  const renderFooter = () => {
    const renderForm = () => {
      const renderFields = () => (
        <fieldset disabled={isBehaviorSaving} className="space-y-4">
          <div>
            <label className="block text-slate-400 mb-1 font-medium">نوع السجل *</label>
            <select
              value={behaviorForm.type}
              onChange={(e) =>
                setBehaviorForm({
                  ...behaviorForm,
                  type: e.target.value as StudentBehaviorType,
                  points: e.target.value.includes('INFRACTION') ? -2 : 5,
                })
              }
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
            >
              <option value="MERIT">تميز وإنجاز أكاديمي / وسام (+ نقاط)</option>
              <option value="POSITIVE_PRAISE">ثناء وسلوك إيجابي (+ نقاط)</option>
              <option value="MINOR_INFRACTION">مخالفة سلوكية بسيطة (- نقاط)</option>
              <option value="MAJOR_INFRACTION">مخالفة سلوكية جسيمة (- نقاط)</option>
              <option value="COUNSELING_REFERRAL">إحالة للإرشاد الطلابي</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-medium">عنوان الملاحظة *</label>
            <input
              type="text"
              required
              placeholder="مثال: التفوق في معرض العلوم..."
              value={behaviorForm.title}
              onChange={(e) => setBehaviorForm({ ...behaviorForm, title: e.target.value })}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-medium">التفاصيل والوصف *</label>
            <textarea
              required
              rows={3}
              placeholder="وصف الحدث أو الإنجاز..."
              value={behaviorForm.description}
              onChange={(e) => setBehaviorForm({ ...behaviorForm, description: e.target.value })}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1 font-medium">النقاط المكتسبة / المخصومة</label>
              <input
                type="number"
                value={behaviorForm.points}
                onChange={(e) => setBehaviorForm({ ...behaviorForm, points: parseInt(e.target.value) || 0 })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 font-bold focus:outline-none focus:border-purple-500"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 font-medium">تاريخ الحدث</label>
              <input
                type="date"
                value={behaviorForm.incidentDate}
                onChange={(e) => setBehaviorForm({ ...behaviorForm, incidentDate: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-1 font-medium">الإجراء المتخذ (اختياري)</label>
            <input
              type="text"
              placeholder="مثال: منح شهادة تفوق مع إشعار ولي الأمر"
              value={behaviorForm.actionTaken}
              onChange={(e) => setBehaviorForm({ ...behaviorForm, actionTaken: e.target.value })}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
            />
          </div>

          <div className="pt-3 border-t border-slate-800 flex justify-end gap-2">
            <button
              type="button"
              onClick={closeBehaviorModal}
              className="px-3 py-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isBehaviorSaving}
              className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold"
            >
              {isBehaviorSaving ? 'جارٍ حفظ السجل...' : 'حفظ السجل'}
            </button>
          </div>
        </fieldset>
      );

      return (
        <form onSubmit={handleLogBehavior} aria-busy={isBehaviorSaving} className="p-5 space-y-4 text-xs">
          {behaviorError && (
            <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
              {behaviorError}
            </div>
          )}
          {renderFields()}
        </form>
      );
    };

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Award className="w-4 h-4 text-purple-400" />
            <span>تسجيل ملاحظة سلوكية / تميز</span>
          </h2>
          <button
            aria-label="إغلاق تسجيل السلوك"
            disabled={isBehaviorSaving}
            onClick={closeBehaviorModal}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {renderForm()}
      </div>
    );
  };

  return (
    isBehaviorOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        {renderFooter()}
      </div>
    )
  );
};
