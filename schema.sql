-- ============================================================================
-- TEST-INT — Skema Database untuk Neon PostgreSQL (serverless)
-- Jalankan di Neon Console (SQL Editor) atau via psql.
-- Setelah skema dibuat, arahkan REST API ke database ini dan set
-- API_BASE di script.js (lihat README.md bagian "Migrasi ke Neon").
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tabel: users
-- Semua akun aplikasi: peserta, pewawancara, superadmin.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                 TEXT PRIMARY KEY,                       -- uid() dari frontend / gen_random_uuid()::text
  username           TEXT NOT NULL UNIQUE,
  password_hash      TEXT NOT NULL,                          -- WAJIB di-hash di server (bcrypt/argon2); JANGAN simpan plain
  role               TEXT NOT NULL CHECK (role IN ('peserta', 'pewawancara', 'superadmin')),
  name               TEXT NOT NULL,
  email              TEXT DEFAULT '',
  phone              TEXT DEFAULT '',
  address            TEXT DEFAULT '',
  education          TEXT DEFAULT '',
  photo              TEXT,                                   -- URL atau data URL foto profil
  biodata_completed  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Tabel: questions  (master list pertanyaan — dikelola Superadmin)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS questions (
  id          TEXT PRIMARY KEY,
  text        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Umum',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Tabel: assignments
-- Daftar pertanyaan yang diujikan (dicentang pewawancara) untuk tiap peserta.
-- Satu baris per peserta → UNIQUE(participant_id) untuk dukung upsert.
-- question_ids disimpan JSONB (array id questions), sesuai struktur frontend.
-- Alternatif yang lebih raleasional: tabel pivot assignment_questions
-- (assignment_id, question_id) — lihat komentar di akhir file.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assignments (
  id              TEXT PRIMARY KEY,
  participant_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  interviewer_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
  question_ids    JSONB NOT NULL DEFAULT '[]',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id)
);

-- ---------------------------------------------------------------------------
-- Tabel: results
-- Hasil penilaian wawancara: nilai per pertanyaan (JSONB), total (rata-rata
-- skala 0-100), catatan, dan status kelulusan. Satu baris per peserta.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS results (
  id              TEXT PRIMARY KEY,
  assignment_id   TEXT REFERENCES assignments(id) ON DELETE SET NULL,
  participant_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  interviewer_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
  scores          JSONB NOT NULL DEFAULT '{}',              -- {"<question_id>": 0..100}
  total           NUMERIC(5,2),                             -- rata-rata nilai
  notes           TEXT DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'menunggu'
                  CHECK (status IN ('menunggu', 'lulus', 'tidak_lulus')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id)
);

-- ---------------------------------------------------------------------------
-- Index untuk kebutuhan query dashboard
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_users_role          ON users(role);
CREATE INDEX IF NOT EXISTS idx_assignments_p       ON assignments(participant_id);
CREATE INDEX IF NOT EXISTS idx_results_p           ON results(participant_id);
CREATE INDEX IF NOT EXISTS idx_results_status      ON results(status);

-- ---------------------------------------------------------------------------
-- ALTERNATIF PIVOT (opsional, pengganti question_ids JSONB):
--
-- CREATE TABLE assignment_questions (
--   assignment_id  TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
--   question_id    TEXT NOT NULL REFERENCES questions(id)   ON DELETE CASCADE,
--   PRIMARY KEY (assignment_id, question_id)
-- );
--
-- Bila memakai pivot, ganti question_ids di API.saveAssignment menjadi
-- INSERT ... ON CONFLICT DO NOTHING / DELETE lalu INSERT ulang.
-- ---------------------------------------------------------------------------
