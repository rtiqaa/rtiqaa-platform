import type { platformApi } from '../src/platform/services/api.ts';
import { promiseResult } from './helpers/promiseResult.ts';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { statelessChild } from './helpers/statelessChild.ts';
import type { LibraryResource } from '../src/platform/types.ts';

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
    return [element, ...elements(statelessChild(element, ['LibraryFilters', 'LibraryResourcePreview']))];
  });
}

const host = async (
  role = 'TEACHER',
  organizationId = 'org-a',
  apiOverrides: Record<string, any> = {},
  routeOptions: { initialResourceId?: string; followNavigation?: boolean } = {},
) => {
  let navigatedResourceId = routeOptions.initialResourceId;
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
  const navigation: string[] = [];
  const api: any = {
    getCourses: () => promiseResult(() => (({ data: [{ id: 'course-a', title: 'Course A', termId: 'term-a' }, { id: 'course-b', title: 'Course B', termId: 'term-b' }] }))),
    getSubjects: () => promiseResult(() => (({ data: [] }))),
    getGradeLevels: () => promiseResult(() => (({ data: [] }))),
    getTerms: () => promiseResult(() => (({ data: [{ id: 'term-a', name: 'Term A' }, { id: 'term-b', name: 'Term B' }] }))),
    getLessons: (courseId: string) => promiseResult(() => (({ data: [
      { id: courseId === 'course-a' ? 'lesson-a' : 'lesson-b', courseId, unitId: courseId === 'course-a' ? 'unit-a' : 'unit-b', title: `Lesson ${courseId}` },
    ] }))),
    getLibraryStats: () => promiseResult(() => (({ stats: { totalResources: 0, totalViews: 0, totalDownloads: 0, totalCompletions: 0 } }))),
    getLibraryResources: () => promiseResult(() => (({ resources: [] }))),
    getLibraryUnits: () => promiseResult(() => (({ units: [
      { id: 'unit-a', courseId: 'course-a', title: 'Unit A' },
      { id: 'unit-b', courseId: 'course-b', title: 'Unit B' },
    ] }))),
    getUnitsByCourse: (id: string) => promiseResult(() => (({ units: [{ id: id === 'course-a' ? 'unit-a' : 'unit-b', courseId: id, title: id === 'course-a' ? 'Unit A' : 'Unit B' }] }))),
    ...apiOverrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/DigitalLibraryPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'library-read-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^library-read-boundary$/ }, () => ({ path: 'library-read-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('DigitalLibraryPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('library-read-boundary').auth;"
          : args.path === 'api'
          ? "export const platformApi = require('library-read-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('library-read-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { DigitalLibraryPage: (props: any) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'library-read-boundary' ? { api, hooks, auth } : nativeRequire(name), module, module.exports,
  );
  const previousAlert = globalThis.alert;
  globalThis.alert = (() => undefined) as typeof globalThis.alert;
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 10; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.DigitalLibraryPage({
        initialResourceId: navigatedResourceId,
        onNavigate: (page: string, detail?: { subPage?: string; id?: string }) => {
          navigation.push(page);
          if (routeOptions.followNavigation) navigatedResourceId = detail?.subPage === 'resource' ? detail.id : undefined;
        },
      });
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Library hooks did not settle');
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
  return { api, auth, navigation, render, controls, html, flush, button, dispose, updatesAfterDispose: () => updatesAfterDispose };
};

function selectWith(page: Awaited<ReturnType<typeof host>>, optionText: string) {
  const control = page.controls().find(node => node.type === 'select' && renderToStaticMarkup(node).includes(optionText));
  assert.ok(control, 'select must exist: ' + optionText);
  return control;
}
it('loads explore units for the selected course and resets the unit when course changes', async t => {
  const page = await host(); t.after(page.dispose);
  selectWith(page, 'جميع المقررات الدراسية').props.onChange({target:{value:'course-a'}});
  await page.flush();
  const units = selectWith(page, 'جميع الوحدات والفصول');
  assert.match(renderToStaticMarkup(units), /Unit A/);
  assert.doesNotMatch(renderToStaticMarkup(units), /Unit B/);
  units.props.onChange({target:{value:'unit-a'}});
  await page.flush();
  selectWith(page, 'جميع المقررات الدراسية').props.onChange({target:{value:'course-b'}});
  await page.flush();
  assert.equal(selectWith(page, 'جميع الوحدات والفصول').props.value, 'ALL');
});
it('navigates from a curriculum unit to its filtered resources and lessons', async t => {
  const requests: Record<string, unknown>[] = [];
  const page = await host('TEACHER', 'org-a', {
    getLibraryResources: (filter: Record<string, unknown>) => promiseResult(() => {
      requests.push({ ...filter });
      return { resources: [] };
    }),
  });
  t.after(page.dispose);

  page.button('الوحدات الدراسية والفصول').props.onClick();
  await page.flush();
  page.button('استكشاف موارد الوحدة').props.onClick();
  await page.flush();

  assert.equal(selectWith(page, 'جميع المقررات الدراسية').props.value, 'course-a');
  assert.equal(selectWith(page, 'جميع الوحدات والفصول').props.value, 'unit-a');
  assert.deepEqual(requests.at(-1), { termId: 'term-a', courseId: 'course-a', unitId: 'unit-a' });
  assert.match(renderToStaticMarkup(selectWith(page, 'جميع الدروس')), /Lesson course-a/);

  selectWith(page, 'جميع الدروس').props.onChange({ target: { value: 'lesson-a' } });
  await page.flush();
  assert.deepEqual(requests.at(-1), {
    termId: 'term-a',
    courseId: 'course-a',
    unitId: 'unit-a',
    lessonId: 'lesson-a',
  });
});
it('does not show a late lesson-load failure for a different selected course', async t => {
  const courseA = deferred<{ data: Array<{ id: string; courseId: string; unitId: string; title: string }> }>();
  const page = await host('TEACHER', 'org-a', {
    getLessons: (courseId: string) => courseId === 'course-a'
      ? courseA.promise
      : Promise.resolve({ data: [{ id: 'lesson-b', courseId, unitId: 'unit-b', title: 'Lesson B' }] }),
  });
  t.after(page.dispose);

  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'course-a' } });
  await page.flush();
  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'course-b' } });
  await page.flush();
  courseA.reject(new Error('synthetic stale lesson request failure'));
  await page.flush();

  assert.equal(selectWith(page, 'جميع المقررات الدراسية').props.value, 'course-b');
  assert.doesNotMatch(page.html(), /تعذر تحميل دروس هذا المقرر/);
});
it('ignores a stale lesson failure when a newer request for that course succeeded', async t => {
  const firstCourseARequest = deferred<{ data: Array<{ id: string; courseId: string; unitId: string; title: string }> }>();
  let courseARequests = 0;
  const page = await host('TEACHER', 'org-a', {
    getLessons: (courseId: string) => {
      if (courseId !== 'course-a') {
        return Promise.resolve({ data: [{ id: 'lesson-b', courseId, unitId: 'unit-b', title: 'Lesson B' }] });
      }
      courseARequests++;
      return courseARequests === 1
        ? firstCourseARequest.promise
        : Promise.resolve({ data: [{ id: 'lesson-a', courseId, unitId: 'unit-a', title: 'Lesson A' }] });
    },
  });
  t.after(page.dispose);

  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'course-a' } });
  await page.flush();
  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'course-b' } });
  await page.flush();
  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'course-a' } });
  await page.flush();
  firstCourseARequest.reject(new Error('synthetic stale lesson request failure'));
  await page.flush();

  assert.equal(selectWith(page, 'جميع المقررات الدراسية').props.value, 'course-a');
  assert.match(renderToStaticMarkup(selectWith(page, 'جميع الدروس')), /Lesson A/);
  assert.doesNotMatch(page.html(), /تعذر تحميل دروس هذا المقرر/);
});
it('offers a filter for every resource type supported by the library API', async t => {
  const page = await host(); t.after(page.dispose);
  assert.match(page.html(), /صور/);
  assert.match(page.html(), /صوت/);
  assert.match(page.html(), /روابط خارجية/);
});
it('combines search and every explore filter in the request and clears course-dependent unit selection', async t => {
  const requests: Record<string, unknown>[] = [];
  const page = await host('TEACHER', 'org-a', {
    getSubjects: () => promiseResult(() => (({ data: [{ id: 'subject-a', name: 'Subject A' }] }))),
    getGradeLevels: () => promiseResult(() => (({ data: [{ id: 'grade-a', name: 'Grade A' }] }))),
    getTerms: () => promiseResult(() => (({ data: [{ id: 'term-a', name: 'Term A' }] }))),
    getLessons: (courseId: string) => promiseResult(() => (({ data: [
      { id: 'lesson-a', courseId, unitId: 'unit-a', title: 'Lesson A' },
    ] }))),
    getLibraryResources: (filter: Record<string, unknown>) => promiseResult(() => {
      requests.push({ ...filter }); return { resources: [] };
    }),
  });
  t.after(page.dispose);
  assert.deepEqual(requests.at(-1), {});
  page.button('مستندات').props.onClick(); await page.flush();
  selectWith(page, 'جميع الفصول الدراسية').props.onChange({ target: { value: 'term-a' } }); await page.flush();
  assert.match(renderToStaticMarkup(selectWith(page, 'جميع المقررات الدراسية')), /Course A/);
  assert.doesNotMatch(renderToStaticMarkup(selectWith(page, 'جميع المقررات الدراسية')), /Course B/);
  selectWith(page, 'جميع المواد والمباحث').props.onChange({ target: { value: 'subject-a' } }); await page.flush();
  selectWith(page, 'جميع المراحل والصفوف').props.onChange({ target: { value: 'grade-a' } }); await page.flush();
  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'course-a' } }); await page.flush();
  selectWith(page, 'جميع الوحدات والفصول').props.onChange({ target: { value: 'unit-a' } }); await page.flush();
  selectWith(page, 'جميع الدروس').props.onChange({ target: { value: 'lesson-a' } }); await page.flush();
  const search = () => {
    const control = page.controls().find(node => node.type === 'input' && String(node.props.placeholder).startsWith('ابحث'));
    assert.ok(control, 'search input must exist');
    return control;
  };
  search().props.onChange({ target: { value: '  synthetic algebra  ' } }); await page.flush();
  assert.deepEqual(requests.at(-1), {
    resourceType: 'DOCUMENT', termId: 'term-a', subjectId: 'subject-a', gradeLevelId: 'grade-a',
    courseId: 'course-a', unitId: 'unit-a', lessonId: 'lesson-a', search: 'synthetic algebra',
  });
  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'ALL' } }); await page.flush();
  page.button('الكل').props.onClick(); await page.flush();
  selectWith(page, 'جميع المواد والمباحث').props.onChange({ target: { value: 'ALL' } }); await page.flush();
  selectWith(page, 'جميع المراحل والصفوف').props.onChange({ target: { value: 'ALL' } }); await page.flush();
  selectWith(page, 'جميع الفصول الدراسية').props.onChange({ target: { value: 'ALL' } }); await page.flush();
  search().props.onChange({ target: { value: '   ' } }); await page.flush();
  assert.deepEqual(requests.at(-1), {});
  assert.equal(selectWith(page, 'جميع الوحدات والفصول').props.value, 'ALL');
  assert.equal(selectWith(page, 'جميع الدروس').props.value, 'ALL');
});
it('resource editor only offers units belonging to its selected course', async t => {
  const page = await host(); t.after(page.dispose);
  page.button('الوحدات الدراسية والفصول').props.onClick(); await page.flush();
  page.button('رفع / إضافة مورد تعليمي').props.onClick(); await page.flush();
  selectWith(page, 'اختياري: عام على مستوى المدرسة').props.onChange({target:{value:'course-a'}});
  await page.flush();
  const units = selectWith(page, 'اختياري: بدون وحدة محددة');
  assert.match(renderToStaticMarkup(units), /Unit A/);
  assert.doesNotMatch(renderToStaticMarkup(units), /Unit B/);
  units.props.onChange({target:{value:'unit-a'}});
  await page.flush();
  const lessons = selectWith(page, 'اختياري: بدون درس محدد');
  assert.match(renderToStaticMarkup(lessons), /Lesson course-a/);
  assert.doesNotMatch(renderToStaticMarkup(lessons), /Lesson course-b/);
});
it('submits course, unit, and lesson associations when creating a resource', async t => {
  let submitted: Record<string, unknown> | undefined;
  const page = await host('TEACHER', 'org-a', {
    createLibraryResource: (payload: Record<string, unknown>) => promiseResult(() => {
      submitted = payload;
      return { resource: { id: 'resource-created' } };
    }),
  });
  t.after(page.dispose);
  page.button('رفع / إضافة مورد تعليمي').props.onClick();
  await page.flush();

  const title = page.controls().find((node) =>
    node.type === 'input' && String(node.props.placeholder).startsWith('مثال:'),
  );
  assert.ok(title, 'resource title input must exist');
  title.props.onChange({ target: { value: 'Lesson resource' } });
  selectWith(page, 'اختياري: عام على مستوى المدرسة').props.onChange({ target: { value: 'course-a' } });
  await page.flush();
  selectWith(page, 'اختياري: بدون وحدة محددة').props.onChange({ target: { value: 'unit-a' } });
  await page.flush();
  selectWith(page, 'اختياري: بدون درس محدد').props.onChange({ target: { value: 'lesson-a' } });
  await page.flush();

  const form = page.controls().find((node) => node.type === 'form');
  assert.ok(form, 'resource editor form must exist');
  await form.props.onSubmit({ preventDefault: () => undefined });
  await page.flush();
  assert.deepEqual(
    { courseId: submitted?.courseId, unitId: submitted?.unitId, lessonId: submitted?.lessonId },
    { courseId: 'course-a', unitId: 'unit-a', lessonId: 'lesson-a' },
  );
});
it('shows validation and save failures in the resource editor', async t => {
  const page = await host('TEACHER', 'org-a', {
    createLibraryResource: () => Promise.reject(new Error('synthetic save failure')),
  });
  t.after(page.dispose);
  page.button('رفع / إضافة مورد تعليمي').props.onClick();
  await page.flush();
  const form = page.controls().find((node) => node.type === 'form');
  assert.ok(form, 'resource editor form must exist');
  await form.props.onSubmit({ preventDefault: () => undefined });
  await page.flush();
  assert.match(page.html(), /يرجى ملء الحقول الإلزامية/);

  const title = page.controls().find((node) =>
    node.type === 'input' && String(node.props.placeholder).startsWith('مثال:'),
  );
  assert.ok(title, 'resource title input must exist');
  title.props.onChange({ target: { value: 'Synthetic resource' } });
  await page.flush();
  const retryForm = page.controls().find((node) => node.type === 'form');
  assert.ok(retryForm, 'resource editor form must remain open');
  await retryForm.props.onSubmit({ preventDefault: () => undefined });
  await page.flush();
  assert.match(page.html(), /تعذر حفظ المورد: synthetic save failure/);
});
it('loads and submits existing lesson associations when editing a resource', async t => {
  const existingResource: LibraryResource = {
    id: 'resource-a',
    organizationId: 'org-a',
    title: 'Existing lesson resource',
    resourceType: 'DOCUMENT',
    format: 'pdf',
    courseId: 'course-a',
    unitId: 'unit-a',
    lessonId: 'lesson-a',
    uploadedBy: 'user-a',
    visibility: 'PRIVATE',
    status: 'DRAFT',
    tags: [],
    viewCount: 0,
    downloadCount: 0,
    completionCount: 0,
    aiSearchable: false,
    createdAt: '2026-11-16T00:00:00.000Z',
    updatedAt: '2026-11-16T00:00:00.000Z',
  };
  let submitted: Record<string, unknown> | undefined;
  const page = await host('TEACHER', 'org-a', {
    getLibraryResources: () => promiseResult(() => ({ resources: [existingResource] })),
    updateLibraryResource: (_id: string, payload: Record<string, unknown>) => promiseResult(() => {
      submitted = payload;
      return { resource: { ...existingResource, ...payload }, cleanupWarning: 'تعذر تنظيف الملف التجريبي' };
    }),
  });
  t.after(page.dispose);

  const edit = page.controls().find((node) => node.type === 'button' && node.props.title === 'تعديل المورد');
  assert.ok(edit, 'resource edit action must exist');
  edit.props.onClick();
  await page.flush();
  assert.equal(selectWith(page, 'اختياري: عام على مستوى المدرسة').props.value, 'course-a');
  assert.equal(selectWith(page, 'اختياري: بدون وحدة محددة').props.value, 'unit-a');
  assert.equal(selectWith(page, 'اختياري: بدون درس محدد').props.value, 'lesson-a');

  const form = page.controls().find((node) => node.type === 'form');
  assert.ok(form, 'resource editor form must exist');
  await form.props.onSubmit({ preventDefault: () => undefined });
  await page.flush();
  assert.deepEqual(
    { courseId: submitted?.courseId, unitId: submitted?.unitId, lessonId: submitted?.lessonId },
    { courseId: 'course-a', unitId: 'unit-a', lessonId: 'lesson-a' },
  );
  assert.match(page.html(), /تم تحديث بيانات المورد التعليمي بنجاح/);
  assert.match(page.html(), /تعذر تنظيف الملف التجريبي/);
});
it('retries failed per-course unit and lesson loads from the filters', async t => {
  let unitRequests = 0;
  let lessonRequests = 0;
  const page = await host('TEACHER', 'org-a', {
    getUnitsByCourse: (courseId: string) => {
      unitRequests++;
      return unitRequests === 1
        ? Promise.reject(new Error('synthetic unit load failure'))
        : Promise.resolve({ units: [{ id: 'unit-a', courseId, title: 'Unit A' }] });
    },
    getLessons: (courseId: string) => {
      lessonRequests++;
      return lessonRequests === 1
        ? Promise.reject(new Error('synthetic lesson load failure'))
        : Promise.resolve({ data: [{ id: 'lesson-a', courseId, unitId: 'unit-a', title: 'Lesson A' }] });
    },
  });
  t.after(page.dispose);

  selectWith(page, 'جميع المقررات الدراسية').props.onChange({ target: { value: 'course-a' } });
  await page.flush();
  const retries = () => page.controls().filter((node) =>
    node.type === 'button' && renderToStaticMarkup(node).includes('إعادة المحاولة'),
  );
  assert.equal(retries().length, 2);

  retries()[0].props.onClick();
  await page.flush();
  assert.match(renderToStaticMarkup(selectWith(page, 'جميع الوحدات والفصول')), /Unit A/);
  assert.equal(retries().length, 1);
  retries()[0].props.onClick();
  await page.flush();
  assert.match(renderToStaticMarkup(selectWith(page, 'جميع الدروس')), /Lesson A/);
  assert.equal(retries().length, 0);
});
it('retries failed academic metadata loading', async t => {
  let requests = 0;
  const page = await host('TEACHER', 'org-a', {
    getTerms: () => {
      requests++;
      return requests === 1
        ? Promise.reject(new Error('synthetic term load failure'))
        : promiseResult(() => ({ data: [{ id: 'term-a', name: 'Term A' }] }));
    },
  });
  t.after(page.dispose);

  assert.match(page.html(), /تعذر تحميل بيانات الفصول الدراسية/);
  await page.button('إعادة المحاولة').props.onClick();
  await page.flush();
  assert.equal(requests, 2);
  assert.doesNotMatch(page.html(), /تعذر تحميل بيانات الفصول الدراسية/);
  assert.match(renderToStaticMarkup(selectWith(page, 'جميع الفصول الدراسية')), /Term A/);
});
it('retries failed unit loading while editing a resource', async t => {
  let unitRequests = 0;
  const page = await host('TEACHER', 'org-a', {
    getUnitsByCourse: (courseId: string) => {
      unitRequests++;
      return unitRequests === 1
        ? Promise.reject(new Error('synthetic editor unit load failure'))
        : Promise.resolve({ units: [{ id: 'unit-a', courseId, title: 'Unit A' }] });
    },
  });
  t.after(page.dispose);
  page.button('رفع / إضافة مورد تعليمي').props.onClick();
  await page.flush();
  selectWith(page, 'اختياري: عام على مستوى المدرسة').props.onChange({ target: { value: 'course-a' } });
  await page.flush();
  assert.match(page.html(), /تعذر تحميل وحدات هذا المقرر/);
  await page.button('إعادة المحاولة').props.onClick();
  await page.flush();
  assert.match(renderToStaticMarkup(selectWith(page, 'اختياري: بدون وحدة محددة')), /Unit A/);
  assert.doesNotMatch(page.html(), /تعذر تحميل وحدات هذا المقرر/);
});
it('does not present a zero resource count while loading or after a failed request', async t => {
  const resources = deferred<{ resources: LibraryResource[] }>();
  const page = await host('TEACHER', 'org-a', { getLibraryResources: () => resources.promise });
  t.after(page.dispose);
  assert.match(page.html(), /استكشاف المكتبة والأصول \(…\)/u);
  assert.doesNotMatch(page.html(), /استكشاف المكتبة والأصول \(0\)/u);
  page.button('الوحدات الدراسية والفصول').props.onClick();
  await page.flush();
  assert.match(page.html(), /… أصول مطابقة/u);
  assert.doesNotMatch(page.html(), /0 أصول مطابقة/u);
  resources.reject(new Error('synthetic resource request failure'));
  await page.flush();
  assert.match(page.html(), /— أصول مطابقة/u);
  assert.doesNotMatch(page.html(), /0 أصول مطابقة/u);
  page.button('استكشاف المكتبة والأصول').props.onClick();
  await page.flush();
  assert.match(page.html(), /تعذر تحميل موارد المكتبة/);
  assert.match(page.html(), /استكشاف المكتبة والأصول \(—\)/u);
  assert.doesNotMatch(page.html(), /استكشاف المكتبة والأصول \(0\)/u);
});
it('an older search failure cannot replace the latest successful result', async t => {
  const old = deferred<{ resources: LibraryResource[] }>();
  const page = await host('TEACHER', 'org-a', {
    getLibraryResources: (filter: Parameters<typeof platformApi.getLibraryResources>[0]) => filter?.search === 'old' ? old.promise : Promise.resolve({ resources: [] }),
  });
  t.after(page.dispose);
  const search = () => {
    const control = page.controls().find(node => node.type === 'input' && String(node.props.placeholder).startsWith('ابحث'));
    assert.ok(control, 'search input must exist');
    return control;
  };
  search().props.onChange({target:{value:'old'}}); await page.flush();
  search().props.onChange({target:{value:'new'}}); await page.flush();
  old.reject(new Error('stale failure')); await page.flush();
  assert.doesNotMatch(page.html(), /تعذر تحميل موارد المكتبة/);
  assert.match(page.html(), /لا توجد موارد تعليمية مطابقة/);
});
it('keeps student view read-only without calling staff analytics and supports teacher publish toggle', async t => {
  let statsCalledForStudent = 0;
  const studentPage = await host('STUDENT', 'org-a', {
    getLibraryStats: () => promiseResult(() => { statsCalledForStudent++; return { stats: { totalResources: 0, totalViews: 0, totalDownloads: 0, totalCompletions: 0 } }; }),
    getLibraryResources: () => promiseResult(() => (({
      resources: [{
        id: 'res-1',
        organizationId: 'org-a',
        title: 'ملخص الجبر للطالب',
        resourceType: 'DOCUMENT',
        format: 'pdf',
        storageObjectId: 'file-1',
        uploadedBy: 'teacher-a',
        visibility: 'COURSE_STUDENTS',
        status: 'PUBLISHED',
        tags: ['جبر'],
        viewCount: 3,
        downloadCount: 1,
        completionCount: 0,
      }],
    }))),
  });
  t.after(studentPage.dispose);
  assert.equal(statsCalledForStudent, 0);
  assert.doesNotMatch(studentPage.html(), /رفع \/ إضافة مورد تعليمي/);
  assert.doesNotMatch(studentPage.html(), /تحليلات التعلم والمكتبة/);
  assert.match(studentPage.html(), /ملخص الجبر للطالب/);
  assert.match(studentPage.html(), /تنزيل/);

  let updatedStatus = '';
  const teacherPage = await host('TEACHER', 'org-a', {
    getLibraryResources: (filter: Parameters<typeof platformApi.getLibraryResources>[0]) => promiseResult(() => (({
      resources: filter?.mine ? [{
        id: 'res-own',
        organizationId: 'org-a',
        title: 'مورد المعلم الخاص',
        resourceType: 'DOCUMENT',
        format: 'pdf',
        uploadedBy: 'user-a',
        visibility: 'COURSE_STUDENTS',
        status: 'DRAFT',
        tags: [],
        viewCount: 0,
        downloadCount: 0,
        completionCount: 0,
      }] : [],
    }))),
    updateLibraryResource: (_id: string, payload: Pick<LibraryResource, 'status'>) => promiseResult(() => {
      updatedStatus = payload.status;
      return { resource: { id: 'res-own', title: 'مورد المعلم الخاص', status: payload.status, format: 'pdf', tags: [] } };
    }),
  });
  t.after(teacherPage.dispose);
  teacherPage.button('مواردي المرفوعة').props.onClick();
  await teacherPage.flush();
  teacherPage.button('نشر').props.onClick();
  await teacherPage.flush();
  assert.equal(updatedStatus, 'PUBLISHED');
  assert.match(teacherPage.html(), /تم نشر المورد التعليمي بنجاح/);
});

const previewFixture: LibraryResource = {
  id: 'preview-a', organizationId: 'org-a', title: 'Synthetic preview', resourceType: 'VIDEO',
  format: 'mp4', externalUrl: 'https://www.youtube.com/watch?v=synthetic', storageObjectId: 'object-a',
  description: 'Synthetic description', aiSummary: 'Synthetic summary', authorName: 'Fixture Author',
  uploadedBy: 'teacher-a', visibility: 'COURSE_STUDENTS', status: 'PUBLISHED', tags: [],
  viewCount: 3, downloadCount: 1, completionCount: 0, aiSearchable: false,
  createdAt: '2026-11-05T00:00:00Z', updatedAt: '2026-11-05T00:00:00Z',
};

it('records one view for navigation-backed preview and one for direct resource links', async t => {
  let views = 0;
  const api = {
    getLibraryResources: () => promiseResult(() => ({ resources: [previewFixture] })),
    getLibraryResource: () => promiseResult(() => ({ resource: previewFixture })),
    recordResourceActivity: (_id: string, action: string) => promiseResult(() => {
      if (action === 'VIEWED') views++;
      return { resource: previewFixture };
    }),
  };
  const navigated = await host('STUDENT', 'org-a', api, { followNavigation: true });
  t.after(navigated.dispose);
  navigated.button('معاينة').props.onClick();
  await navigated.flush();
  assert.equal(views, 1, 'a routed preview must not double-count VIEWED');

  const linked = await host('STUDENT', 'org-a', api, { initialResourceId: previewFixture.id });
  t.after(linked.dispose);
  await linked.flush();
  assert.equal(views, 2, 'directly linked preview must still record exactly one view');
});

it('preview preserves media, metadata, completion, secure download and the two existing close behaviors', async t => {
  const actions: string[] = [];
  const downloads: string[][] = [];
  const opened: unknown[][] = [];
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    open: (...args: unknown[]) => { opened.push(args); },
  } });
  t.after(() => {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const page = await host('STUDENT', 'org-a', {
    getLibraryResources: () => promiseResult(() => (({ resources: [previewFixture] }))),
    recordResourceActivity: (id: string, action: string) => promiseResult(() => {
      assert.equal(id, 'preview-a'); actions.push(action); return { resource: previewFixture };
    }),
    getStorageDownloadUrl: (...args: string[]) => promiseResult(() => {
      downloads.push(args); return { success: true, data: { downloadUrl: 'https://files.example.test/signed-synthetic' } };
    }),
  });
  t.after(page.dispose);
  page.button('معاينة').props.onClick(); await page.flush();
  assert.equal(page.controls().find(node => node.type === 'iframe')?.props.src, 'https://www.youtube.com/embed/synthetic');
  const videoSandbox = page.controls().find(node => node.type === 'iframe')?.props.sandbox;
  assert.ok(typeof videoSandbox === 'string', 'embedded video must be sandboxed');
  assert.deepEqual(videoSandbox.split(' ').sort(), ['allow-presentation', 'allow-scripts']);
  for (const text of ['Synthetic description', 'Synthetic summary', 'Fixture Author', '3 مشاهدة']) assert.ok(page.html().includes(text));
  assert.deepEqual(actions, ['VIEWED']);
  assert.deepEqual(page.navigation, ['library']);
  await page.button('تسجيل إتمام الدراسة / النشاط').props.onClick(); await page.flush();
  await page.button('فتح الملف / تنزيله').props.onClick(); await page.flush();
  assert.deepEqual(downloads, [['object-a', 'Synthetic preview']]);
  assert.deepEqual(opened, [['https://files.example.test/signed-synthetic', '_blank', 'noopener,noreferrer']]);
  const link = page.controls().find(node => node.type === 'a' && node.props.href === previewFixture.externalUrl);
  assert.ok(link); assert.equal(link.props.target, '_blank'); assert.equal(link.props.rel, 'noreferrer');
  await link.props.onClick(); await page.flush();
  assert.deepEqual(actions, ['VIEWED', 'COMPLETED', 'DOWNLOADED', 'DOWNLOADED']);
  page.button('إغلاق').props.onClick(); await page.flush();
  assert.equal(page.controls().filter(node => node.type === 'iframe').length, 0);
  assert.deepEqual(page.navigation, ['library'], 'the existing footer close does not navigate');
  page.button('معاينة').props.onClick(); await page.flush();
  const modal = page.controls().find(node => node.props.title === 'Synthetic preview' && node.props.isOpen === true);
  assert.ok(modal); modal.props.onClose(); await page.flush();
  assert.deepEqual(page.navigation, ['library', 'library', 'library'], 'the existing modal close navigates back');
});

for (const resourceType of ['DOCUMENT', 'INTERACTIVE'] as const) {
  it(`preview preserves ${resourceType} media and absent description/summary/file fallbacks`, async t => {
    const resource = { ...previewFixture, resourceType, storageObjectId: undefined,
      description: undefined, aiSummary: undefined, authorName: undefined };
    const page = await host('STUDENT', 'org-a', {
      getLibraryResources: () => promiseResult(() => (({ resources: [resource] }))),
      recordResourceActivity: () => promiseResult(() => (({ resource }))),
    });
    t.after(page.dispose);
    page.button('معاينة').props.onClick(); await page.flush();
    assert.match(page.html(), /لا يوجد وصف مسجل لهذا المورد/);
    assert.doesNotMatch(page.html(), /الملخص التعليمي الذكي/);
    assert.ok(!page.controls().some(node => node.type === 'button' && renderToStaticMarkup(node).includes('فتح الملف / تنزيله')));
    const frames = page.controls().filter(node => node.type === 'iframe');
    assert.equal(frames.length, resourceType === 'INTERACTIVE' ? 1 : 0);
    if (resourceType === 'INTERACTIVE') {
      assert.equal(frames[0].props.src, previewFixture.externalUrl);
      const sandbox = frames[0].props.sandbox;
      assert.ok(typeof sandbox === 'string', 'interactive content must be sandboxed');
      assert.deepEqual(sandbox.split(' ').sort(), ['allow-forms', 'allow-scripts']);
    }
  });
}

