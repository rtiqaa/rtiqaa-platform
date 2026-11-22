import { PARENT_RELATIONSHIP_LABELS } from './studentPresentation';

import { X, Link2, Trash2 } from 'lucide-react';
import { Badge } from '../../components/Badge';
import type { ParentRelationshipType } from '../../types';
import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentParentLinks = (model: StudentsPageModel) => {
  const {
    isParentLinkOpen,
    parentUsers,
    studentParentLinks,
    isParentLoading,
    isParentSaving,
    parentLinkError,
    parentLinkForm,
    setParentLinkForm,
    closeParentLinkModal,
    handleLinkParent,
    handleUnlinkParent,
    selectedStudentObj,
  } = model;

  const renderFooter = () => {
    const renderFooter2 = () => {
      const renderForm = () => {
        const renderFields = () => {
          const renderGrid = () => (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-medium">صلة القرابة *</label>
                <select
                  value={parentLinkForm.relationship}
                  onChange={(e) =>
                    setParentLinkForm({ ...parentLinkForm, relationship: e.target.value as ParentRelationshipType })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-cyan-500"
                >
                  <option value="FATHER">الأب</option>
                  <option value="MOTHER">الأم</option>
                  <option value="GUARDIAN">ولي أمر / وصي</option>
                  <option value="OTHER">أخرى</option>
                </select>
              </div>

              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={parentLinkForm.isEmergencyContact}
                    onChange={(e) => setParentLinkForm({ ...parentLinkForm, isEmergencyContact: e.target.checked })}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500"
                  />
                  <span>اعتماده كجهة اتصال للطوارئ</span>
                </label>
              </div>
            </div>
          );

          return (
            <fieldset disabled={isParentSaving} className="space-y-3">
              <h3 className="text-slate-300 font-bold">ربط حساب ولي أمر جديد بالطالب:</h3>
              <div>
                <label className="block text-slate-400 mb-1 font-medium">اختر حساب ولي الأمر *</label>
                <select
                  required
                  value={parentLinkForm.parentId}
                  onChange={(e) => setParentLinkForm({ ...parentLinkForm, parentId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-cyan-500"
                >
                  <option value="">اختر ولي الأمر من المدرسة</option>
                  {parentUsers.map((parent) => (
                    <option key={parent.id} value={parent.id}>
                      {parent.fullName} ({parent.email})
                    </option>
                  ))}
                </select>
              </div>

              {renderGrid()}

              <div className="pt-3 border-t border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeParentLinkModal}
                  className="px-3 py-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
                >
                  إغلاق
                </button>
                <button
                  type="submit"
                  disabled={isParentSaving || !parentLinkForm.parentId}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold disabled:opacity-50"
                >
                  {isParentSaving ? 'جارٍ الربط...' : 'ربط ولي الأمر'}
                </button>
              </div>
            </fieldset>
          );
        };

        return (
          <form
            onSubmit={handleLinkParent}
            aria-busy={isParentSaving}
            className="pt-3 border-t border-slate-800 space-y-3"
          >
            {renderFields()}
          </form>
        );
      };

      return (
        <div className="p-5 space-y-4 text-xs">
          {parentLinkError && (
            <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
              {parentLinkError}
            </div>
          )}

          <div>
            <h3 className="text-slate-300 font-bold mb-2">أولياء الأمور المرتبطون حالياً:</h3>
            {isParentLoading ? (
              <p className="text-slate-500">جاري تحميل بيانات أولياء الأمور...</p>
            ) : studentParentLinks.length === 0 ? (
              <p className="text-slate-500 bg-slate-950/60 p-3 rounded-xl border border-slate-800">
                لا يوجد ولي أمر مرتبط بهذا الطالب حالياً.
              </p>
            ) : (
              <div className="space-y-2">
                {studentParentLinks.map((link) => (
                  <div
                    key={link.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-100">{link.parentName || 'ولي أمر'}</span>
                        <Badge variant="blue">
                          {PARENT_RELATIONSHIP_LABELS[link.relationship] || link.relationship}
                        </Badge>
                        {link.isEmergencyContact && <Badge variant="emerald">طوارئ</Badge>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleUnlinkParent(link.id)}
                      disabled={isParentSaving}
                      title="فك ارتباط ولي الأمر"
                      className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 text-[11px] flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>فك الارتباط</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {renderForm()}
        </div>
      );
    };

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Link2 className="w-4 h-4 text-cyan-400" />
            <span>ربط الطالب بولي الأمر ({selectedStudentObj?.fullName})</span>
          </h2>
          <button
            aria-label="إغلاق نافذة ربط ولي الأمر"
            disabled={isParentSaving}
            onClick={closeParentLinkModal}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {renderFooter2()}
      </div>
    );
  };

  return (
    isParentLinkOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        {renderFooter()}
      </div>
    )
  );
};
