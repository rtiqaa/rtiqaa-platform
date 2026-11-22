-- Additive quiz storage. Apply only through an approved database rollout.
-- Existing academic rows and scores are not rewritten; no feature flag is enabled.
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['assessments','courses','subjects','classrooms','terms','academic_years'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass(target) AND conname='uq_quiz_' || target || '_org_id') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (organization_id,id)', target, 'uq_quiz_' || target || '_org_id');
    END IF;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS assessment_quizzes (
  organization_id varchar(64) NOT NULL,
  assessment_id varchar(64) NOT NULL,
  draft_revision integer NOT NULL DEFAULT 0 CHECK (draft_revision >= 0),
  published_revision integer CHECK (published_revision > 0 AND published_revision <= draft_revision),
  published_at timestamptz,
  max_score numeric(6,2) CHECK (max_score > 0 AND max_score <= 9999.99),
  deadline timestamptz,
  course_id varchar(64),
  subject_id varchar(64),
  classroom_id varchar(64),
  term_id varchar(64),
  academic_year_id varchar(64),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,assessment_id),
  CONSTRAINT uq_quiz_published_revision UNIQUE (organization_id,assessment_id,published_revision),
  CONSTRAINT fk_quiz_assessment FOREIGN KEY (organization_id,assessment_id) REFERENCES assessments(organization_id,id) ON DELETE CASCADE,
  CONSTRAINT fk_quiz_course FOREIGN KEY (organization_id,course_id) REFERENCES courses(organization_id,id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT fk_quiz_subject FOREIGN KEY (organization_id,subject_id) REFERENCES subjects(organization_id,id),
  CONSTRAINT fk_quiz_classroom FOREIGN KEY (organization_id,classroom_id) REFERENCES classrooms(organization_id,id),
  CONSTRAINT fk_quiz_term FOREIGN KEY (organization_id,term_id) REFERENCES terms(organization_id,id),
  CONSTRAINT fk_quiz_year FOREIGN KEY (organization_id,academic_year_id) REFERENCES academic_years(organization_id,id),
  CONSTRAINT ck_quiz_snapshot CHECK (
    (published_revision IS NULL AND published_at IS NULL AND max_score IS NULL AND deadline IS NULL
      AND course_id IS NULL AND subject_id IS NULL AND classroom_id IS NULL AND term_id IS NULL AND academic_year_id IS NULL)
    OR (published_revision IS NOT NULL AND published_at IS NOT NULL AND max_score IS NOT NULL
      AND course_id IS NOT NULL AND subject_id IS NOT NULL AND classroom_id IS NOT NULL AND term_id IS NOT NULL AND academic_year_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS quiz_questions (
  organization_id varchar(64) NOT NULL,
  assessment_id varchar(64) NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  question_id varchar(64) NOT NULL CHECK (question_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 99),
  kind varchar(32) NOT NULL CHECK (kind IN ('MCQ','TRUE_FALSE','SHORT_ANSWER')),
  prompt text NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 2000),
  points numeric(6,2) NOT NULL CHECK (points > 0 AND points <= 9999.99),
  options jsonb,
  answer_key jsonb,
  PRIMARY KEY (organization_id,assessment_id,revision,question_id),
  CONSTRAINT uq_quiz_question_position UNIQUE (organization_id,assessment_id,revision,position),
  CONSTRAINT fk_quiz_question_quiz FOREIGN KEY (organization_id,assessment_id) REFERENCES assessment_quizzes(organization_id,assessment_id) ON DELETE CASCADE,
  CONSTRAINT ck_quiz_question_key CHECK (
    (kind='MCQ' AND options IS NOT NULL AND jsonb_typeof(options)='array' AND jsonb_array_length(options) BETWEEN 2 AND 6
      AND answer_key IS NOT NULL AND jsonb_typeof(answer_key)='string')
    OR (kind='TRUE_FALSE' AND options IS NULL AND answer_key IS NOT NULL AND jsonb_typeof(answer_key)='boolean')
    OR (kind='SHORT_ANSWER' AND options IS NULL AND answer_key IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id varchar(64) PRIMARY KEY,
  organization_id varchar(64) NOT NULL,
  assessment_id varchar(64) NOT NULL,
  student_id varchar(64) NOT NULL,
  published_revision integer NOT NULL,
  status varchar(32) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS','NEEDS_REVIEW','GRADED')),
  answer_revision integer NOT NULL DEFAULT 0 CHECK (answer_revision >= 0),
  review_revision integer NOT NULL DEFAULT 0 CHECK (review_revision >= 0),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  submitted_at timestamptz,
  graded_at timestamptz,
  score numeric(6,2) CHECK (score >= 0 AND score <= 9999.99),
  grading_source varchar(32) CHECK (grading_source IN ('QUIZ_AUTO','QUIZ_REVIEW')),
  CONSTRAINT uq_quiz_attempt_student UNIQUE (organization_id,assessment_id,student_id),
  CONSTRAINT uq_quiz_attempt_question_context UNIQUE (organization_id,id,assessment_id,published_revision),
  CONSTRAINT uq_quiz_attempt_grade_context UNIQUE (organization_id,assessment_id,student_id,id),
  -- NO ACTION deliberately prevents academic cascades from deleting started work.
  CONSTRAINT fk_quiz_attempt_snapshot FOREIGN KEY (organization_id,assessment_id,published_revision)
    REFERENCES assessment_quizzes(organization_id,assessment_id,published_revision),
  CONSTRAINT fk_quiz_attempt_student FOREIGN KEY (student_id,organization_id)
    REFERENCES organization_memberships(user_id,organization_id),
  CONSTRAINT ck_quiz_attempt_state CHECK (
    (status='IN_PROGRESS' AND submitted_at IS NULL AND graded_at IS NULL AND score IS NULL AND grading_source IS NULL)
    OR (status='NEEDS_REVIEW' AND submitted_at IS NOT NULL AND graded_at IS NULL AND score IS NULL AND grading_source IS NULL)
    OR (status='GRADED' AND submitted_at IS NOT NULL AND graded_at IS NOT NULL AND score IS NOT NULL AND grading_source IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS quiz_attempt_answers (
  organization_id varchar(64) NOT NULL,
  attempt_id varchar(64) NOT NULL,
  assessment_id varchar(64) NOT NULL,
  published_revision integer NOT NULL,
  question_id varchar(64) NOT NULL,
  answer_value jsonb NOT NULL DEFAULT 'null'::jsonb CHECK (jsonb_typeof(answer_value) IN ('null','string','boolean')),
  awarded_points numeric(6,2) CHECK (awarded_points >= 0 AND awarded_points <= 9999.99),
  reviewed_by varchar(64),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,attempt_id,question_id),
  CONSTRAINT fk_quiz_answer_attempt FOREIGN KEY (organization_id,attempt_id,assessment_id,published_revision)
    REFERENCES quiz_attempts(organization_id,id,assessment_id,published_revision),
  CONSTRAINT fk_quiz_answer_question FOREIGN KEY (organization_id,assessment_id,published_revision,question_id)
    REFERENCES quiz_questions(organization_id,assessment_id,revision,question_id),
  CONSTRAINT fk_quiz_answer_reviewer FOREIGN KEY (reviewed_by,organization_id)
    REFERENCES organization_memberships(user_id,organization_id)
);

ALTER TABLE assessment_grades ADD COLUMN IF NOT EXISTS quiz_attempt_id varchar(64);
ALTER TABLE assessment_grades ADD COLUMN IF NOT EXISTS grading_source varchar(32) NOT NULL DEFAULT 'MANUAL';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='assessment_grades'::regclass AND conname='fk_grade_quiz_attempt') THEN
    ALTER TABLE assessment_grades ADD CONSTRAINT fk_grade_quiz_attempt
      FOREIGN KEY (organization_id,assessment_id,student_id,quiz_attempt_id)
      REFERENCES quiz_attempts(organization_id,assessment_id,student_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='assessment_grades'::regclass AND conname='ck_grade_quiz_source') THEN
    ALTER TABLE assessment_grades ADD CONSTRAINT ck_grade_quiz_source CHECK (
      (grading_source='MANUAL' AND quiz_attempt_id IS NULL)
      OR (grading_source='QUIZ_AUTO' AND quiz_attempt_id IS NOT NULL AND graded_by IS NULL)
      OR (grading_source='QUIZ_REVIEW' AND quiz_attempt_id IS NOT NULL AND graded_by IS NOT NULL)
    );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_quiz_course ON assessment_quizzes(organization_id,course_id);
CREATE INDEX IF NOT EXISTS idx_quiz_subject ON assessment_quizzes(organization_id,subject_id);
CREATE INDEX IF NOT EXISTS idx_quiz_classroom ON assessment_quizzes(organization_id,classroom_id);
CREATE INDEX IF NOT EXISTS idx_quiz_term ON assessment_quizzes(organization_id,term_id);
CREATE INDEX IF NOT EXISTS idx_quiz_year ON assessment_quizzes(organization_id,academic_year_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempt_student ON quiz_attempts(organization_id,student_id,started_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_quiz_review_queue ON quiz_attempts(organization_id,assessment_id,status,submitted_at,id);
CREATE INDEX IF NOT EXISTS idx_quiz_answer_question ON quiz_attempt_answers(organization_id,assessment_id,published_revision,question_id);
CREATE INDEX IF NOT EXISTS idx_quiz_answer_reviewer ON quiz_attempt_answers(reviewed_by,organization_id) WHERE reviewed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_grade_quiz_attempt ON assessment_grades(organization_id,quiz_attempt_id) WHERE quiz_attempt_id IS NOT NULL;

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['assessment_quizzes','quiz_questions','quiz_attempts','quiz_attempt_answers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I','tenant_isolation_' || target,target);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id = NULLIF(current_setting(''app.current_tenant_id'',true),'''')) WITH CHECK (organization_id = NULLIF(current_setting(''app.current_tenant_id'',true),''''))','tenant_isolation_' || target,target);
  END LOOP;
END $$;
