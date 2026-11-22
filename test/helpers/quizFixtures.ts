import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { generateToken } from '../../server/platform/auth.ts';
import { PostgresIdentityRepository } from '../../server/platform/identity/postgresRepository.ts';
import type { QuizActor } from '../../server/platform/quiz/types.ts';
import type { AuthorQuestion } from '../../shared/quizContracts.ts';

export const quizKey = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;
export function quizTestUrl(): string | undefined {
  const value = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
  if (value) {
    const url = new URL(value);
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) throw new Error('Quiz tests require a disposable loopback database');
  }
  return value;
}
export interface QuizFixtureActor extends QuizActor { membershipId: string; token: string }
export interface QuizFixture {
  orgA: string; orgB: string; admin: QuizFixtureActor; teacher: QuizFixtureActor;
  student: QuizFixtureActor; foreignStudent: QuizFixtureActor; parent: QuizFixtureActor;
  courseId: string; assessmentId: string; questions: AuthorQuestion[];
}
export async function createQuizFixture(pool: pg.Pool): Promise<QuizFixture> {
  if (!quizTestUrl()) throw new Error('Quiz test URL is missing');
  const repo = new PostgresIdentityRepository(() => pool);
  const orgA = quizKey('quiz_a'), orgB = quizKey('quiz_b');
  const classes: string[] = [], years: string[] = [], terms: string[] = [], subjects: string[] = [];
  for (const org of [orgA, orgB]) {
    const year = quizKey('year'), term = quizKey('term'), level = quizKey('level'), classroom = quizKey('class'), subject = quizKey('subject');
    await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$2)', [org, 'Quiz fixture school']);
    await pool.query("INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES($1,$2,'2026-2027','2026-09-01','2027-06-30',true)", [year, org]);
    await pool.query("INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date,is_current) VALUES($1,$2,$3,'Term','2026-09-01','2027-06-30',true)", [term, org, year]);
    await pool.query("INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,'Level')", [level, org]);
    await pool.query("INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,'A')", [classroom, org, level]);
    await pool.query("INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,'Subject','quiz')", [subject, org]);
    classes.push(classroom); years.push(year); terms.push(term); subjects.push(subject);
  }
  async function actor(role: 'ORG_ADMIN' | 'TEACHER' | 'STUDENT' | 'PARENT', school = 0): Promise<QuizFixtureActor> {
    const id = quizKey('user'), membershipId = quizKey('member'), email = `${id}@example.test`, org = [orgA, orgB][school];
    await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,$3,$4,$5)', [id, org, email, `Fixture ${role}`, role]);
    await pool.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status,classroom_id) VALUES($1,$2,$3,$4,'ACTIVE',$5)", [membershipId, id, org, role, role === 'STUDENT' ? classes[school] : null]);
    if (role === 'STUDENT') {
      await pool.query("INSERT INTO student_records(id,organization_id,student_id,national_id,date_of_birth,gender,admission_date,status,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship) VALUES($1,$2,$3,$3,'2012-01-01','FEMALE','2026-09-01','ACTIVE','Fixture guardian','+967777000001','GUARDIAN')", [quizKey('sis'), org, id]);
      await pool.query("INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status) VALUES($1,$2,$3,$4,$5,'ACTIVE')", [quizKey('enroll'), org, id, classes[school], years[school]]);
    }
    const user = await repo.getUserById(id);
    if (!user) throw new Error('Quiz fixture user missing');
    return {id, email, role, membershipId, token: generateToken(user, org, role, membershipId, 'ORGANIZATION')};
  }
  const admin = await actor('ORG_ADMIN'), teacher = await actor('TEACHER'), student = await actor('STUDENT'), foreignStudent = await actor('STUDENT', 1), parent = await actor('PARENT');
  await pool.query('INSERT INTO parent_student_links(id,organization_id,parent_id,student_id) VALUES($1,$2,$3,$4)', [quizKey('link'), orgA, parent.id, student.id]);
  const courseId = quizKey('course'), assessmentId = quizKey('assessment');
  await pool.query("INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,'Quiz course')", [courseId, orgA, subjects[0], terms[0], teacher.id, classes[0]]);
  await pool.query("INSERT INTO assessments(id,organization_id,course_id,subject_id,classroom_id,term_id,academic_year_id,title,max_score,status) VALUES($1,$2,$3,$4,$5,$6,$7,'Quiz',10,'DRAFT')", [assessmentId, orgA, courseId, subjects[0], classes[0], terms[0], years[0]]);
  return {orgA,orgB,admin,teacher,student,foreignStudent,parent,courseId,assessmentId,questions:[
    {id:'mcq',kind:'MCQ',position:0,prompt:'اختر',points:2.5,options:[{id:'a',text:'أ'},{id:'b',text:'ب'}],correctOptionId:'b'},
    {id:'tf',kind:'TRUE_FALSE',position:1,prompt:'صحيح؟',points:0.5,correctAnswer:false},
    {id:'short',kind:'SHORT_ANSWER',position:2,prompt:'اشرح',points:7},
  ]};
}
