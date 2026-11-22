import { it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { elements, mountJourneyPage } from './helpers/pageJourneyHost.ts';
import { createStudentJourneyEnvironment } from './helpers/studentJourneyEnvironment.ts';

async function openNote(page: Awaited<ReturnType<typeof mountJourneyPage>>, title: string) {
  await page.settle(() => page.html().includes('student_a'));
  const row = page.controls().find(n => n.type === 'tr' && renderToStaticMarkup(n).includes('student_a')); assert.ok(row);
  const open = elements(row).find(n => n.props.title === 'تسجيل سلوك / تميز'); assert.ok(open); open.props.onClick(); page.render();
  const change = (node: any, value: string) => { assert.ok(node); node.props.onChange({ target: { value } }); page.render(); };
  change(page.controls().find(n => n.props.placeholder === 'مثال: التفوق في معرض العلوم...'), title);
  change(page.controls().find(n => n.props.placeholder === 'وصف الحدث أو الإنجاز...'), 'Persisted classroom achievement');
  change(page.controls().find(n => n.type === 'input' && n.props.type === 'number'), '4');
  change(page.controls().find(n => n.type === 'input' && n.props.type === 'date'), '2026-10-29');
  const form = page.controls().find(n => n.type === 'form'); assert.ok(form); return form;
}

it('records one teacher note and exposes it only under the correct linked child', async t => {
  const { database, base, originalFetch, actors, pages } = await createStudentJourneyEnvironment(t);
  await database.query("INSERT INTO parent_student_links(id,organization_id,parent_id,student_id) VALUES('second_child','a','parent_a','probation_a')");
  await database.query("INSERT INTO student_behavior_records(id,organization_id,student_id,type,title,description,points,incident_date,recorded_by) VALUES('other_note','a','probation_a','MERIT','Other child achievement','Other child only',7,'2026-10-28','teacher_a')");
  const before = (await database.query("SELECT * FROM student_behavior_records WHERE student_id='probation_a'")).rows;
  const teacher = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.teacher_a); pages.push(teacher);
  const form = await openNote(teacher, 'Selected child achievement');
  let requests = 0; let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  globalThis.fetch = async (input, options) => {
    if (String(input) === '/api/v1/students/student_a/behavior' && options?.method === 'POST') { requests++; await gate; }
    return originalFetch(new URL(String(input), base), options);
  };
  const first = form.props.onSubmit({ preventDefault() {} }); const repeated = form.props.onSubmit({ preventDefault() {} });
  try {
    assert.equal(requests, 1, 'repeated note submission must not duplicate behavior records');
    teacher.render();
    assert.ok(teacher.controls().some(n => n.type === 'fieldset' && n.props.disabled));
    const close = teacher.controls().find(n => n.props['aria-label'] === 'إغلاق تسجيل السلوك'); assert.ok(close); assert.equal(close.props.disabled, true); close.props.onClick();
    assert.ok(teacher.controls().some(n => n.type === 'form'));
  } finally { release(); await Promise.all([first, repeated]); }
  assert.match(teacher.html(), /تم تسجيل الملاحظة السلوكية بنجاح/);
  assert.ok(!teacher.controls().some(n => n.type === 'form')); teacher.dispose();
  const stored = (await database.query<any>("SELECT student_id,recorded_by,title,points FROM student_behavior_records WHERE student_id='student_a'")).rows;
  assert.deepEqual(stored, [{ student_id: 'student_a', recorded_by: 'teacher_a', title: 'Selected child achievement', points: 4 }]);
  assert.deepEqual((await database.query("SELECT * FROM student_behavior_records WHERE student_id='probation_a'")).rows, before);
  const parent = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(parent);
  await parent.settle(() => parent.html().includes('student_a') && parent.html().includes('probation_a'));
  parent.button('student_a').props.onClick(); parent.button('السلوك').props.onClick();
  assert.match(parent.html(), /Selected child achievement/); assert.doesNotMatch(parent.html(), /Other child achievement/);
  parent.button('probation_a').props.onClick();
  assert.match(parent.html(), /Other child achievement/); assert.doesNotMatch(parent.html(), /Selected child achievement/);
  parent.button('student_a').props.onClick(); assert.match(parent.html(), /Selected child achievement/);
  const response = await originalFetch(base + '/api/v1/students/student_a/behavior', { headers: { Authorization: 'Bearer parent_a' } }); assert.equal(response.status, 200);
  assert.equal((await response.json()).data[0].title, 'Selected child achievement');
  const foreign = await originalFetch(base + '/api/v1/students/student_a/behavior', { headers: { Authorization: 'Bearer parent_b' } }); assert.ok([403,404].includes(foreign.status));
});

it('retains a failed note in its modal and retries once successfully', async t => {
  const { database, base, originalFetch, actors, pages } = await createStudentJourneyEnvironment(t);
  const teacher = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.teacher_a); pages.push(teacher);
  let form = await openNote(teacher, 'Retry this note'); let fail = true;
  globalThis.fetch = async (input, options) => {
    if (String(input) === '/api/v1/students/student_a/behavior' && options?.method === 'POST' && fail) { fail = false; throw new Error('تعذر الاتصال لحفظ الملاحظة'); }
    return originalFetch(new URL(String(input), base), options);
  };
  await form.props.onSubmit({ preventDefault() {} });
  assert.ok(teacher.controls().some(n => n.props.role === 'alert' && renderToStaticMarkup(n).includes('تعذر الاتصال لحفظ الملاحظة')), 'error must be visible inside the note window');
  assert.equal(teacher.controls().find(n => n.props.placeholder === 'مثال: التفوق في معرض العلوم...')?.props.value, 'Retry this note');
  assert.equal((await database.query('SELECT * FROM student_behavior_records')).rows.length, 0);
  form = teacher.controls().find(n => n.type === 'form')!; await form.props.onSubmit({ preventDefault() {} });
  assert.match(teacher.html(), /تم تسجيل الملاحظة السلوكية بنجاح/);
  assert.equal((await database.query("SELECT * FROM student_behavior_records WHERE title='Retry this note'")).rows.length, 1);
});

it('rejects an unrelated teacher behavior write before inserting a record', async t => {
  const { database, base, originalFetch } = await createStudentJourneyEnvironment(t);
  const write = (actor: string) => originalFetch(base + '/api/v1/students/student_a/behavior', { method: 'POST', headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'MERIT', title: 'Unauthorized note', description: 'Actor has no current student scope', points: 4, incidentDate: '2026-10-29' }) });
  for (const actor of ['peer_a', 'teacher_b', 'parent_a']) {
    assert.equal((await write(actor)).status, 403, actor + ' cannot write outside their student scope');
    assert.equal((await database.query('SELECT * FROM student_behavior_records')).rows.length, 0);
  }
  await database.query("INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,status) VALUES('revoked_teacher','a','teacher_a','course_a','subject_a','class_a','year_a','INACTIVE')");
  assert.equal((await write('teacher_a')).status, 403, 'revoked primary teacher cannot write a behavior note');
  assert.equal((await database.query('SELECT * FROM student_behavior_records')).rows.length, 0);
});
