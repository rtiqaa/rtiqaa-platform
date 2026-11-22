import { it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { elements, mountJourneyPage } from './helpers/pageJourneyHost.ts';
import { createStudentJourneyEnvironment } from './helpers/studentJourneyEnvironment.ts';

it('registers and places a student, links one parent once and exposes the child only to that parent', async t => {
  const { database, base, originalFetch, actors, pages } = await createStudentJourneyEnvironment(t);
  let linkRequests = 0;
  let releaseLink!: () => void;
  let linkReleased = false;
  const releaseLinkOnce = () => {
    if (linkReleased) return;
    linkReleased = true;
    releaseLink();
  };
  t.after(releaseLinkOnce);
  const linkGate = new Promise<void>(resolve => { releaseLink = resolve; });
  globalThis.fetch = async (input, options) => {
    if (String(input) === '/api/v1/academic/parent-links' && options?.method === 'POST') { linkRequests++; await linkGate; }
    return originalFetch(new URL(String(input), base), options);
  };
  const admin = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', actors.admin_a); pages.push(admin);
  await admin.settle(() => admin.html().includes('student_a'));
  admin.button('تسجيل طالب جديد').props.onClick();
  const change = (node: ReturnType<typeof admin.controls>[number] | undefined, value: string) => { assert.ok(node); node.props.onChange({ target: { value } }); admin.render(); };
  for (const [placeholder, value] of [
    ['مثال: طارق زياد الغامدي', 'New Journey Student'], ['tariq@school.edu.sa', 'new-journey@example.test'],
    ['10XXXXXXXX', 'JOURNEY-NEW-001'], ['مثال: زياد الغامدي (الأب)', 'Fixture Guardian'], ['+96650XXXXXXX', '000000000'],
  ]) change(admin.controls().find(node => node.type === 'input' && node.props.placeholder === placeholder), value);
  const select = (label: string) => admin.controls().find(node => node.type === 'select' && renderToStaticMarkup(node).includes(label));
  change(select('تسكين لاحقاً'), 'class_a');
  change(select('العام الحالي الافتراضي'), 'year_a');
  let form = admin.controls().find(node => node.type === 'form'); assert.ok(form);
  await form.props.onSubmit({ preventDefault() {} });
  await admin.settle(() => !admin.controls().some(node => node.type === 'form') && admin.controls().some(node => node.type === 'tr' && renderToStaticMarkup(node).includes('New Journey Student')));
  const rows = (await database.query<{ id: string; classroom_id: string; academic_year_id: string; status: string; national_id: string }>("SELECT u.id,m.classroom_id,e.academic_year_id,e.status,r.national_id FROM users u JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id='a' JOIN student_records r ON r.student_id=u.id AND r.organization_id='a' JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id='a' WHERE u.email='new-journey@example.test'")).rows;
  assert.equal(rows.length, 1, 'identity, membership, SIS and enrollment must all be stored once');
  const studentId = rows[0].id;
  assert.deepEqual([rows[0].classroom_id, rows[0].academic_year_id, rows[0].status, rows[0].national_id], ['class_a', 'year_a', 'ACTIVE', 'JOURNEY-NEW-001']);
  const beforeLink = await originalFetch(base + '/api/v1/academic/parent-links', { headers: { Authorization: 'Bearer parent_a' } });
  assert.ok(!(await beforeLink.json()).data.some((link: { studentId: string }) => link.studentId === studentId));
  // Registration and the initial debounced refresh may still replace the table
  // with its loading row while the persisted-record assertions above run.
  const registeredStudentRow = () => admin.controls().find(node => node.type === 'tr' && renderToStaticMarkup(node).includes('New Journey Student'));
  await admin.settle(() => Boolean(registeredStudentRow()));
  const row = registeredStudentRow(); assert.ok(row);
  const openLink = elements(row).find(node => node.props.title === 'ربط ولي أمر بالطالب'); assert.ok(openLink);
  await openLink.props.onClick();
  change(admin.controls().find(node => node.type === 'select' && elements(node).some(option => option.props.value === 'parent_a')), 'parent_a');
  form = admin.controls().find(node => node.type === 'form'); assert.ok(form);
  const submit = form.props.onSubmit;
  const retainedClose = admin.controls().find(node => node.props['aria-label'] === 'إغلاق نافذة ربط ولي الأمر'); assert.ok(retainedClose);
  const first = submit({ preventDefault() {} });
  const repeated = submit({ preventDefault() {} });
  try {
    assert.equal(linkRequests, 1, 'a repeated click before rerender must not send duplicate links');
    admin.render();
    assert.equal(admin.controls().find(node => node.props['aria-label'] === 'إغلاق نافذة ربط ولي الأمر')?.props.disabled, true);
    assert.ok(admin.controls().some(node => node.type === 'fieldset' && node.props.disabled), 'pending link fields must stay protected');
    retainedClose.props.onClick();
    assert.ok(admin.controls().some(node => node.type === 'form'), 'pending link cannot be closed by a retained handler');
  } finally { releaseLinkOnce(); await Promise.all([first, repeated]); }
  assert.match(admin.html(), /تم ربط ولي الأمر بالطالب بنجاح/);
  assert.doesNotMatch(admin.html(), /DUPLICATE_PARENT_STUDENT_LINK/);
  assert.equal((await database.query('SELECT * FROM parent_student_links WHERE student_id=$1 AND parent_id=$2', [studentId, 'parent_a'])).rows.length, 1);
  const foreignParent = await originalFetch(base + '/api/v1/academic/parent-links', { method: 'POST', headers: { Authorization: 'Bearer admin_a', 'Content-Type': 'application/json' }, body: JSON.stringify({ parentId: 'parent_b', studentId }) });
  assert.equal(foreignParent.status, 400, 'school admin cannot link a parent from a different school');
  assert.equal((await database.query('SELECT * FROM parent_student_links WHERE student_id=$1', [studentId])).rows.length, 1);
  admin.controls().find(node => node.props['aria-label'] === 'إغلاق نافذة ربط ولي الأمر')!.props.onClick();
  assert.ok(!admin.controls().some(node => node.type === 'form'), 'link window must unlock after completion');
  admin.dispose();
  const parent = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(parent);
  await parent.settle(() => parent.html().includes('New Journey Student'));
  parent.button('New Journey Student').props.onClick();
  assert.match(parent.html(), /New Journey Student/);
  parent.dispose();
  const reopened = await mountJourneyPage('src/platform/pages/ParentDashboardPage.tsx', 'ParentDashboardPage', actors.parent_a, { onNavigate() {} }); pages.push(reopened);
  await reopened.settle(() => reopened.html().includes('New Journey Student'));
  for (const actor of ['other_parent_a', 'parent_b']) {
    const links = await originalFetch(base + '/api/v1/academic/parent-links', { headers: { Authorization: 'Bearer ' + actor } });
    assert.ok(!(await links.json()).data.some((link: { studentId: string }) => link.studentId === studentId));
    const dossier = await originalFetch(base + '/api/v1/students/' + studentId + '/dossier', { headers: { Authorization: 'Bearer ' + actor } });
    assert.ok([403, 404].includes(dossier.status), 'unrelated or cross-school parent cannot read the new child');
  }
});
