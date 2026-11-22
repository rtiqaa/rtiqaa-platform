import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    return [element, ...elements(element.props.children)];
  });
}

async function host(
  role = 'TEACHER',
  organizationId = 'org-a',
  apiOverrides: Record<string, any> = {},
  props: { initialCourseId?: string; initialStudentId?: string } = {},
) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  let updatesAfterDispose = 0;
  const cleanup = new Map<number, () => void>();
  const auth: any = { user: { id: 'user-a', role, organizationId }, activeContext: { organizationId } };
  const hooks = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value: any) => {
        if (disposed) updatesAfterDispose++;
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
        dirty = true;
      }];
    },
    useRef(current: any) {
      const index = cursor++;
      return slots[index] ||= { current };
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((dep, i) => !Object.is(dep, slots[index][i]))) {
        queued.push(() => {
          cleanup.get(index)?.();
          const dispose = effect();
          if (typeof dispose === 'function') cleanup.set(index, dispose);
        });
      }
      slots[index] = deps;
    },
  };
  const assessment = { id: 'assessment-a', courseId: 'course-a', title: 'Quiz A', category: 'QUIZ', status: 'PUBLISHED', maxScore: 20, weightPercentage: 10 };
  const api: any = {
    getCourses: async () => ({ data: [{ id: 'course-a', title: 'Course A', classroomName: 'Class A' }, { id: 'course-b', title: 'Course B', classroomName: 'Class B' }] }),
    getCourseGradebook: async (id: string) => ({ data: { course: { id, title: id }, students: [], assessments: [], classAveragePercentage: 0 } }),
    getAssessments: async ({ courseId }: { courseId: string }) => ({ data: [{ ...assessment, courseId, id: courseId === 'course-a' ? 'assessment-a' : 'assessment-b', title: courseId === 'course-a' ? 'Quiz A' : 'Quiz B' }] }),
    getAssessmentGrades: async (id: string) => ({ data: { assessment: { ...assessment, id }, roster: [{ studentId: 'student-a', studentName: 'Student A', score: 8, feedback: 'Keep working' }] } }),
    createAssessment: async () => ({ data: assessment }),
    updateAssessment: async () => ({ data: assessment }),
    recordAssessmentGradesBatch: async () => ({ data: {} }),
    getMyGrades: async () => ({ data: { overallGpaPercent: 80, letterGrade: 'B', courses: [] } }),
    ...apiOverrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/GradebookPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'gradebook-read-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^gradebook-read-boundary$/ }, () => ({ path: 'gradebook-read-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('GradebookPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('gradebook-read-boundary').auth;"
          : args.path === 'api'
          ? "export const platformApi = require('gradebook-read-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('gradebook-read-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { GradebookPage: (props?: { initialCourseId?: string; initialStudentId?: string }) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'gradebook-read-boundary' ? { api, hooks, auth } : nativeRequire(name), module, module.exports,
  );
  const previousAlert = globalThis.alert;
  globalThis.alert = (() => undefined) as typeof globalThis.alert;
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 10; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.GradebookPage(props);
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Gradebook hooks did not settle');
  };
  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const flush = async (turns = 4) => {
    for (let turn = 0; turn < turns; turn++) {
      render();
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    render();
  };
  const button = (label: string) => {
    const found = controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(found, 'button must exist: ' + label);
    return found;
  };
  const dispose = () => {
    disposed = true;
    for (const close of cleanup.values()) close();
    globalThis.alert = previousAlert;
  };
  await flush();
  return { api, auth, render, controls, html, flush, button, dispose, updatesAfterDispose: () => updatesAfterDispose };
}

async function editGrade(page: Awaited<ReturnType<typeof host>>, score = '12') {
  await page.button('Quiz A').props.onClick();
  await page.flush();
  const input = page.controls().find(node => node.type === 'input' && node.props.type === 'number');
  assert.ok(input);
  input.props.onChange({ target: { value: score } });
  page.render();
}

const transcriptWithTwoCourses = {
  overallGpaPercent: 80, letterGrade: 'B',
  courses: [
    { courseId: 'course-a', courseTitle: 'Algebra course', percentage: 90, letterGrade: 'A', assessments: [] },
    { courseId: 'course-b', courseTitle: 'Biology course', percentage: 70, letterGrade: 'C', assessments: [] },
  ],
};

it('student course grade link displays only the requested course while keeping the overall GPA', async t => {
  const page = await host('STUDENT', 'org-a', {
    getMyGrades: async () => ({ data: transcriptWithTwoCourses }),
  }, { initialCourseId: 'course-b' });
  t.after(page.dispose);
  assert.match(page.html(), /Biology course/);
  assert.doesNotMatch(page.html(), /Algebra course/);
  assert.match(page.html(), /80%/);
});

it('unavailable student course link shows an explicit message without falling back to another course', async t => {
  const page = await host('STUDENT', 'org-a', {
    getMyGrades: async () => ({ data: transcriptWithTwoCourses }),
  }, { initialCourseId: 'missing-course' });
  t.after(page.dispose);
  assert.match(page.html(), /المقرر المطلوب غير متاح في كشف الدرجات/);
  assert.doesNotMatch(page.html(), /Algebra course|Biology course/);
});

it('student transcript without a course link continues to display every course', async t => {
  const page = await host('STUDENT', 'org-a', {
    getMyGrades: async () => ({ data: transcriptWithTwoCourses }),
  });
  t.after(page.dispose);
  assert.match(page.html(), /Algebra course/);
  assert.match(page.html(), /Biology course/);
});

const linkedChildren = [
  { id: 'link-a', studentId: 'child-a', studentName: 'Child Alpha' },
  { id: 'link-b', studentId: 'child-b', studentName: 'Child Beta' },
];

const parentTranscript = (studentId: string) => ({
  studentId, studentName: studentId === 'child-a' ? 'Child Alpha' : 'Child Beta',
  overallGpaPercent: 0, letterGrade: 'F',
  courses: [{
    courseId: 'course-' + studentId, courseTitle: 'Course for ' + studentId, percentage: 0, letterGrade: 'F',
    assessments: [
      { assessmentId: 'submitted', title: 'Submitted task', category: 'ASSIGNMENT', status: 'SUBMITTED', maxScore: 20 },
      { assessmentId: 'pending', title: 'Pending task', category: 'ASSIGNMENT', status: 'PENDING_GRADING', maxScore: 20 },
      { assessmentId: 'missed', title: 'Missed task', category: 'ASSIGNMENT', status: 'MISSED', maxScore: 20 },
      { assessmentId: 'graded', title: 'Graded task', category: 'ASSIGNMENT', status: 'GRADED', score: 0, maxScore: 20, feedback: 'Feedback for ' + studentId },
    ],
  }],
});

it('opens the requested linked child and displays submission status, zero grade and teacher feedback', async t => {
  const reads: (string | undefined)[] = [];
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: linkedChildren }),
    getMyGrades: async (id?: string) => { reads.push(id); return { data: parentTranscript(id!) }; },
  }, { initialStudentId: 'child-b' });
  t.after(page.dispose);
  assert.deepEqual(reads, ['child-b']);
  assert.match(page.html(), /Course for child-b|Feedback for child-b/);
  assert.doesNotMatch(page.html(), /Course for child-a|Feedback for child-a/);
  assert.match(page.html(), /تم التسليم — قيد التصحيح/);
  assert.match(page.html(), /لم يُسلّم/);
  assert.match(page.html(), /0 \/ 20/);
});

it('preserves the requested child across a failed parent-link read and retry', async t => {
  const reads: (string | undefined)[] = [];
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => { throw new Error('PRIVATE_PARENT_LINK_ERROR'); },
    getMyGrades: async (id?: string) => { reads.push(id); return { data: parentTranscript(id!) }; },
  }, { initialStudentId: 'child-b' });
  t.after(page.dispose);
  assert.doesNotMatch(page.html(), /PRIVATE_PARENT_LINK_ERROR/);
  page.api.getParentStudentLinks = async () => ({ data: linkedChildren });
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.deepEqual(reads, ['child-b']);
  assert.match(page.html(), /Course for child-b/);
});

it('rejects an unlinked child URL without fetching or falling back, and allows explicit linked-child selection', async t => {
  const reads: string[] = [];
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: [linkedChildren[1]] }),
    getMyGrades: async (id: string) => { reads.push(id); return { data: parentTranscript(id) }; },
  }, { initialStudentId: 'not-linked' });
  t.after(page.dispose);
  assert.deepEqual(reads, []);
  assert.match(page.html(), /الطالب المطلوب غير مرتبط بحسابك/);
  const select = page.controls().find(node => node.type === 'select' && node.props['aria-label'] === 'اختر الطالب');
  assert.ok(select);
  assert.equal(select.props.value, '');
  await select.props.onChange({ target: { value: 'child-b' } }); await page.flush();
  assert.deepEqual(reads, ['child-b']);
  assert.match(page.html(), /Course for child-b/);
});

it('uses the first linked child for a generic parent transcript and clears old results while switching children', async t => {
  const pending = deferred<any>();
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: linkedChildren }),
    getMyGrades: async (id: string) => ({ data: parentTranscript(id) }),
  });
  t.after(page.dispose);
  assert.match(page.html(), /Feedback for child-a/);
  page.api.getMyGrades = () => pending.promise;
  const select = page.controls().find(node => node.type === 'select' && node.props['aria-label'] === 'اختر الطالب')!;
  const switching = select.props.onChange({ target: { value: 'child-b' } });
  page.render();
  assert.doesNotMatch(page.html(), /Feedback for child-a|Course for child-a/);
  pending.resolve({ data: parentTranscript('child-b') });
  await switching; await page.flush();
  assert.match(page.html(), /Feedback for child-b/);
});

async function createForm(page: Awaited<ReturnType<typeof host>>) {
  page.button('إضافة تقييم / اختبار').props.onClick();
  const title = page.controls().find(node => node.type === 'input' && node.props.placeholder?.startsWith('مثال:'));
  assert.ok(title);
  title.props.onChange({ target: { value: 'New Quiz' } });
  return page.controls().find(node => node.type === 'form')!;
}

function courseSelect(page: Awaited<ReturnType<typeof host>>) {
  return page.controls().find(node => node.type === 'select' && node.props.value?.startsWith('course-'))!;
}

it('shows a safe retry for failed student results and recovers the personal transcript', async t => {
  const page = await host('STUDENT', 'org-a', { getMyGrades: async () => { throw new Error('PRIVATE_STUDENT_READ'); } });
  t.after(page.dispose);
  assert.doesNotMatch(page.html(), /PRIVATE_STUDENT_READ|لا توجد درجات متاحة/);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  let reads = 0;
  page.api.getMyGrades = async () => { reads++; return { data: { overallGpaPercent: 87, letterGrade: 'B+', courses: [] } }; };
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.equal(reads, 1);
  assert.match(page.html(), /87%|B\+/);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

it('retries teacher course loading after a safe initial error', async t => {
  const page = await host('TEACHER', 'org-a', { getCourses: async () => { throw new Error('PRIVATE_COURSES_READ'); } });
  t.after(page.dispose);
  assert.doesNotMatch(page.html(), /PRIVATE_COURSES_READ/);
  page.api.getCourses = async () => ({ data: [{ id: 'course-a', title: 'Recovered course', classroomName: 'Class A' }] });
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.match(page.html(), /Recovered course|Quiz A/);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

for (const failed of ['getCourseGradebook', 'getAssessments']) {
  it('recovers the selected course after ' + failed + ' fails without submitting mutations', async t => {
    const page = await host('TEACHER', 'org-a', { [failed]: async () => { throw new Error('PRIVATE_COURSE_READ'); } });
    t.after(page.dispose);
    assert.doesNotMatch(page.html(), /PRIVATE_COURSE_READ/);
    if (failed === 'getCourseGradebook') assert.doesNotMatch(page.html(), /متوسط الشعبة: 0%/);
    let writes = 0;
    page.api.createAssessment = page.api.updateAssessment = page.api.recordAssessmentGradesBatch = async () => { writes++; return { data: {} }; };
    page.api[failed] = failed === 'getCourseGradebook'
      ? async () => ({ data: { course: { title: 'Recovered matrix' }, students: [], assessments: [], classAveragePercentage: 75 } })
      : async () => ({ data: [{ id: 'assessment-a', title: 'Recovered quiz', status: 'PUBLISHED', category: 'QUIZ', maxScore: 20 }] });
    await page.button('إعادة المحاولة').props.onClick(); await page.flush();
    assert.equal(courseSelect(page).props.value, 'course-a');
    assert.match(page.html(), failed === 'getCourseGradebook' ? /Recovered matrix/ : /Recovered quiz/);
    assert.ok(!page.controls().some(node => node.props.role === 'alert'));
    assert.equal(writes, 0);
  });
}

it('retries a failed grading roster in place with safe errors', async t => {
  const page = await host(); t.after(page.dispose);
  const original = page.api.getAssessmentGrades;
  page.api.getAssessmentGrades = async () => { throw new Error('PRIVATE_ROSTER_READ'); };
  await page.button('Quiz A').props.onClick(); await page.flush();
  assert.doesNotMatch(page.html(), /PRIVATE_ROSTER_READ/);
  page.api.getAssessmentGrades = original;
  let courses = 0;
  page.api.getCourses = async () => { courses++; return { data: [] }; };
  await page.button('إعادة تحميل قائمة الطلاب').props.onClick(); await page.flush();
  assert.match(page.html(), /Student A/);
  assert.equal(courses, 0);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

it('rejects a retained page retry after switching the selected course', async t => {
  const page = await host('TEACHER', 'org-a', { getCourseGradebook: async () => { throw new Error('read failed'); } });
  t.after(page.dispose);
  const retry = page.button('إعادة المحاولة');
  let reads = 0;
  page.api.getCourseGradebook = async (id: string) => { reads++; return { data: { course: { id, title: id }, students: [], assessments: [] } }; };
  await courseSelect(page).props.onChange({ target: { value: 'course-b' } }); await page.flush();
  const before = reads;
  await retry.props.onClick(); await page.flush();
  assert.equal(reads, before);
  assert.equal(courseSelect(page).props.value, 'course-b');
});

it('rejects a retained roster retry after the grading modal was closed', async t => {
  const page = await host(); t.after(page.dispose);
  page.api.getAssessmentGrades = async () => { throw new Error('read failed'); };
  await page.button('Quiz A').props.onClick(); await page.flush();
  const retry = page.button('إعادة تحميل قائمة الطلاب');
  const close = page.controls().find(node => node.type === 'button' && node.props.children === 'إغلاق');
  assert.ok(close); close.props.onClick(); await page.flush();
  let reads = 0;
  page.api.getAssessmentGrades = async () => { reads++; return { data: {} }; };
  await retry.props.onClick(); await page.flush();
  assert.equal(reads, 0);
  assert.ok(!page.controls().some(node => node.type === 'button' && node.props.children === 'إغلاق'));
});

it('starts only one student retry for repeated clicks before rerender', async t => {
  const page = await host('STUDENT', 'org-a', { getMyGrades: async () => { throw new Error('read failed'); } });
  t.after(page.dispose);
  const retry = page.button('إعادة المحاولة');
  const pending = deferred<any>(); let reads = 0;
  page.api.getMyGrades = () => { reads++; return pending.promise; };
  const first = retry.props.onClick(); const second = retry.props.onClick();
  pending.resolve({ data: { overallGpaPercent: 90, letterGrade: 'A', courses: [] } });
  await Promise.all([first, second]); await page.flush();
  assert.equal(reads, 1);
});

it('does not let page retry invalidate an active grade save or discard its input', async t => {
  const page = await host('TEACHER', 'org-a', { getCourseGradebook: async () => { throw new Error('read failed'); } });
  t.after(page.dispose);
  const retry = page.button('إعادة المحاولة');
  await editGrade(page, '14');
  const pending = deferred<any>(); let reads = 0;
  page.api.recordAssessmentGradesBatch = () => pending.promise;
  page.api.getCourseGradebook = async () => { reads++; return { data: { course: {}, students: [], assessments: [] } }; };
  const save = page.button('اعتماد وحفظ الدرجات').props.onClick();
  await retry.props.onClick(); await page.flush();
  assert.equal(reads, 0);
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'number')?.props.value, '14');
  pending.resolve({ data: {} }); await save; await page.flush();
  assert.match(page.html(), /تم حفظ الدرجات بنجاح/);
  assert.doesNotMatch(page.html(), /جاري الحفظ/);
});

it('ignores pending student retry results after the page unmounts', async t => {
  const page = await host('STUDENT', 'org-a', { getMyGrades: async () => { throw new Error('read failed'); } });
  t.after(page.dispose);
  const pending = deferred<any>();
  page.api.getMyGrades = () => pending.promise;
  const retry = page.button('إعادة المحاولة').props.onClick();
  page.dispose();
  pending.resolve({ data: { overallGpaPercent: 95, letterGrade: 'A', courses: [] } });
  await retry;
  assert.equal(page.updatesAfterDispose(), 0);
});

for (const completionOrder of ['matrix-first', 'assessments-first']) {
  it('preserves the remaining read error when only one resource recovers: ' + completionOrder, async t => {
    const page = await host('TEACHER', 'org-a', {
      getCourseGradebook: async () => { throw new Error('PRIVATE_MATRIX'); },
      getAssessments: async () => { throw new Error('PRIVATE_ASSESSMENTS'); },
    });
    t.after(page.dispose);
    const matrix = deferred<any>(); const assessments = deferred<any>();
    page.api.getCourseGradebook = () => matrix.promise;
    page.api.getAssessments = () => assessments.promise;
    const retry = page.button('إعادة المحاولة').props.onClick();
    const matrixData = { data: { course: { title: 'Recovered matrix' }, students: [], assessments: [], classAveragePercentage: 70 } };
    if (completionOrder === 'matrix-first') {
      matrix.resolve(matrixData); await page.flush();
      assessments.reject(new Error('PRIVATE_REMAINING'));
    } else {
      assessments.reject(new Error('PRIVATE_REMAINING')); await page.flush();
      matrix.resolve(matrixData);
    }
    await retry; await page.flush();
    assert.ok(page.controls().some(node => node.props.role === 'alert'));
    assert.doesNotMatch(page.html(), /PRIVATE_MATRIX|PRIVATE_ASSESSMENTS|PRIVATE_REMAINING/);
    page.api.getAssessments = async () => ({ data: [] });
    await page.button('إعادة المحاولة').props.onClick(); await page.flush();
    assert.ok(!page.controls().some(node => node.props.role === 'alert'));
    assert.match(page.html(), /Recovered matrix/);
  });
}

it('recovers read failures after a successful grade save without replaying the write', async t => {
  const page = await host(); t.after(page.dispose);
  await editGrade(page, '17');
  let writes = 0;
  page.api.recordAssessmentGradesBatch = async () => { writes++; return { data: {} }; };
  page.api.getCourseGradebook = async () => { throw new Error('PRIVATE_REFRESH'); };
  await page.button('اعتماد وحفظ الدرجات').props.onClick(); await page.flush();
  assert.match(page.html(), /تم حفظ الدرجات بنجاح/);
  assert.doesNotMatch(page.html(), /PRIVATE_REFRESH/);
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'number')?.props.value, '17');
  const close = page.controls().find(node => node.type === 'button' && node.props.children === 'إغلاق');
  assert.ok(close); close.props.onClick(); await page.flush();
  page.api.getCourseGradebook = async () => ({ data: { course: { title: 'Fresh saved grades' }, students: [], assessments: [] } });
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.equal(writes, 1);
  assert.match(page.html(), /Fresh saved grades/);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

it('ignores a retained page retry while an unsaved creation draft is open', async t => {
  const page = await host('TEACHER', 'org-a', { getCourseGradebook: async () => { throw new Error('read failed'); } });
  t.after(page.dispose);
  const retry = page.button('إعادة المحاولة');
  await createForm(page);
  let reads = 0;
  page.api.getCourseGradebook = async () => { reads++; return { data: {} }; };
  await retry.props.onClick(); await page.flush();
  assert.equal(reads, 0);
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.placeholder?.startsWith('مثال:'))?.props.value, 'New Quiz');
});


for (const field of ['membershipId', 'type', 'role']) {
  it('reloads parent grades when active context ' + field + ' changes in the same school', async t => {
    const page = await host('PARENT', 'org-a', {
      getParentStudentLinks: async () => ({ data: linkedChildren }),
      getMyGrades: async (id: string) => ({ data: parentTranscript(id) }),
    });
    t.after(page.dispose);
    assert.match(page.html(), /Feedback for child-a/);
    const nextLinks = deferred<any>();
    page.api.getParentStudentLinks = () => nextLinks.promise;
    page.auth.activeContext = { organizationId: 'org-a', [field]: 'changed-context-value' };
    await page.flush();
    assert.doesNotMatch(page.html(), /Feedback for child-a|Course for child-a|Child Alpha/);
    nextLinks.resolve({ data: [linkedChildren[1]] });
    await page.flush();
    assert.match(page.html(), /Feedback for child-b/);
  });
}

it('ignores a late parent transcript from the previous membership', async t => {
  const oldGrades = deferred<any>();
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: linkedChildren }),
    getMyGrades: () => oldGrades.promise,
  });
  t.after(page.dispose);
  page.api.getParentStudentLinks = async () => ({ data: [linkedChildren[1]] });
  page.api.getMyGrades = async (id: string) => ({ data: parentTranscript(id) });
  page.auth.activeContext = { organizationId: 'org-a', membershipId: 'membership-b' };
  await page.flush();
  oldGrades.resolve({ data: parentTranscript('child-a') });
  await page.flush();
  assert.match(page.html(), /Feedback for child-b/);
  assert.doesNotMatch(page.html(), /Feedback for child-a|Course for child-a/);
});

for (const invalidData of [undefined, null, { links: [] }]) {
  it('shows a retryable parent-link error for invalid data ' + JSON.stringify(invalidData), async t => {
    const reads: string[] = [];
    const page = await host('PARENT', 'org-a', {
      getParentStudentLinks: async () => ({ data: invalidData }),
      getMyGrades: async (id: string) => { reads.push(id); return { data: parentTranscript(id) }; },
    }, { initialStudentId: 'child-b' });
    t.after(page.dispose);
    assert.equal(reads.length, 0);
    assert.match(page.html(), /تعذر تحميل كشف الدرجات/);
    assert.doesNotMatch(page.html(), /لا يوجد أبناء مرتبطون|الطالب المطلوب غير مرتبط/);
    page.api.getParentStudentLinks = async () => ({ data: linkedChildren });
    await page.button('إعادة المحاولة').props.onClick();
    await page.flush();
    assert.deepEqual(reads, ['child-b']);
    assert.match(page.html(), /Feedback for child-b/);
    assert.doesNotMatch(page.html(), /Feedback for child-a/);
  });
}

it('shows a truthful empty parent-link list without an error or transcript request', async t => {
  let reads = 0;
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: [] }),
    getMyGrades: async () => { reads++; return { data: parentTranscript('child-a') }; },
  });
  t.after(page.dispose);
  assert.equal(reads, 0);
  assert.match(page.html(), /لا يوجد أبناء مرتبطون/);
  assert.doesNotMatch(page.html(), /تعذر تحميل كشف الدرجات|Feedback for child-a/);
});
