-- ============================================================================
-- TEST-INT — MIGRASI 002: Row Level Security (RLS) — lapisan pertahanan
--             kedua pada level DATABASE
-- ----------------------------------------------------------------------------
-- KONTEKS ARSITEKTUR (penting dibaca):
--   Aplikasi TEST-INT adalah web statis (GitHub Pages) yang terhubung LANGSUNG
--   ke PostgreSQL dengan SATU koneksi terbagi (role pemilik tabel, di Neon:
--   neondb_owner). Identitas pengguna aplikasi diresolve dari token sesi
--   (tabel testint.sessions, token tersimpan sebagai SHA-256) di setiap query
--   API — inilah lapisan pembatasan akses UTAMA: setiap query pewawancara
--   memfilter examiner_id = identitas sesi di dalam SQL-nya sendiri.
--
--   Karena koneksi utama memakai role PEMILIK tabel, Postgres membebaskan
--   pemilik dari RLS (kecuali FORCE) agar aplikasi tetap berjalan. Sementara
--   itu, kebijakan RLS di bawah ini diaktifkan untuk MENYIAPKAN lapisan
--   kedua: bila koneksi dilakukan dengan role pembaca khusus (non-owner),
--   database MENOLAK sendiri baris penilaian milik pewawancara lain walau
--   query-nya dibuat manual (mis. lewat psql/driver) — pewawancara hanya
--   melihat baris miliknya, dan identitas pewawancara dibaca dari
--   session variable `testint.user_id` yang di-set saat koneksi dibuat:
--       SET testint.user_id = '<users.id>';
--       SET testint.is_admin = 'on';   -- hanya untuk Superadmin
--
--   Untuk Supabase (bila suatu saat dimigrasikan), pola yang sama berlaku:
--   ganti current_setting('testint.user_id') dengan auth.uid() dan jalankan
--   kebijakan ini sebagai kebijakan RLS standar Supabase (role authenticated).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Aktifkan RLS pada tabel penilaian (tidak mengubah perilaku koneksi owner)
-- ---------------------------------------------------------------------------
ALTER TABLE testint.interview_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE testint.interview_scores   ENABLE ROW LEVEL SECURITY;
ALTER TABLE testint.interviewer_panel  ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. Helper: identitas sesi aplikasi / status admin dari session variable
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION testint.fn_current_user_id() RETURNS text
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(current_setting('testint.user_id', true), '');
$fn$;

CREATE OR REPLACE FUNCTION testint.fn_is_admin() RETURNS boolean
LANGUAGE sql STABLE AS $fn$
  SELECT COALESCE(NULLIF(current_setting('testint.is_admin', true), ''), 'off') = 'on';
$fn$;

-- ---------------------------------------------------------------------------
-- 3. KEBIJAKAN RLS interview_sessions
--    - Superadmin  : akses penuh (baca/tulis semua)
--    - Pewawancara : hanya baris miliknya sendiri (applicant_id × examiner_id)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS sess_admin_all ON testint.interview_sessions;
CREATE POLICY sess_admin_all ON testint.interview_sessions
  USING (testint.fn_is_admin())
  WITH CHECK (testint.fn_is_admin());

DROP POLICY IF EXISTS sess_owner_rw ON testint.interview_sessions;
CREATE POLICY sess_owner_rw ON testint.interview_sessions
  USING (examiner_id = testint.fn_current_user_id())
  WITH CHECK (examiner_id = testint.fn_current_user_id());

-- ---------------------------------------------------------------------------
-- 4. KEBIJAKAN RLS interview_scores — identik dengan sesi
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS score_admin_all ON testint.interview_scores;
CREATE POLICY score_admin_all ON testint.interview_scores
  USING (testint.fn_is_admin())
  WITH CHECK (testint.fn_is_admin());

DROP POLICY IF EXISTS score_owner_rw ON testint.interview_scores;
CREATE POLICY score_owner_rw ON testint.interview_scores
  USING (examiner_id = testint.fn_current_user_id())
  WITH CHECK (examiner_id = testint.fn_current_user_id());

-- ---------------------------------------------------------------------------
-- 5. KEBIJAKAN RLS interviewer_panel
--    Pewawancara hanya boleh MELIHAT keanggotaan panel miliknya; menambah/
--    menghapus panel adalah kewenangan Superadmin (INSERT/DELETE hanya admin).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS panel_admin_all ON testint.interviewer_panel;
CREATE POLICY panel_admin_all ON testint.interviewer_panel
  USING (testint.fn_is_admin())
  WITH CHECK (testint.fn_is_admin());

DROP POLICY IF EXISTS panel_owner_read ON testint.interviewer_panel;
CREATE POLICY panel_owner_read ON testint.interviewer_panel
  FOR SELECT
  USING (examiner_id = testint.fn_current_user_id());

-- ---------------------------------------------------------------------------
-- 6. Tabel master (kategori/pertanyaan): RLS siap untuk role pembaca khusus —
--    semua yang login berhak membaca; perubahan hanya Superadmin.
--    (Diarsitektirkan untuk penerapan berikutnya; koneksi owner saat ini
--    tetap membutuhkan akses tulis, jadi kebijakan tulis-disini dibuat
--    seragam dengan penilaian.)
-- ---------------------------------------------------------------------------
ALTER TABLE testint.question_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cat_read_all ON testint.question_categories;
CREATE POLICY cat_read_all ON testint.question_categories
  FOR SELECT
  USING (testint.fn_current_user_id() IS NOT NULL OR testint.fn_is_admin());

DROP POLICY IF EXISTS cat_admin_write ON testint.question_categories;
CREATE POLICY cat_admin_write ON testint.question_categories
  FOR ALL
  USING (testint.fn_is_admin())
  WITH CHECK (testint.fn_is_admin());
