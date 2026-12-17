-- ============================================================================
-- TEST-INT — Skema Database Neon PostgreSQL (schema: testint)
-- ----------------------------------------------------------------------------
-- Aplikasi TEST-INT membuat skema ini SECARA OTOMATIS saat pertama kali
-- terhubung (CREATE SCHEMA/TABLE IF NOT EXISTS + seed data dummy bila kosong),
-- jadi menjalankan file ini secara manual TIDAK wajib.
--
-- File ini disediakan untuk: (a) dokumentasi struktur, (b) setup manual via
-- Neon Console (SQL Editor) atau psql bila diinginkan.
--
-- CATATAN PENTING:
-- - Database Neon ini juga berisi tabel aplikasi lain di schema `public`
--   (peserta, skill_materi, wawancara_*, settings, ...). TEST-INT memakai
--   schema terpisah `testint` agar tidak saling mengganggu.
-- - Kolom `password` menyimpan password demo sebagai teks polos sesuai
--   perilaku aplikasi demo. Untuk produksi: gunakan password_hash
--   (bcrypt/argon2) dan verifikasi di server, jangan di browser.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS testint;

-- ---------------------------------------------------------------------------
-- Tabel: users — semua akun aplikasi (peserta, pewawancara, superadmin)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.users (
  id                 TEXT PRIMARY KEY,          -- uid() dari aplikasi
  username           TEXT NOT NULL UNIQUE,
  password           TEXT NOT NULL,             -- DEMO: teks polos; produksi: password_hash + verifikasi server
  role               TEXT NOT NULL CHECK (role IN ('peserta', 'pewawancara', 'superadmin')),
  name               TEXT NOT NULL,
  email              TEXT DEFAULT '',
  phone              TEXT DEFAULT '',
  address            TEXT DEFAULT '',
  education          TEXT DEFAULT '',
  photo              TEXT,                      -- URL atau data URL foto profil (dikompresi di browser)
  biodata_completed  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Tabel: questions — master list pertanyaan (dikelola Superadmin)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.questions (
  id          TEXT PRIMARY KEY,
  text        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Umum',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Tabel: assignments — daftar pertanyaan yang diujikan per peserta.
-- Satu baris per peserta (UNIQUE participant_id) → INSERT ... ON CONFLICT
-- DO UPDATE (upsert), persis seperti perilaku API.saveAssignment di aplikasi.
-- question_ids: JSONB array id questions, sesuai struktur frontend.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.assignments (
  id              TEXT PRIMARY KEY,
  participant_id  TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  interviewer_id  TEXT REFERENCES testint.users(id) ON DELETE SET NULL,
  question_ids    JSONB NOT NULL DEFAULT '[]',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id)
);

-- ---------------------------------------------------------------------------
-- Tabel: results — hasil penilaian wawancara per peserta (upsert juga).
-- scores: JSONB {"<question_id>": 0..100}; total: REAL (angka rata-rata).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.results (
  id              TEXT PRIMARY KEY,
  assignment_id   TEXT REFERENCES testint.assignments(id) ON DELETE SET NULL,
  participant_id  TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  interviewer_id  TEXT REFERENCES testint.users(id) ON DELETE SET NULL,
  scores          JSONB NOT NULL DEFAULT '{}',
  total           REAL,
  notes           TEXT DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'menunggu'
                  CHECK (status IN ('menunggu', 'lulus', 'tidak_lulus')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id)
);

-- ---------------------------------------------------------------------------
-- Index untuk query dashboard
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ti_users_role      ON testint.users(role);
CREATE INDEX IF NOT EXISTS ti_assignments_p   ON testint.assignments(participant_id);
CREATE INDEX IF NOT EXISTS ti_results_p       ON testint.results(participant_id);
CREATE INDEX IF NOT EXISTS ti_results_status  ON testint.results(status);

-- ---------------------------------------------------------------------------
-- Pemetaan operasi UI → SQL (yang dipakai aplikasi):
--   login                      → SELECT ... WHERE lower(username)=lower($1)
--   kelola pengguna (CRUD)     → INSERT/UPDATE/DELETE testint.users
--   hapus peserta              → DELETE users (penugasan & hasil ikut: CASCADE)
--   hapus pertanyaan           → UPDATE assignments (filter jsonb), UPDATE
--                                results (scores - id, total dihitung ulang),
--                                lalu DELETE questions
--   kelola soal peserta        → INSERT ... ON CONFLICT (participant_id) DO UPDATE
--   simpan penilaian           → INSERT ... ON CONFLICT (participant_id) DO UPDATE
--   ekspor                     → SELECT semua tabel, dibundel di browser
-- ---------------------------------------------------------------------------
