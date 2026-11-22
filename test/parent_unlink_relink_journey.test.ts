import { it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { elements, mountJourneyPage } from './helpers/pageJourneyHost.ts';
import { createStudentJourneyEnvironment } from './helpers/studentJourneyEnvironment.ts';

it('unlinks a parent once, revokes fresh child reads, and relinks without changing student history or other links', async t => {
  const { database, base, originalFetch, actors, pages } = await createStudentJourneyEnvironment(t);
  const request = async (actor: string, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const response = await originalFetch(base + '/api/v1' + path, { method, headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  await database.query("INSERT INTO parent_student_links(id,organization_id,parent_id,student_id) VALUES('second_child','a','parent_a','probation_a'),('other_guardian','a','other_parent_a','student_a')");
  const session = await request('teacher_a', '/attendance/sessions', { classroomId: 'class_a', courseId: 'course_a', date: '2026-10-29', periodNumber: 1 }); assert.equal(session.status, 201);
  const roster = await request('teacher_a', '/attendance/sessions/' + session.body.data.id);
  assert.equal((await request('teacher_a', '/attendance/sessions/' + session.body.data.id + '/roll-call', { records: roster.body.data.roster.map((s: any) => ({ studentId: s.studentId, status: 'PRESENT' })) })).status, 200);
  await database.query("INSERT INTO assessments(id,organization_id,course_id,title,created_by) VALUES('past_assessment','a','course_a','Retained grade','teacher_a')");
  await database.query("INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score,graded_by) VALUES('past_grade','a','past_assessment','student_a',0,'teacher_a')");
  await database.query("INSERT INTO student_behavior_records(id,organization_id,student_id,type,title,description,points,incident_date,recorded_by) VALUES('past_behavior','a','student_a','MERIT','Retained merit','History fixture',3,'2026-10-28','teacher_a')");
  const snapshot = async () => {
    const result: Record<string, unknown[]> = {};
    for (const table of ['users', 'organization_memberships', 'student_records', 'student_enrollments', 'attendance_records', 'assessment_grades', 'student_behavior_records']) result[table] = (await database.query('SELECT * FROM ' + table + ' ORDER BY id')).rows;
    result.otherLinks = (await database.query("SELECT * FROM parent_student_links WHERE id<>'link_a' AND NOT(parent_id='parent_a' AND student_id='student_a') ORDER BY id")).rows;
    return result;
  };
  const before = await snapshot();
  assert.equal((await request('parent_a', '/academic/parent-links/link_a', undefined, 'DELETE')).status, 403);
  assert.equal((await request('admin_b', '/academic/parent-links/link_a', undefined, 'DELETE')).status, 404);
  assert.equal((await database.query("SELECT id FROM parent_student_links WHERE id='link_a'")).rows.length, 1);
  const admin = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.admin_a); pages.push(admin);
  await admin.settle(() => admin.html().includes('student_a'));
  const row = admin.controls().find(n => n.type === 'tr' && renderToStaticMarkup(n).includes('student_a')); assert.ok(row);
  const open = elements(row).find(n => n.props.title === 'ربط ولي أمر بالطالب'); assert.ok(open); await open.props.onClick();
  const parentBefore = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(parentBefore);
  await parentBefore.settle(() => parentBefore.html().includes('student_a')); parentBefore.dispose();
  const selectedParent = admin.controls().find(n => n.type === 'select' && elements(n).some(o => o.props.value === 'parent_a')); assert.ok(selectedParent);
  selectedParent.props.onChange({ target: { value: 'parent_a' } }); admin.render();
  let deletes = 0;
  let conflictingLinks = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  globalThis.fetch = async (input, options) => {
    if (String(input) === '/api/v1/academic/parent-links' && options?.method === 'POST') conflictingLinks++;
    if (String(input) === '/api/v1/academic/parent-links/link_a' && options?.method === 'DELETE') { deletes++; await gate; }
    return originalFetch(new URL(String(input), base), options);
  };
  // Choose the linked parent by row content, independently of SQL ordering.
  const guardianRow = admin.controls().find(n => n.type === 'div' && n.props.className?.includes('p-3 rounded-xl') && renderToStaticMarkup(n).includes('parent_a') && !renderToStaticMarkup(n).includes('other_parent_a'));
  assert.ok(guardianRow);
  const remove = elements(guardianRow).find(n => n.props.title === 'فك ارتباط ولي الأمر'); assert.ok(remove);
  const close = admin.controls().find(n => n.props['aria-label'] === 'إغلاق نافذة ربط ولي الأمر'); assert.ok(close);
  const first = remove.props.onClick(); const repeated = remove.props.onClick();
  try {
    assert.equal(deletes, 1, 'rapid unlink clicks must issue one DELETE');
    admin.render();
    assert.ok(admin.controls().filter(n => n.props.title === 'فك ارتباط ولي الأمر').every(n => n.props.disabled));
    assert.equal(admin.controls().find(n => n.props['aria-label'] === 'إغلاق نافذة ربط ولي الأمر')?.props.disabled, true);
    close.props.onClick();
    assert.ok(admin.controls().some(n => n.type === 'form'), 'pending unlink cannot close the link window');
    const form = admin.controls().find(n => n.type === 'form'); assert.ok(form); await form.props.onSubmit({ preventDefault() {} });
    assert.equal(conflictingLinks, 0, 'link creation cannot race with an in-flight unlink');
  } finally { release(); await Promise.all([first, repeated]); }
  assert.match(admin.html(), /تم فك ارتباط ولي الأمر بالطالب/);
  assert.equal((await database.query("SELECT * FROM parent_student_links WHERE id='link_a'")).rows.length, 0);
  assert.deepEqual(await snapshot(), before);
  for (const path of ['/students/student_a', '/students/student_a/dossier', '/students/student_a/behavior', '/attendance/summary?studentId=student_a']) assert.equal((await request('parent_a', path)).status, 403, path);
  const links = await request('parent_a', '/academic/parent-links');
  assert.deepEqual(links.body.data.map((l: any) => l.studentId), ['probation_a']);
  assert.equal((await request('parent_a', '/students/probation_a/dossier')).status, 200);
  assert.equal((await request('other_parent_a', '/students/student_a/dossier')).status, 200);
  const parentDuring = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(parentDuring);
  await parentDuring.settle(() => parentDuring.html().includes('probation_a'));
  assert.doesNotMatch(parentDuring.html(), /student_a/); parentDuring.dispose();
  let failRelink = true;
  globalThis.fetch = async (input, options) => {
    if (String(input) === '/api/v1/academic/parent-links' && options?.method === 'POST' && failRelink) { failRelink = false; throw new Error('تعذر الاتصال لإعادة الربط'); }
    return originalFetch(new URL(String(input), base), options);
  };
  const select = admin.controls().find(n => n.type === 'select' && elements(n).some(o => o.props.value === 'parent_a')); assert.ok(select);
  select.props.onChange({ target: { value: 'parent_a' } }); admin.render();
  let form = admin.controls().find(n => n.type === 'form'); assert.ok(form); await form.props.onSubmit({ preventDefault() {} });
  assert.match(admin.html(), /تعذر الاتصال لإعادة الربط/);
  assert.equal(admin.controls().find(n => n.type === 'select' && elements(n).some(o => o.props.value === 'parent_a'))?.props.value, 'parent_a');
  assert.equal((await request('parent_a', '/students/student_a/dossier')).status, 403);
  form = admin.controls().find(n => n.type === 'form'); assert.ok(form); await form.props.onSubmit({ preventDefault() {} });
  assert.equal((await database.query("SELECT * FROM parent_student_links WHERE parent_id='parent_a' AND student_id='student_a'")).rows.length, 1);
  for (const path of ['/students/student_a', '/students/student_a/dossier', '/students/student_a/behavior', '/attendance/summary?studentId=student_a']) assert.equal((await request('parent_a', path)).status, 200, path);
  assert.ok([403, 404].includes((await request('parent_b', '/students/student_a/dossier')).status));
  assert.deepEqual(await snapshot(), before);
  const parentAfter = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(parentAfter);
  await parentAfter.settle(() => parentAfter.html().includes('student_a') && parentAfter.html().includes('probation_a'));
});

it('shows a failed unlink inside the dossier and permits a successful retry without losing the link', async t => {
  const { database, base, originalFetch, actors, pages } = await createStudentJourneyEnvironment(t);
  const admin = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.admin_a); pages.push(admin);
  await admin.settle(() => admin.html().includes('student_a'));
  const row = admin.controls().find(n => n.type === 'tr' && renderToStaticMarkup(n).includes('student_a')); assert.ok(row);
  const open = elements(row).find(n => n.props.title === 'الملف الشامل للطالب (Dossier)'); assert.ok(open); await open.props.onClick();
  await admin.settle(() => admin.controls().some(n => n.props.title === 'فك ارتباط ولي الأمر'));
  let fail = true;
  globalThis.fetch = async (input, options) => {
    if (String(input) === '/api/v1/academic/parent-links/link_a' && options?.method === 'DELETE' && fail) { fail = false; throw new Error('تعذر الاتصال أثناء فك الربط'); }
    return originalFetch(new URL(String(input), base), options);
  };
  await admin.controls().find(n => n.props.title === 'فك ارتباط ولي الأمر')!.props.onClick();
  assert.ok(admin.controls().some(n => n.props.role === 'alert' && renderToStaticMarkup(n).includes('تعذر الاتصال أثناء فك الربط')), 'unlink error must be visible inside the open dossier');
  assert.equal((await database.query("SELECT * FROM parent_student_links WHERE id='link_a'")).rows.length, 1);
  const retry = admin.controls().find(n => n.props.title === 'فك ارتباط ولي الأمر'); assert.ok(retry); assert.ok(!retry.props.disabled);
  await retry.props.onClick();
  await admin.settle(() => !admin.controls().some(n => n.props.title === 'فك ارتباط ولي الأمر'));
  assert.equal((await database.query("SELECT * FROM parent_student_links WHERE id='link_a'")).rows.length, 0);
  assert.ok(!admin.controls().some(n => n.props.role === 'alert' && renderToStaticMarkup(n).includes('تعذر الاتصال أثناء فك الربط')));
});
