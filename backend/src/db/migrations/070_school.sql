-- 070: отрасль «Учебный центр» (направление school).
-- • Курс — что преподают и почём в месяц; группа — курс, учитель, дни и время занятий, кабинет.
-- • Ученик — общий клиент (customers) + родитель (имя и телефон): дети приходят без своего телефона.
-- • Запись в группу (school_enrollments): цена в месяц на момент записи (со скидкой), дата прихода и ухода.
-- • Начисление за месяц (school_charges): одна строка на запись и месяц. Пришёл или ушёл посреди месяца —
--   сумма по доле занятий, которые он застал. Изменённое вручную (болел, скидка) пересчёт не трогает.
-- • Оплата — обычный платёж в кассу (payments.source = 'tuition', school_enrollment_id): баланс записи =
--   оплачено − начислено; меньше нуля — долг за обучение (не путать с долгами клиентов за покупки).
-- • Занятие (school_lessons) — проведённое занятие группы в этот день: учитель и его оплата за занятие
--   на тот момент; отметки учеников — school_attendance.
-- • Оплата учителю — в зарплате: процент с оплат группы или фиксированная сумма за проведённое занятие.
-- Учитель — роль «master» (в салоне это мастер): права school.own открываются только при включённом school.

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_industry_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_industry_check
  CHECK (industry IN ('game_club', 'pc_club', 'billiard', 'salon', 'shop', 'cafe', 'hotel', 'school'));

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram', 'salon', 'cafe', 'shop', 'delivery', 'hotel', 'school']::text[]);

CREATE TABLE IF NOT EXISTS school_courses (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  monthly_price BIGINT NOT NULL CHECK (monthly_price >= 0),
  description   TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_school_courses_business ON school_courses (business_id);

CREATE TABLE IF NOT EXISTS school_groups (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  course_id     INTEGER NOT NULL REFERENCES school_courses(id),
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  teacher_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  room          TEXT NOT NULL DEFAULT '' CHECK (char_length(room) <= 40),
  -- Дни занятий: 0 — понедельник … 6 — воскресенье
  days          SMALLINT[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  starts_at     TIME NOT NULL,
  duration_min  INTEGER NOT NULL CHECK (duration_min BETWEEN 15 AND 480),
  -- Своя цена группы; NULL — цена курса
  monthly_price BIGINT CHECK (monthly_price IS NULL OR monthly_price >= 0),
  capacity      INTEGER CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 500),
  pay_kind      TEXT NOT NULL DEFAULT 'none' CHECK (pay_kind IN ('none', 'percent', 'lesson')),
  pay_value     BIGINT NOT NULL DEFAULT 0 CHECK (pay_value >= 0 AND (pay_kind <> 'percent' OR pay_value <= 100)),
  started_on    DATE NOT NULL,
  archived_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_school_groups_business ON school_groups (business_id);
CREATE INDEX IF NOT EXISTS idx_school_groups_course ON school_groups (course_id);
CREATE INDEX IF NOT EXISTS idx_school_groups_teacher ON school_groups (teacher_id);

CREATE TABLE IF NOT EXISTS school_students (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id   INTEGER NOT NULL UNIQUE REFERENCES customers(id),
  parent_name   TEXT NOT NULL DEFAULT '' CHECK (char_length(parent_name) <= 100),
  parent_phone  TEXT NOT NULL DEFAULT '' CHECK (char_length(parent_phone) <= 30),
  note          TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_school_students_business ON school_students (business_id);
CREATE INDEX IF NOT EXISTS idx_school_students_parent_phone ON school_students (business_id, parent_phone) WHERE parent_phone <> '';

CREATE TABLE IF NOT EXISTS school_enrollments (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  group_id      INTEGER NOT NULL REFERENCES school_groups(id),
  customer_id   INTEGER NOT NULL REFERENCES customers(id),
  monthly_price BIGINT NOT NULL CHECK (monthly_price >= 0),
  joined_on     DATE NOT NULL,
  left_on       DATE CHECK (left_on IS NULL OR left_on >= joined_on),
  note          TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_school_enrollments_business ON school_enrollments (business_id);
CREATE INDEX IF NOT EXISTS idx_school_enrollments_group ON school_enrollments (group_id);
CREATE INDEX IF NOT EXISTS idx_school_enrollments_customer ON school_enrollments (customer_id);
CREATE INDEX IF NOT EXISTS idx_school_enrollments_created_by ON school_enrollments (created_by);
-- В одной группе ученик записан один раз (пока не ушёл)
CREATE UNIQUE INDEX IF NOT EXISTS uq_school_enrollment_active ON school_enrollments (group_id, customer_id) WHERE left_on IS NULL;

CREATE TABLE IF NOT EXISTS school_charges (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  enrollment_id INTEGER NOT NULL REFERENCES school_enrollments(id) ON DELETE CASCADE,
  -- Первое число месяца
  month         DATE NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),
  amount        BIGINT NOT NULL CHECK (amount >= 0),
  -- Сколько занятий месяца ученик застал и сколько их всего — для пояснения суммы
  lessons       INTEGER NOT NULL DEFAULT 0,
  total_lessons INTEGER NOT NULL DEFAULT 0,
  manual        BOOLEAN NOT NULL DEFAULT false,
  note          TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  changed_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (enrollment_id, month)
);
CREATE INDEX IF NOT EXISTS idx_school_charges_business ON school_charges (business_id, month);
CREATE INDEX IF NOT EXISTS idx_school_charges_changed_by ON school_charges (changed_by);

CREATE TABLE IF NOT EXISTS school_lessons (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  group_id      INTEGER NOT NULL REFERENCES school_groups(id),
  lesson_date   DATE NOT NULL,
  teacher_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- Оплата учителю за это занятие на момент отметки (у группы «за занятие»), иначе 0
  pay           BIGINT NOT NULL DEFAULT 0 CHECK (pay >= 0),
  topic         TEXT NOT NULL DEFAULT '' CHECK (char_length(topic) <= 200),
  marked_by     INTEGER REFERENCES users(id),
  marked_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_id, lesson_date)
);
CREATE INDEX IF NOT EXISTS idx_school_lessons_business ON school_lessons (business_id, lesson_date);
CREATE INDEX IF NOT EXISTS idx_school_lessons_teacher ON school_lessons (teacher_id);
CREATE INDEX IF NOT EXISTS idx_school_lessons_marked_by ON school_lessons (marked_by);

CREATE TABLE IF NOT EXISTS school_attendance (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  lesson_id     INTEGER NOT NULL REFERENCES school_lessons(id) ON DELETE CASCADE,
  enrollment_id INTEGER NOT NULL REFERENCES school_enrollments(id) ON DELETE CASCADE,
  status        TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  UNIQUE (lesson_id, enrollment_id)
);
CREATE INDEX IF NOT EXISTS idx_school_attendance_business ON school_attendance (business_id);
CREATE INDEX IF NOT EXISTS idx_school_attendance_enrollment ON school_attendance (enrollment_id);

-- Оплата обучения — в общую кассу
ALTER TABLE payments ADD COLUMN IF NOT EXISTS school_enrollment_id INTEGER REFERENCES school_enrollments(id);
CREATE INDEX IF NOT EXISTS idx_payments_school_enrollment ON payments (school_enrollment_id) WHERE school_enrollment_id IS NOT NULL;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments ADD CONSTRAINT payments_source_check
  CHECK (source IN ('session', 'sale', 'debt', 'visit', 'stay', 'membership', 'tournament', 'tip', 'tuition'));

DO $$
DECLARE
  t TEXT;
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app')
     AND NOT pg_has_role(current_user, 'tillo_app', 'SET')
     AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  FOREACH t IN ARRAY ARRAY['school_courses', 'school_groups', 'school_students', 'school_enrollments', 'school_charges', 'school_lessons', 'school_attendance'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format(
          'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
             USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
             WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
