import fs from 'node:fs';
import type pg from 'pg';
export const attendanceTestUrl = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (attendanceTestUrl) {
  const url = new URL(attendanceTestUrl);
  if (!['127.0.0.1','localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) throw new Error('Attendance tests require a disposable loopback database');
}
export const migration005 = fs.readFileSync('src/db/migrations/005_attendance_session_integrity.sql','utf8');
export async function resetAttendanceSchema(pool: pg.Pool, through005 = true) {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await pool.query(fs.readFileSync('src/db/schema.sql','utf8'));
  for (const name of ['002_universal_identity_and_sis','003_durable_identity','004_attendance_session_notes',...(through005?['005_attendance_session_integrity']:[])]) {
    await pool.query(fs.readFileSync(`src/db/migrations/${name}.sql`,'utf8'));
  }
  for (const version of ['001_initial_schema','002_universal_identity_and_sis','003_durable_identity','004_attendance_session_notes',...(through005?['005_attendance_session_integrity']:[])]) await pool.query('INSERT INTO _schema_migrations(version) VALUES($1)',[version]);
}
export async function attendanceFixtures(pool: { query(text: string, values?: unknown[]): Promise<unknown> }) {
  for (const org of ['a','b']) {
    await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)',[org]);
    await pool.query("INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES($1,$2,'Year','2026-09-01','2027-06-30',TRUE)",[`year_${org}`,org]);
    await pool.query("INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES($1,$2,$3,'Term','2026-09-01','2026-12-31')",[`term_${org}`,org,`year_${org}`]);
    await pool.query("INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,'Grade')",[`level_${org}`,org]);
    for (const suffix of ['', '2']) await pool.query("INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,$1)",[`class_${org}${suffix}`,org,`level_${org}`]);
    await pool.query("INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,'Math',$1)",[`subject_${org}`,org]);
    for (const [name,role] of [['admin','ORG_ADMIN'],['teacher','TEACHER'],['secondary','TEACHER'],['peer','TEACHER'],['student','STUDENT'],['probation','STUDENT'],['parent','PARENT']] as const) {
      const user=`${name}_${org}`;
      // Primary organization/classroom intentionally differ from membership.
      await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,NULL,$2,$1,$3)',[user,`${user}@example.test`,role]);
      await pool.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status,classroom_id) VALUES($1,$2,$3,$4,'ACTIVE',$5)",[`member_${user}`,user,org,role,role==='STUDENT'?`class_${org}`:null]);
      if (role==='STUDENT') {
        await pool.query(`INSERT INTO student_records(id,organization_id,student_id,national_id,date_of_birth,gender,admission_date,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,status)
          VALUES($1,$2,$3,$3,'2012-01-01','FEMALE','2026-09-01','Guardian','+967777000001','GUARDIAN',$4)`,[`record_${user}`,org,user,name==='probation'?'PROBATION':'ACTIVE']);
        await pool.query('INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id) VALUES($1,$2,$3,$4,$5)',[`enroll_${user}`,org,user,`class_${org}`,`year_${org}`]);
      }
    }
    await pool.query('INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,$1)',[`course_${org}`,org,`subject_${org}`,`term_${org}`,`teacher_${org}`,`class_${org}`]);
    await pool.query("INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,'ACTIVE')",[`grant_${org}`,org,`secondary_${org}`,`course_${org}`,`subject_${org}`,`class_${org}`,`year_${org}`]);
    await pool.query('INSERT INTO parent_student_links(id,organization_id,parent_id,student_id) VALUES($1,$2,$3,$4)',[`link_${org}`,org,`parent_${org}`,`student_${org}`]);
  }
}
export async function seedSession(pool: pg.Pool, id = 'session_a', org = 'a', period = 1, course: string|null = `course_${org}`) {
  await pool.query('INSERT INTO attendance_sessions(id,organization_id,classroom_id,course_id,date,period_number,opened_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,org,`class_${org}`,course,'2026-10-15',period,`teacher_${org}`]);
  return id;
}
