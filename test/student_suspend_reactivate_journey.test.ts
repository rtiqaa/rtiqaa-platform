import { it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { elements, mountJourneyPage } from './helpers/pageJourneyHost.ts';
import { createStudentJourneyEnvironment } from './helpers/studentJourneyEnvironment.ts';

it('suspends and reactivates a student once per decision, restores access and placement, and retains prior records', async t => {
  const { database, base, originalFetch, actors, pages } = await createStudentJourneyEnvironment(t);
  const request = async (actor: string, path: string, body?: unknown) => {
    const response = await originalFetch(base + '/api/v1' + path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const session = await request('teacher_a', '/attendance/sessions', { classroomId: 'class_a', courseId: 'course_a', date: '2026-10-29', periodNumber: 1 }); assert.equal(session.status, 201);
  const sessionId = session.body.data.id;
  const roster = await request('teacher_a', '/attendance/sessions/' + sessionId);
  assert.equal((await request('teacher_a', '/attendance/sessions/' + sessionId + '/roll-call', { records: roster.body.data.roster.map((student: any) => ({ studentId: student.studentId, status: 'PRESENT', notes: 'Before suspension' })) })).status, 200);
  await database.query("INSERT INTO assessments(id,organization_id,course_id,title,created_by) VALUES('past_assessment','a','course_a','Prior grade','teacher_a')");
  await database.query("INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score,graded_by) VALUES('past_grade','a','past_assessment','student_a',0,'teacher_a')");
  await database.query("INSERT INTO student_behavior_records(id,organization_id,student_id,type,title,description,points,incident_date,recorded_by) VALUES('past_behavior','a','student_a','MERIT','Prior merit','Retain this record',3,'2026-10-28','teacher_a')");
  const history = async () => ({
    attendance: (await database.query('SELECT * FROM attendance_records ORDER BY id')).rows,
    grades: (await database.query('SELECT * FROM assessment_grades ORDER BY id')).rows,
    behavior: (await database.query('SELECT * FROM student_behavior_records ORDER BY id')).rows,
    links: (await database.query('SELECT * FROM parent_student_links ORDER BY id')).rows,
  });
  const beforeHistory = await history();
  const placement = (await database.query<any>("SELECT id,classroom_id,academic_year_id FROM student_enrollments WHERE organization_id='a' AND student_id='student_a'")).rows;
  const state = async () => (await database.query<any>("SELECT u.is_active AS global_active,m.status AS membership_status,r.status AS sis_status,e.status AS enrollment_status,e.id AS enrollment_id,m.classroom_id FROM users u JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id='a' JOIN student_records r ON r.student_id=u.id AND r.organization_id='a' JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id='a' WHERE u.id='student_a'")).rows;
  assert.equal((await request('teacher_a', '/students/student_a/dossier')).status, 200);
  assert.equal((await request('parent_a', '/students/student_a/dossier')).status, 200);
  const admin = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.admin_a); pages.push(admin);
  await admin.settle(() => admin.html().includes('student_a'));
  const prepareDecision = (status: string, reason: string) => {
    const row = admin.controls().find(node => node.type === 'tr' && renderToStaticMarkup(node).includes('student_a')); assert.ok(row);
    const open = elements(row).find(node => node.props.title === 'تغيير الحالة الأكاديمية'); assert.ok(open);
    open.props.onClick(); admin.render();
    const change = (node: any, value: string) => { assert.ok(node); node.props.onChange({ target: { value } }); admin.render(); };
    const dialogForm = admin.controls().find(node => node.type === 'form'); assert.ok(dialogForm);
    change(elements(dialogForm).find(node => node.type === 'select' && elements(node).some(option => option.props.value === 'SUSPENDED')), status);
    change(admin.controls().find(node => node.type === 'textarea' && node.props.placeholder === 'سبب الانتقال الأكاديمي أو القرار الإداري...'), reason);
    change(admin.controls().find(node => node.type === 'input' && node.props.type === 'date'), '2026-10-29');
    const form = admin.controls().find(node => node.type === 'form'); assert.ok(form);
    return form;
  };
  const form = prepareDecision('SUSPENDED', 'Fixture temporary suspension');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  let requests = 0;
  let failActivation = true;
  globalThis.fetch = async (input, options) => {
    if (String(input) === '/api/v1/students/student_a/status-transition' && options?.method === 'POST') {
      requests++;
      const status = JSON.parse(String(options.body)).newStatus;
      if (status === 'SUSPENDED') await gate;
      if (status === 'ACTIVE' && failActivation) { failActivation = false; throw new Error('تعذر الاتصال أثناء الاختبار'); }
    }
    return originalFetch(new URL(String(input), base), options);
  };
  const submit = form.props.onSubmit;
  const first = submit({ preventDefault() {} }); const repeated = submit({ preventDefault() {} });
  try {
    assert.equal(requests, 1, 'repeated lifecycle decisions must not be submitted before rerender');
    admin.render();
    assert.ok(admin.controls().some(node => node.type === 'fieldset' && node.props.disabled));
    const close = admin.controls().find(node => node.props['aria-label'] === 'إغلاق تعديل الحالة الأكاديمية'); assert.ok(close);
    assert.equal(close.props.disabled, true);
    close.props.onClick();
    assert.ok(admin.controls().some(node => node.type === 'form'));
  } finally { release(); await Promise.all([first, repeated]); }
  assert.deepEqual(await state(), [{ global_active: true, membership_status: 'SUSPENDED', sis_status: 'SUSPENDED', enrollment_status: 'SUSPENDED', enrollment_id: placement[0].id, classroom_id: 'class_a' }]);
  assert.deepEqual(await history(), beforeHistory);
  const teacherList = await request('teacher_a', '/students');
  assert.ok(!teacherList.body.data.some((student: any) => student.id === 'student_a'));
  const teacherDuring = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.teacher_a); pages.push(teacherDuring);
  await teacherDuring.settle(() => teacherDuring.html().includes('probation_a'));
  assert.doesNotMatch(teacherDuring.html(), /student_a/); teacherDuring.dispose();
  assert.equal((await request('teacher_a', '/students/student_a/dossier')).status, 403);
  assert.equal((await request('parent_a', '/students/student_a/dossier')).status, 403);
  const parentLinks = await request('parent_a', '/academic/parent-links');
  assert.ok(!parentLinks.body.data.some((link: any) => link.studentId === 'student_a'));
  // Existing policy permits a linked parent to read historical attendance for
  // a suspended child even though the current dossier/list are unavailable.
  const retainedAttendance = await request('parent_a', '/attendance/summary?studentId=student_a');
  assert.equal(retainedAttendance.status, 200);
  assert.deepEqual(retainedAttendance.body.data.records.map((record: any) => record.sessionId), [sessionId]);
  const freshSession = await request('teacher_a', '/attendance/sessions', { classroomId: 'class_a', courseId: 'course_a', date: '2026-10-29', periodNumber: 2 }); assert.equal(freshSession.status, 201);
  const suspendedRoster = await request('teacher_a', '/attendance/sessions/' + freshSession.body.data.id);
  assert.ok(!suspendedRoster.body.data.roster.some((student: any) => student.studentId === 'student_a'));
  const parentDuring = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(parentDuring);
  await parentDuring.settle(() => parentDuring.html().includes('بوابة أولياء الأمور'));
  assert.match(parentDuring.html(), /لا يوجد طلاب متاحون للمتابعة/);
  assert.doesNotMatch(parentDuring.html(), /لم يتم ربط أي طالب/);
  assert.doesNotMatch(parentDuring.html(), /student_a/); parentDuring.dispose();
  await admin.settle(() => !admin.controls().some(node => node.type === 'form') && admin.html().includes('student_a'));
  const activation = prepareDecision('ACTIVE', 'Fixture restore prior placement');
  await activation.props.onSubmit({ preventDefault() {} });
  const pendingForm = admin.controls().find(node => node.type === 'form'); assert.ok(pendingForm, 'failed activation must remain open');
  const inlineError = elements(pendingForm).find(node => node.props.role === 'alert'); assert.ok(inlineError, 'failure must be visible inside the dialog');
  assert.match(renderToStaticMarkup(inlineError), /تعذر الاتصال/);
  assert.equal(admin.controls().find(node => node.type === 'textarea')?.props.value, 'Fixture restore prior placement');
  assert.equal((await state())[0].membership_status, 'SUSPENDED');
  const retry = pendingForm.props.onSubmit;
  await Promise.all([retry({ preventDefault() {} }), retry({ preventDefault() {} })]);
  assert.equal(requests, 3, 'one suspension, one failed activation and one successful retry');
  assert.deepEqual(await state(), [{ global_active: true, membership_status: 'ACTIVE', sis_status: 'ACTIVE', enrollment_status: 'ACTIVE', enrollment_id: placement[0].id, classroom_id: 'class_a' }]);
  assert.deepEqual((await database.query("SELECT id,classroom_id,academic_year_id FROM student_enrollments WHERE organization_id='a' AND student_id='student_a'")).rows, placement);
  assert.deepEqual(await history(), beforeHistory);
  const events = (await database.query<any>("SELECT previous_status,new_status FROM student_lifecycle_events WHERE organization_id='a' AND student_id='student_a' ORDER BY timestamp,id")).rows;
  assert.deepEqual(events, [{ previous_status: 'ACTIVE', new_status: 'SUSPENDED' }, { previous_status: 'SUSPENDED', new_status: 'ACTIVE' }]);
  assert.equal((await request('teacher_a', '/students/student_a/dossier')).status, 200);
  const restoredParent = await request('parent_a', '/students/student_a/dossier'); assert.equal(restoredParent.status, 200);
  assert.equal(restoredParent.body.data.currentEnrollment.id, placement[0].id);
  assert.equal(restoredParent.body.data.behaviorPointsTotal, 3);
  assert.ok((await request('teacher_a', '/students')).body.data.some((student: any) => student.id === 'student_a'));
  assert.ok((await request('parent_a', '/academic/parent-links')).body.data.some((link: any) => link.studentId === 'student_a'));
  assert.ok((await request('teacher_a', '/attendance/sessions/' + freshSession.body.data.id)).body.data.roster.some((student: any) => student.studentId === 'student_a'));
  const teacherAfter = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.teacher_a); pages.push(teacherAfter);
  await teacherAfter.settle(() => teacherAfter.html().includes('student_a')); teacherAfter.dispose();
  const parentAfter = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(parentAfter);
  await parentAfter.settle(() => parentAfter.html().includes('student_a'));
  for (const actor of ['other_parent_a', 'parent_b']) assert.equal((await request(actor, '/students/student_a/dossier')).status, 403);
});
