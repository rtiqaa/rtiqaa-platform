-- Replace ID-only academic foreign keys with tenant-scoped references.
-- NOT VALID preserves existing rows for explicit preflight/remediation while
-- enforcing the organization boundary on all new and changed relationships.
--
-- grade_levels has a global primary key; this additional unique key allows
-- PostgreSQL to enforce (organization_id, id) as the referenced tenant key.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'grade_levels'::regclass
      AND conname = 'uq_grade_levels_org_id'
  ) THEN
    ALTER TABLE grade_levels
      ADD CONSTRAINT uq_grade_levels_org_id UNIQUE (organization_id, id);
  END IF;
END $$;

-- Remove the legacy single-column references before adding scoped equivalents.
ALTER TABLE classrooms DROP CONSTRAINT IF EXISTS classrooms_grade_level_id_fkey;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_subject_id_fkey;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_term_id_fkey;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_teacher_id_fkey;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_classroom_id_fkey;
ALTER TABLE teacher_assignments DROP CONSTRAINT IF EXISTS teacher_assignments_teacher_id_fkey;
ALTER TABLE teacher_assignments DROP CONSTRAINT IF EXISTS teacher_assignments_course_id_fkey;
ALTER TABLE teacher_assignments DROP CONSTRAINT IF EXISTS teacher_assignments_subject_id_fkey;
ALTER TABLE teacher_assignments DROP CONSTRAINT IF EXISTS teacher_assignments_classroom_id_fkey;
ALTER TABLE teacher_assignments DROP CONSTRAINT IF EXISTS teacher_assignments_academic_year_id_fkey;
ALTER TABLE student_enrollments DROP CONSTRAINT IF EXISTS student_enrollments_student_id_fkey;
ALTER TABLE student_enrollments DROP CONSTRAINT IF EXISTS student_enrollments_classroom_id_fkey;
ALTER TABLE student_enrollments DROP CONSTRAINT IF EXISTS student_enrollments_academic_year_id_fkey;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='classrooms'::regclass AND conname='fk_classrooms_grade_level_tenant') THEN
    ALTER TABLE classrooms ADD CONSTRAINT fk_classrooms_grade_level_tenant
      FOREIGN KEY (organization_id, grade_level_id)
      REFERENCES grade_levels (organization_id, id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='courses'::regclass AND conname='fk_courses_subject_tenant') THEN
    ALTER TABLE courses ADD CONSTRAINT fk_courses_subject_tenant
      FOREIGN KEY (organization_id, subject_id)
      REFERENCES subjects (organization_id, id) ON DELETE RESTRICT NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='courses'::regclass AND conname='fk_courses_term_tenant') THEN
    ALTER TABLE courses ADD CONSTRAINT fk_courses_term_tenant
      FOREIGN KEY (organization_id, term_id)
      REFERENCES terms (organization_id, id) ON DELETE RESTRICT NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='courses'::regclass AND conname='fk_courses_classroom_tenant') THEN
    ALTER TABLE courses ADD CONSTRAINT fk_courses_classroom_tenant
      FOREIGN KEY (organization_id, classroom_id)
      REFERENCES classrooms (organization_id, id) ON DELETE RESTRICT NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='courses'::regclass AND conname='fk_courses_teacher_membership') THEN
    ALTER TABLE courses ADD CONSTRAINT fk_courses_teacher_membership
      FOREIGN KEY (teacher_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id) ON DELETE RESTRICT NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='teacher_assignments'::regclass AND conname='fk_teacher_assignments_teacher_membership') THEN
    ALTER TABLE teacher_assignments ADD CONSTRAINT fk_teacher_assignments_teacher_membership
      FOREIGN KEY (teacher_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='teacher_assignments'::regclass AND conname='fk_teacher_assignments_course_tenant') THEN
    ALTER TABLE teacher_assignments ADD CONSTRAINT fk_teacher_assignments_course_tenant
      FOREIGN KEY (organization_id, course_id)
      REFERENCES courses (organization_id, id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='teacher_assignments'::regclass AND conname='fk_teacher_assignments_subject_tenant') THEN
    ALTER TABLE teacher_assignments ADD CONSTRAINT fk_teacher_assignments_subject_tenant
      FOREIGN KEY (organization_id, subject_id)
      REFERENCES subjects (organization_id, id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='teacher_assignments'::regclass AND conname='fk_teacher_assignments_classroom_tenant') THEN
    ALTER TABLE teacher_assignments ADD CONSTRAINT fk_teacher_assignments_classroom_tenant
      FOREIGN KEY (organization_id, classroom_id)
      REFERENCES classrooms (organization_id, id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='teacher_assignments'::regclass AND conname='fk_teacher_assignments_academic_year_tenant') THEN
    ALTER TABLE teacher_assignments ADD CONSTRAINT fk_teacher_assignments_academic_year_tenant
      FOREIGN KEY (organization_id, academic_year_id)
      REFERENCES academic_years (organization_id, id)
      ON DELETE SET NULL (academic_year_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_enrollments'::regclass AND conname='fk_student_enrollments_student_membership') THEN
    ALTER TABLE student_enrollments ADD CONSTRAINT fk_student_enrollments_student_membership
      FOREIGN KEY (student_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_enrollments'::regclass AND conname='fk_student_enrollments_classroom_tenant') THEN
    ALTER TABLE student_enrollments ADD CONSTRAINT fk_student_enrollments_classroom_tenant
      FOREIGN KEY (organization_id, classroom_id)
      REFERENCES classrooms (organization_id, id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_enrollments'::regclass AND conname='fk_student_enrollments_academic_year_tenant') THEN
    ALTER TABLE student_enrollments ADD CONSTRAINT fk_student_enrollments_academic_year_tenant
      FOREIGN KEY (organization_id, academic_year_id)
      REFERENCES academic_years (organization_id, id) ON DELETE CASCADE NOT VALID;
  END IF;
END $$;
