import React from 'react';
import type { AuthorQuestion, QuestionOption } from '../../../../shared/quizContracts.ts';

export interface QuestionEditorProps {
  question: AuthorQuestion;
  index: number;
  totalQuestions: number;
  editable: boolean;
  onChange: (updated: AuthorQuestion) => void;
  onRemove: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}

export const QuestionEditor: React.FC<QuestionEditorProps> = ({
  question,
  index,
  totalQuestions,
  editable,
  onChange,
  onRemove,
  onMoveUp,
  onMoveDown,
}) => {
  const handlePromptChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    onChange({ ...question, prompt: e.target.value });
  };

  const handlePointsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    onChange({ ...question, points: isNaN(val) ? 0 : val });
  };

  const handleOptionTextChange = (optionId: string, text: string) => {
    if (question.kind !== 'MCQ') return;
    const updatedOptions = question.options.map(opt =>
      opt.id === optionId ? { ...opt, text } : opt
    );
    onChange({ ...question, options: updatedOptions });
  };

  const handleCorrectOptionChange = (optionId: string) => {
    if (question.kind !== 'MCQ') return;
    onChange({ ...question, correctOptionId: optionId });
  };

  const handleAddOption = () => {
    if (question.kind !== 'MCQ' || question.options.length >= 6) return;
    const nextId = `opt_${Date.now()}_${question.options.length + 1}`;
    const newOption: QuestionOption = { id: nextId, text: `خيار ${question.options.length + 1}` };
    onChange({ ...question, options: [...question.options, newOption] });
  };

  const handleRemoveOption = (optionId: string) => {
    if (question.kind !== 'MCQ' || question.options.length <= 2) return;
    const updatedOptions = question.options.filter(opt => opt.id !== optionId);
    let correctId = question.correctOptionId;
    if (correctId === optionId) {
      correctId = updatedOptions[0]?.id || '';
    }
    onChange({ ...question, options: updatedOptions, correctOptionId: correctId });
  };

  const handleTfChange = (val: boolean) => {
    if (question.kind !== 'TRUE_FALSE') return;
    onChange({ ...question, correctAnswer: val });
  };

  const kindLabel = question.kind === 'MCQ'
    ? 'اختيار من متعدد'
    : question.kind === 'TRUE_FALSE'
    ? 'صح / خطأ'
    : 'إجابة قصيرة مقالية';

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm space-y-4 text-right" dir="rtl">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <div className="flex items-center gap-3">
          <span className="font-bold text-gray-800 text-lg">السؤال {index + 1}</span>
          <span className="text-xs px-2.5 py-1 bg-indigo-50 text-indigo-700 font-medium rounded-full border border-indigo-100">
            {kindLabel}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {editable && onMoveUp && index > 0 && (
            <button
              type="button"
              onClick={onMoveUp}
              className="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded"
              title="تحريك لأعلى"
            >
              ↑
            </button>
          )}
          {editable && onMoveDown && index < totalQuestions - 1 && (
            <button
              type="button"
              onClick={onMoveDown}
              className="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded"
              title="تحريك لأسفل"
            >
              ↓
            </button>
          )}
          {editable && (
            <button
              type="button"
              onClick={onRemove}
              className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded text-sm font-medium"
              title="حذف السؤال"
            >
              حذف
            </button>
          )}
        </div>
      </div>

      {/* Prompt and points */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="md:col-span-3">
          <label className="block text-sm font-medium text-gray-700 mb-1">
            نص السؤال <span className="text-red-500">*</span>
          </label>
          <textarea
            value={question.prompt}
            onChange={handlePromptChange}
            disabled={!editable}
            rows={2}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-50 disabled:text-gray-600"
            placeholder="اكتب نص السؤال هنا..."
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            الدرجة <span className="text-red-500">*</span>
          </label>
          <input
            type="number"
            step="0.01"
            min="0.01"
            max="100"
            value={question.points || ''}
            onChange={handlePointsChange}
            disabled={!editable}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-50 disabled:text-gray-600"
            placeholder="مثال: 2.5"
          />
        </div>
      </div>

      {/* Kind-specific options */}
      {question.kind === 'MCQ' && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-gray-700">الخيارات (اختر الإجابة الصحيحة):</span>
            {editable && question.options.length < 6 && (
              <button
                type="button"
                onClick={handleAddOption}
                className="text-xs text-indigo-600 hover:text-indigo-800 font-medium"
              >
                + إضافة خيار
              </button>
            )}
          </div>

          <div className="space-y-2">
            {question.options.map((opt, optIdx) => (
              <div key={opt.id} className="flex items-center gap-3">
                <input
                  type="radio"
                  name={`correct_${question.id}`}
                  checked={question.correctOptionId === opt.id}
                  onChange={() => handleCorrectOptionChange(opt.id)}
                  disabled={!editable}
                  className="w-4 h-4 text-indigo-600 focus:ring-indigo-500 border-gray-300"
                  title="تحديد كإجابة صحيحة"
                />
                <input
                  type="text"
                  value={opt.text}
                  onChange={(e) => handleOptionTextChange(opt.id, e.target.value)}
                  disabled={!editable}
                  className="flex-1 px-3 py-1.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-50"
                  placeholder={`الخيار ${optIdx + 1}`}
                />
                {editable && question.options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveOption(opt.id)}
                    className="text-gray-400 hover:text-red-500 text-sm px-1"
                    title="حذف الخيار"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {question.kind === 'TRUE_FALSE' && (
        <div className="pt-2">
          <span className="block text-sm font-medium text-gray-700 mb-2">الإجابة الصحيحة:</span>
          <div className="flex items-center gap-6">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name={`tf_${question.id}`}
                checked={question.correctAnswer === true}
                onChange={() => handleTfChange(true)}
                disabled={!editable}
                className="w-4 h-4 text-indigo-600 focus:ring-indigo-500 border-gray-300"
              />
              <span className="text-sm text-gray-800 font-medium">صح (True)</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name={`tf_${question.id}`}
                checked={question.correctAnswer === false}
                onChange={() => handleTfChange(false)}
                disabled={!editable}
                className="w-4 h-4 text-indigo-600 focus:ring-indigo-500 border-gray-300"
              />
              <span className="text-sm text-gray-800 font-medium">خطأ (False)</span>
            </label>
          </div>
        </div>
      )}

      {question.kind === 'SHORT_ANSWER' && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-xs">
          💡 السؤال المقالي لا يحتوي على مفتاح تصحيح آلي مسبق، وسيظهر في قائمة التصحيح اليدوي للمعلم بعد تسليم الطالب.
        </div>
      )}
    </div>
  );
};
