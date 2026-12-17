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
-- Tabel: units — unit formasi (RSUD / Puskesmas / PSC 119, dst.)
-- Nama unik — aplikasi menolak duplikasi unit (ON CONFLICT (name) DO NOTHING).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.units (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Tabel: examiner_unit_assignments — penugasan pewawancara per unit formasi.
-- M:N: satu unit boleh banyak pewawancara; satu pewawancara boleh banyak unit.
-- UNIQUE(examiner_id, unit_id) mencegah duplikat; status 'nonaktif' menahan
-- akses sementara tanpa menghapus penugasan.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.examiner_unit_assignments (
  id           TEXT PRIMARY KEY,
  examiner_id  TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  unit_id      TEXT NOT NULL REFERENCES testint.units(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif', 'nonaktif')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (examiner_id, unit_id)
);

-- ---------------------------------------------------------------------------
-- Tabel: applicant_unit_assignments — distribusi pelamar per unit formasi.
-- Satu pelamar satu unit penempatan (UNIQUE applicant_id); "pindahkan ke unit
-- lain" = perbarui unit pada baris yang sama; riwayat dicatat di audit_log.
-- assigned_by = akun Superadmin pelaksana.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.applicant_unit_assignments (
  id            TEXT PRIMARY KEY,
  applicant_id  TEXT NOT NULL UNIQUE REFERENCES testint.users(id) ON DELETE CASCADE,
  unit_id       TEXT NOT NULL REFERENCES testint.units(id) ON DELETE CASCADE,
  assigned_by   TEXT REFERENCES testint.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Tabel: audit_log — catatan aktivitas penting (pengguna, aksi, waktu,
-- data yang berubah dalam kolom details JSONB).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.audit_log (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT,
  actor_name  TEXT NOT NULL DEFAULT 'sistem',
  actor_role  TEXT,
  action      TEXT NOT NULL,          -- login, examiner_assign, examiner_status,
  entity      TEXT NOT NULL DEFAULT '',-- examiner_revoke, applicant_move, ...
  entity_id   TEXT,                    -- result_save, examiner_view_applicants, ...
  details     JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Tabel: sessions — sesi login server-side. Browser hanya menyimpan token
-- acak; database menyimpan SHA-256-nya sehingga sesi tidak bisa dipalsukan
-- dengan mengedit localStorage. Kedaluwarsa 7 hari.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at  TIMESTAMPTZ NOT NULL
);

-- ---------------------------------------------------------------------------
-- Kolom tambahan: jadwal wawancara opsional pada penugasan soal
-- ---------------------------------------------------------------------------
ALTER TABLE testint.assignments ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- Index untuk query dashboard
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ti_users_role      ON testint.users(role);
CREATE INDEX IF NOT EXISTS ti_assignments_p   ON testint.assignments(participant_id);
CREATE INDEX IF NOT EXISTS ti_results_p       ON testint.results(participant_id);
CREATE INDEX IF NOT EXISTS ti_results_status  ON testint.results(status);
CREATE INDEX IF NOT EXISTS ti_eua_examiner    ON testint.examiner_unit_assignments(examiner_id);
CREATE INDEX IF NOT EXISTS ti_eua_unit        ON testint.examiner_unit_assignments(unit_id);
CREATE INDEX IF NOT EXISTS ti_aua_applicant   ON testint.applicant_unit_assignments(applicant_id);
CREATE INDEX IF NOT EXISTS ti_aua_unit        ON testint.applicant_unit_assignments(unit_id);
CREATE INDEX IF NOT EXISTS ti_audit_time      ON testint.audit_log(created_at DESC);

-- ---------------------------------------------------------------------------
-- Pemetaan operasi UI → SQL (yang dipakai aplikasi):
--   login                      → SELECT users + INSERT sessions (token SHA-256)
--   kelola pengguna (CRUD)     → INSERT/UPDATE/DELETE testint.users
--   hapus peserta              → DELETE users (penugasan & hasil ikut: CASCADE)
--   hapus pertanyaan           → UPDATE assignments (filter jsonb), UPDATE
--                                results (scores - id, total dihitung ulang),
--                                lalu DELETE questions
--   kelola soal peserta        → INSERT ... ON CONFLICT (participant_id) DO UPDATE
--                                (+ kolom opsional scheduled_at)
--   simpan penilaian           → INSERT ... ON CONFLICT (participant_id) DO UPDATE
--                                (pewawancara divalidasi atas unit pelamar)
--   ekspor                     → SELECT semua tabel, dibundel di browser
--   penugasan pewawancara      → INSERT/UPDATE/DELETE examiner_unit_assignments
--                                (upsert per pasangan pewawancara × unit)
--   distribusi pelamar         → INSERT ... ON CONFLICT (applicant_id) DO UPDATE
--                                applicant_unit_assignments (individual/massal
--                                via unnest($1::text[]))
--   akses pewawancara          → setiap query pelamar pewawancara di-filter
--                                lewat JOIN examiner_unit_assignments (aktif)
--                                × applicant_unit_assignments di dalam SQL
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
