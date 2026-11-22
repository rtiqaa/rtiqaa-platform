import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('question bank management UI', () => {
  it('exposes create, update, archive API methods and management controls', () => {
    const api = fs.readFileSync(path.resolve(process.cwd(), 'src/platform/services/quizApi.ts'), 'utf8');
    const panel = fs.readFileSync(path.resolve(process.cwd(), 'src/platform/components/quiz/QuestionBankPanel.tsx'), 'utf8');

    assert.match(api, /createQuestionBankItem/);
    assert.match(api, /updateQuestionBankItem\(itemId: string, expectedRevision: number/);
    assert.match(api, /archiveQuestionBankItem\(itemId: string, expectedRevision: number/);
    assert.match(api, /JSON\.stringify\(\{ expectedRevision, item \}\)/);
    assert.match(api, /JSON\.stringify\(\{ expectedRevision \}\)/);
    assert.match(panel, /إضافة سؤال إلى البنك/);
    assert.match(panel, /تعديل السؤال/);
    assert.match(panel, /أرشفة السؤال/);
    assert.match(panel, /editing\.revision/);
    assert.match(panel, /item\.revision/);
  });

  it('lets authors add and remove MCQ options within the backend 2-6 option contract', () => {
    const panel = fs.readFileSync(path.resolve(process.cwd(), 'src/platform/components/quiz/QuestionBankPanel.tsx'), 'utf8');

    assert.match(panel, /إضافة خيار/);
    assert.match(panel, /حذف الخيار/);
    assert.match(panel, /form\.options\.length < 6/);
    assert.match(panel, /form\.options\.length > 2/);
  });

  it('validates question-bank form fields before calling the API', () => {
    const panel = fs.readFileSync(path.resolve(process.cwd(), 'src/platform/components/quiz/QuestionBankPanel.tsx'), 'utf8');

    assert.match(panel, /validateForm/);
    assert.match(panel, /نص السؤال مطلوب/);
    assert.match(panel, /درجة السؤال يجب أن تكون أكبر من صفر/);
    assert.match(panel, /يجب أن يحتوي سؤال الاختيار من متعدد على خيارين إلى 6 خيارات/);
    assert.match(panel, /لا يمكن ترك أي خيار فارغًا/);
    assert.match(panel, /حدد الإجابة الصحيحة/);
    assert.match(panel, /role="alert"/);
  });
});
