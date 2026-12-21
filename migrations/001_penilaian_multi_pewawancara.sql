-- ============================================================================
-- TEST-INT — MIGRASI 001: Penilaian Wawancara Multi-Pewawancara +
--             Master Kategori & Pertanyaan
-- ----------------------------------------------------------------------------
-- Sifat migrasi: ADDITIF + IDEMPOTEN (aman dijalankan berulang, TIDAK
-- mengubah/menghapus data penilaian lama apa pun).
--   - Tabel lama (users, questions, assignments, results, units,
--     examiner_unit_assignments, applicant_unit_assignments,
--     applicant_profiles, audit_log, sessions) TIDAK disentuh datanya;
--     tabel `questions` hanya DITAMBAH kolom baru.
--   - Semua ID hasil seed deterministik + ON CONFLICT DO NOTHING, sehingga
--     tidak menimpa baris yang sudah ada.
-- Target: PostgreSQL (Neon), schema `testint`.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. MASTER KATEGORI PERTANYAAN (baru)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.question_categories (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL UNIQUE,
  description   TEXT NOT NULL DEFAULT '',
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- 2. PERLUASAN TABEL questions YANG SUDAH ADA (tanpa duplikasi tabel)
--    Kolom lama (id, text, category, created_at) tetap dipakai — kolom
--    `category` tetap berisi NAMA kategori agar seluruh fitur lama yang
--    membacanya tetap berjalan; kolom baru `category_id` menghubungkan ke
--    master kategori.
-- ---------------------------------------------------------------------------
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS category_id TEXT;
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS code TEXT;
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS weight NUMERIC(6,2) NOT NULL DEFAULT 1;
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS min_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS max_score INTEGER NOT NULL DEFAULT 100;
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS target_professions TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE testint.questions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $qcols$
BEGIN
  -- Kode pertanyaan unik (NULL boleh banyak — pertanyaan lama tanpa kode)
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_code_unique') THEN
    ALTER TABLE testint.questions ADD CONSTRAINT tiq_code_unique UNIQUE (code);
  END IF;
  -- Relasi ke master kategori; kategori hanya boleh dihapus bila kosong
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_category_fk') THEN
    ALTER TABLE testint.questions ADD CONSTRAINT tiq_category_fk
      FOREIGN KEY (category_id) REFERENCES testint.question_categories(id)
      ON DELETE RESTRICT;
  END IF;
  -- Bobot & rentang skor wajib masuk akal
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_weight_ck') THEN
    ALTER TABLE testint.questions ADD CONSTRAINT tiq_weight_ck CHECK (weight >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_range_ck') THEN
    ALTER TABLE testint.questions ADD CONSTRAINT tiq_range_ck CHECK (max_score >= min_score);
  END IF;
END $qcols$;

CREATE INDEX IF NOT EXISTS tiq_category  ON testint.questions(category_id);
CREATE INDEX IF NOT EXISTS tiq_active    ON testint.questions(is_active);

-- ---------------------------------------------------------------------------
-- 3. PANEL PEWAWANCARA PER PELAMAR (baru) — maksimal 3 pewawancara/pelamar
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.interviewer_panel (
  id           TEXT PRIMARY KEY,
  applicant_id TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  examiner_id  TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  assigned_by  TEXT REFERENCES testint.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (applicant_id, examiner_id)   -- cegah pewawancara sama dobel
);

CREATE INDEX IF NOT EXISTS ti_panel_apl ON testint.interviewer_panel(applicant_id);
CREATE INDEX IF NOT EXISTS ti_panel_ex  ON testint.interviewer_panel(examiner_id);

-- Batas keras di DATABASE: maksimal 3 pewawancara untuk satu pelamar.
CREATE OR REPLACE FUNCTION testint.fn_panel_max3() RETURNS trigger AS $panel$
BEGIN
  IF NEW.applicant_id IS NULL OR NEW.examiner_id IS NULL THEN
    RAISE EXCEPTION 'Panel pewawancara wajib mengisi applicant_id dan examiner_id.';
  END IF;
  IF (SELECT count(*)::int FROM testint.interviewer_panel
      WHERE applicant_id = NEW.applicant_id) >= 3
     AND NOT EXISTS (SELECT 1 FROM testint.interviewer_panel
                     WHERE applicant_id = NEW.applicant_id
                       AND examiner_id  = NEW.examiner_id) THEN
    RAISE EXCEPTION 'Satu pelamar maksimal ditugaskan kepada 3 pewawancara.';
  END IF;
  RETURN NEW;
END $panel$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_panel_max3 ON testint.interviewer_panel;
CREATE TRIGGER trg_panel_max3
  BEFORE INSERT OR UPDATE OF applicant_id, examiner_id
  ON testint.interviewer_panel
  FOR EACH ROW EXECUTE FUNCTION testint.fn_panel_max3();

-- ---------------------------------------------------------------------------
-- 4. SESI PENILAIAN PER (PELAMAR × PEWAWANCARA) (baru)
--    Satu pewawancara TEPAT satu baris per pelamar → data ketiga pewawancara
--    tersimpan terpisah dan tidak saling menimpa.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.interview_sessions (
  id             TEXT PRIMARY KEY,
  applicant_id   TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  examiner_id    TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final')),
  notes          TEXT NOT NULL DEFAULT '',           -- catatan/rekomendasi umum milik pewawancara
  recommendation TEXT CHECK (recommendation IS NULL OR recommendation IN ('lulus','tidak_lulus')),
  total_score    NUMERIC(6,2),                       -- nilai akhir pewawancara (terisi saat finalisasi)
  weight_sum     NUMERIC(9,2),                       -- jumlah bobot yang dipakai (audit perhitungan)
  finalized_at   TIMESTAMPTZ,
  reopened_by    TEXT REFERENCES testint.users(id) ON DELETE SET NULL,
  reopened_at    TIMESTAMPTZ,
  reopen_reason  TEXT NOT NULL DEFAULT '',
  reopen_count   INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (applicant_id, examiner_id)   -- cegah satu pewawancara menilai pelamar sama dua kali
);

CREATE INDEX IF NOT EXISTS ti_sess_apl ON testint.interview_sessions(applicant_id);
CREATE INDEX IF NOT EXISTS ti_sess_ex  ON testint.interview_sessions(examiner_id);
CREATE INDEX IF NOT EXISTS ti_sess_st  ON testint.interview_sessions(status);

-- ---------------------------------------------------------------------------
-- 5. DETAIL SKOR PER (PELAMAR × PEWAWANCARA × PERTANYAAN) (baru)
--    UNIQUE(applicant_id, examiner_id, question_id) → refresh/login ulang
--    tidak menghasilkan duplikasi (upsert ON CONFLICT).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS testint.interview_scores (
  id           TEXT PRIMARY KEY,
  session_id   TEXT REFERENCES testint.interview_sessions(id) ON DELETE CASCADE,
  applicant_id TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  examiner_id  TEXT NOT NULL REFERENCES testint.users(id) ON DELETE CASCADE,
  question_id  TEXT NOT NULL REFERENCES testint.questions(id) ON DELETE CASCADE,
  score        NUMERIC(6,2) NOT NULL,
  note         TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (applicant_id, examiner_id, question_id)
);

CREATE INDEX IF NOT EXISTS ti_score_apl ON testint.interview_scores(applicant_id);
CREATE INDEX IF NOT EXISTS ti_score_ex  ON testint.interview_scores(examiner_id);
CREATE INDEX IF NOT EXISTS ti_score_q   ON testint.interview_scores(question_id);

-- ---------------------------------------------------------------------------
-- 6. SEED 15 KATEGORI (id deterministik kat-01..kat-15, ON CONFLICT DO NOTHING)
-- ---------------------------------------------------------------------------
INSERT INTO testint.question_categories (id, code, name, description, display_order)
VALUES
  ('kat-01','KAT-01','Integritas dan Kejujuran',
   'Menilai kejujuran, keberpihakan pada nilai etik, kerahasiaan, dan sikap tidak toleran terhadap pelanggaran.',1),
  ('kat-02','KAT-02','Loyalitas dan Komitmen Pengabdian',
   'Menilai kesetiaan pada instansi, kesediaan menyelesaikan masa penugasan, dan komitmen mengabdi di daerah penempatan.',2),
  ('kat-03','KAT-03','Motivasi dan Etos Kerja',
   'Menilai dorongan mengikuti seleksi, semangat kerja, dan inisiatif pengembangan diri selama penugasan.',3),
  ('kat-04','KAT-04','Kemampuan Komunikasi',
   'Menilai kemampuan menyampaikan informasi medis secara tepat, empatik, dan mudah dipahami pasien maupun rekan kerja.',4),
  ('kat-05','KAT-05','Kemampuan Berbahasa',
   'Menilai penguasaan bahasa Indonesia formal/laporan tertulis serta penyesuaian bahasa dengan masyarakat setempat.',5),
  ('kat-06','KAT-06','Kompetensi Dasar Sesuai Profesi',
   'Menilai penguasaan kewenangan, standar kompetensi, etika profesi, dan ruang lingkup praktik sesuai profesi pelamar.',6),
  ('kat-07','KAT-07','Wawasan dan Pengetahuan Umum',
   'Menilai pengetahuan umum, wawasan kebangsaan, dan pemahaman konteks wilayah penempatan.',7),
  ('kat-08','KAT-08','Pemecahan Masalah dan Pengambilan Keputusan',
   'Menilai ketepatan analisis masalah, tindakan prioritas, dan keputusan pada kondisi terbatas/mendesak.',8),
  ('kat-09','KAT-09','Kerja Sama Tim dan Kolaborasi',
   'Menilai kemampuan bekerja lintas profesi, menghargai peran tim, dan menyelesaikan perbedaan pendapat.',9),
  ('kat-10','KAT-10','Adaptasi dan Fleksibilitas',
   'Menilai kecepatan beradaptasi dengan lingkungan, budaya kerja, dan keterbatasan fasilitas di unit penempatan.',10),
  ('kat-11','KAT-11','Disiplin dan Tanggung Jawab',
   'Menilai kedisiplinan waktu, kepatuhan pada aturan, dan tanggung jawab atas tugas yang diemban.',11),
  ('kat-12','KAT-12','Orientasi Pelayanan dan Empati',
   'Menilai fokus pada kepuasan pelayanan, kesabaran, dan kepekaan terhadap keluhan pasien/keluarga.',12),
  ('kat-13','KAT-13','Kepemimpinan dan Inisiatif',
   'Menilai kemampuan memimpin kegiatan, mengoordinasikan tim, dan mengambil inisiatif perbaikan pelayanan.',13),
  ('kat-14','KAT-14','Kesiapan Penempatan dan Pengabdian di Daerah',
   'Menilai kesiapan diri dan keluarga untuk ditempatkan di daerah penugasan serta rencana kontribusi di sana.',14),
  ('kat-15','KAT-15','Pemahaman Regulasi dan Etika Profesi',
   'Menilai pemahaman regulasi praktik (UU Kesehatan, PP, KKI/per-organisasi profesi) dan penerapan kode etik.',15)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 7. SEED PERTANYAAN AWAL PER KATEGORI (id deterministik qk-xx-y)
--    target_professions: '{}' = semua profesi; array berisi nama profesi =
--    khusus profesi tersebut. Bobot default 1 (tanpa bobot = rata-rata).
--    Skala skor 0–100 per pertanyaan.
-- ---------------------------------------------------------------------------
INSERT INTO testint.questions
  (id, code, text, category, category_id, description, weight, min_score, max_score,
   display_order, target_professions, is_active)
VALUES
  -- KAT-01 Integritas dan Kejujuran
  ('qk-01-1','Q-0001','Bagaimana Anda menyikapi apabila menemukan rekan kerja yang melakukan pelanggaran etika profesi?',
   'Integritas dan Kejujuran','kat-01',
   'Indikator: menyebutkan alur pelaporan, tidak melindungi pelanggaran, memahami kanal pelaporan internal.',1,0,100,1,'{}',TRUE),
  ('qk-01-2','Q-0002','Apa yang akan Anda lakukan apabila diminta melakukan tindakan yang bertentangan dengan standar profesi?',
   'Integritas dan Kejujuran','kat-01',
   'Indikator: menolak dengan alasan standar, menawarkan alternatif sesuai standar, mencatat dan melaporkan.',1,0,100,2,'{}',TRUE),
  ('qk-01-3','Q-0003','Bagaimana Anda menjaga kerahasiaan informasi dan data pasien?',
   'Integritas dan Kejujuran','kat-01',
   'Indikator: memahami kerahasiaan rekam medis, tidak menyebarluaskan data, praktik penyimpanan data yang aman.',1,0,100,3,'{}',TRUE),

  -- KAT-02 Loyalitas dan Komitmen Pengabdian
  ('qk-02-1','Q-0004','Apa alasan Anda mengikuti program Penugasan Khusus Tenaga Medis dan Tenaga Kesehatan di Kabupaten Kutai Kartanegara?',
   'Loyalitas dan Komitmen Pengabdian','kat-02',
   'Indikator: motivasi pengabdian yang rasional, pemahaman program, bukan alasan semata administratif.',1,0,100,1,'{}',TRUE),
  ('qk-02-2','Q-0005','Apakah Anda bersedia ditempatkan di wilayah yang jauh dari pusat perkotaan?',
   'Loyalitas dan Komitmen Pengabdian','kat-02',
   'Indikator: kesediaan tegas disertai pertimbangan realistis dan rencana logistik pribadi.',1,0,100,2,'{}',TRUE),
  ('qk-02-3','Q-0006','Bagaimana komitmen Anda apabila ditempatkan di fasilitas pelayanan kesehatan dengan keterbatasan sarana dan prasarana?',
   'Loyalitas dan Komitmen Pengabdian','kat-02',
   'Indikator: sikap realistis, strategi kerja dengan sarana terbatas, tidak menuntut kondisi ideal.',1,0,100,3,'{}',TRUE),
  ('qk-02-4','Q-0007','Apakah Anda bersedia menyelesaikan masa penugasan sesuai ketentuan yang berlaku?',
   'Loyalitas dan Komitmen Pengabdian','kat-02',
   'Indikator: komitmen menyelesaikan masa penugasan, memahami konsekuensi pembatalan penugasan.',1,0,100,4,'{}',TRUE),
  ('qk-02-5','Q-0008','Bagaimana sikap Anda apabila mendapatkan penugasan di luar lokasi yang menjadi pilihan awal?',
   'Loyalitas dan Komitmen Pengabdian','kat-02',
   'Indikator: menerima keputusan instansi, tetap profesional, tidak menolak dengan alasan subjektif.',1,0,100,5,'{}',TRUE),

  -- KAT-03 Motivasi dan Etos Kerja
  ('qk-03-1','Q-0009','Mengapa Anda memilih mengabdi di instansi pemerintah daerah, dan apa target Anda selama masa penugasan?',
   'Motivasi dan Etos Kerja','kat-03',
   'Indikator: motivasi berorientasi pelayanan publik, target pengembangan diri dan pelayanan yang konkret.',1,0,100,1,'{}',TRUE),
  ('qk-03-2','Q-0010','Bagaimana Anda mempertahankan produktivitas ketika bekerja di bawah tekanan?',
   'Motivasi dan Etos Kerja','kat-03',
   'Indikator: strategi manajemen stres, pengaturan prioritas, contoh nyata pengalaman.',1,0,100,2,'{}',TRUE),
  ('qk-03-3','Q-0011','Ceritakan rencana pengembangan kompetensi Anda selama masa penugasan.',
   'Motivasi dan Etos Kerja','kat-03',
   'Indikator: rencana belajar berkelanjutan (pelatihan, STS/sertifikasi, supervisi klinis).',1,0,100,3,'{}',TRUE),

  -- KAT-04 Kemampuan Komunikasi
  ('qk-04-1','Q-0012','Bagaimana cara Anda menjelaskan kondisi pasien kepada keluarga pasien yang sulit memahami informasi medis?',
   'Kemampuan Komunikasi','kat-04',
   'Indikator: bahasa sederhana, memastikan pemahaman (teach-back), empati.',1,0,100,1,'{}',TRUE),
  ('qk-04-2','Q-0013','Bagaimana Anda menghadapi pasien atau keluarga pasien yang sedang marah?',
   'Kemampuan Komunikasi','kat-04',
   'Indikator: tetap tenang, mendengarkan aktif, deeskalasi, menindaklanjuti keluhan.',1,0,100,2,'{}',TRUE),
  ('qk-04-3','Q-0014','Bagaimana cara Anda membangun komunikasi efektif dengan tenaga kesehatan lainnya?',
   'Kemampuan Komunikasi','kat-04',
   'Indikator: serah terima terstruktur (SBAR), rapat tim, hirarki komunikasi yang sehat.',1,0,100,3,'{}',TRUE),

  -- KAT-05 Kemampuan Berbahasa
  ('qk-05-1','Q-0015','Bagaimana kemampuan Anda menyusun laporan pelayanan tertulis yang jelas dan sistematis?',
   'Kemampuan Berbahasa','kat-05',
   'Indikator: struktur laporan, ketepatan istilah, pengalaman menyusun laporan kasus/kegiatan.',1,0,100,1,'{}',TRUE),
  ('qk-05-2','Q-0016','Bagaimana Anda menyesuaikan bahasa saat melayani masyarakat yang lebih familiar dengan bahasa daerah?',
   'Kemampuan Berbahasa','kat-05',
   'Indikator: kesediaan beradaptasi bahasa, menghindari jargon medis, melibatkan penerjemah/teman sejawat bila perlu.',1,0,100,2,'{}',TRUE),

  -- KAT-06 Kompetensi Dasar Sesuai Profesi (umum untuk semua profesi)
  ('qk-06-0a','Q-0017','Jelaskan standar kompetensi, kewenangan praktik, dan batas tindakan sesuai profesi Anda.',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: memahami ruang lingkup praktik, tidak melampaui kewenangan, rujukan yang tepat.',1,0,100,1,'{}',TRUE),
  ('qk-06-0b','Q-0018','Bagaimana Anda menjaga mutu dan keselamatan pasien sesuai standar profesi di unit kerja dengan sarana terbatas?',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: prioritas keselamatan pasien, SOP adaptif, pelaporan insiden.',1,0,100,2,'{}',TRUE),
  -- KAT-06 khusus per profesi
  ('qk-06-dr','Q-0019','Jelaskan penatalaksanaan satu kasus kegawatdarurat yang paling sering Anda tangani di fasilitas tingkat pertama.',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: algoritma ATLS/APN yang benar, keputusan rujukan, dokumentasi.',1,0,100,3,'{Dokter}',TRUE),
  ('qk-06-dg','Q-0020','Jelaskan penanganan kegawatdaruratan bidang gigi dan mulut di fasilitas dengan sarana terbatas.',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: penanganan awal yang benar, indikasi rujukan, pencegahan infeksi.',1,0,100,3,'{Dokter Gigi}',TRUE),
  ('qk-06-pr','Q-0021','Jelaskan asesmen keperawatan dan implementasi intervensi pada pasien dengan risiko tinggi.',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: metode asesmen (DDL/HD), prioritas masalah, evaluasi intervensi.',1,0,100,3,'{Perawat}',TRUE),
  ('qk-06-bd','Q-0022','Jelaskan langkah penanganan kegawatdaruratan obstetri-neonatal dasar yang Anda kuasai.',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: APN/resusitasi bayi baru lahir, kriteria rujukan, dokumentasi persalinan.',1,0,100,3,'{Bidan}',TRUE),
  ('qk-06-ap','Q-0023','Bagaimana Anda mengelola obat pada fasilitas dengan stok terbatas agar pelayanan tetap aman?',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: manajemen stok, substitusi rasional, farmakovigilans.',1,0,100,3,'{Apoteker}',TRUE),
  ('qk-06-te','Q-0024','Bagaimana Anda merawat dan memelihara alat elektromedis vital agar selalu siap pakai?',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: jadwal pemeliharaan preventif, penanganan kerusakan, kalibrasi.',1,0,100,3,'{Teknisi Elektromedis}',TRUE),
  ('qk-06-fi','Q-0025','Jelaskan program rehabilitasi yang Anda susun untuk pasien pasca-stroke di tingkat puskesmas.',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: asesmen fungsi, program bertahap realistis, edukasi keluarga.',1,0,100,3,'{Fisioterapis}',TRUE),
  ('qk-06-an','Q-0026','Jelaskan persiapan alat dan pemantauan pasien sebelum dan sesudah tindakan anestesi.',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: checklist alat, monitoring standar, penanganan komplikasi awal.',1,0,100,3,'{Penata Anestesi}',TRUE),
  ('qk-06-ra','Q-0027','Bagaimana Anda menerapkan prinsip proteksi radiasi bagi pasien, petugas, dan lingkungan?',
   'Kompetensi Dasar Sesuai Profesi','kat-06',
   'Indikator: ALARA, pelindung, pembatasan repetisi eksposur.',1,0,100,3,'{Radiografer}',TRUE),

  -- KAT-07 Wawasan dan Pengetahuan Umum
  ('qk-07-1','Q-0028','Apa yang Anda ketahui tentang Kabupaten Kutai Kartanegara dan tantangan pelayanan kesehatannya?',
   'Wawasan dan Pengetahuan Umum','kat-07',
   'Indikator: pengetahuan dasar wilayah, sebaran fasilitas, isu pelayanan daerah.',1,0,100,1,'{}',TRUE),
  ('qk-07-2','Q-0029','Apa peran tenaga kesehatan dalam mendukung tujuan pembangunan kesehatan nasional?',
   'Wawasan dan Pengetahuan Umum','kat-07',
   'Indikator: memahami transformasi primer, indikator kesehatan dasar.',1,0,100,2,'{}',TRUE),

  -- KAT-08 Pemecahan Masalah dan Pengambilan Keputusan
  ('qk-08-1','Q-0030','Berikan contoh masalah pelayanan yang pernah Anda selesaikan dengan sumber daya terbatas.',
   'Pemecahan Masalah dan Pengambilan Keputusan','kat-08',
   'Indikator: identifikasi akar masalah, langkah solusi, hasil yang terukur.',1,0,100,1,'{}',TRUE),
  ('qk-08-2','Q-0031','Apa yang Anda lakukan bila alat utama rusak saat pasien membutuhkan pemeriksaan mendesak?',
   'Pemecahan Masalah dan Pengambilan Keputusan','kat-08',
   'Indikator: prioritas keselamatan pasien, alternatif alat/rujukan, pelaporan kerusakan.',1,0,100,2,'{}',TRUE),

  -- KAT-09 Kerja Sama Tim dan Kolaborasi
  ('qk-09-1','Q-0032','Bagaimana Anda bekerja bersama profesi lain dalam tim pelayanan kesehatan?',
   'Kerja Sama Tim dan Kolaborasi','kat-09',
   'Indikator: menghargai peran tiap profesi, komunikasi terstruktur, kolaborasi kasus.',1,0,100,1,'{}',TRUE),
  ('qk-09-2','Q-0033','Ceritakan pengalaman Anda menyelesaikan perbedaan pendapat dalam tim kerja.',
   'Kerja Sama Tim dan Kolaborasi','kat-09',
   'Indikator: fokus pada kepentingan pasien, mediasi, kesepakatan berbasis data.',1,0,100,2,'{}',TRUE),

  -- KAT-10 Adaptasi dan Fleksibilitas
  ('qk-10-1','Q-0034','Bagaimana cara Anda beradaptasi dengan budaya kerja dan lingkungan sosial baru di daerah penugasan?',
   'Adaptasi dan Fleksibilitas','kat-10',
   'Indikator: strategi adaptasi konkret, sikap terbuka terhadap budaya lokal.',1,0,100,1,'{}',TRUE),
  ('qk-10-2','Q-0035','Ceritakan pengalaman Anda bekerja di lingkungan dengan keterbatasan fasilitas atau tenaga.',
   'Adaptasi dan Fleksibilitas','kat-10',
   'Indikator: contoh nyata, penyesuaian cara kerja, tetap menjaga mutu.',1,0,100,2,'{}',TRUE),

  -- KAT-11 Disiplin dan Tanggung Jawab
  ('qk-11-1','Q-0036','Bagaimana Anda menjaga kedisiplinan hadir dan pemberian pelayanan sesuai jam kerja di daerah penugasan?',
   'Disiplin dan Tanggung Jawab','kat-11',
   'Indikator: kepatuhan jam kerja/sk jadwal piket, komitmen saat tugas luar.',1,0,100,1,'{}',TRUE),
  ('qk-11-2','Q-0037','Apa yang Anda lakukan bila rekan kerja yang sejadwal tidak hadir pada saat bertugas?',
   'Disiplin dan Tanggung Jawab','kat-11',
   'Indikator: solusi jaga pelayanan, koordinasi atasan, dokumentasi kejadian.',1,0,100,2,'{}',TRUE),

  -- KAT-12 Orientasi Pelayanan dan Empati
  ('qk-12-1','Q-0038','Bagaimana Anda menangani keluhan pasien atas pelayanan yang dianggap lambat?',
   'Orientasi Pelayanan dan Empati','kat-12',
   'Indikator: empati, komunikasi penjelasan, perbaikan alur pelayanan.',1,0,100,1,'{}',TRUE),
  ('qk-12-2','Q-0039','Berikan contoh bentuk empati Anda dalam melayani pasien dari kelompok rentan.',
   'Orientasi Pelayanan dan Empati','kat-12',
   'Indikator: contoh konkret (lansia, ibu, penyandang disabilitas, kemiskinan).',1,0,100,2,'{}',TRUE),

  -- KAT-13 Kepemimpinan dan Inisiatif
  ('qk-13-1','Q-0040','Ceritakan pengalaman Anda memimpin atau mengoordinasikan kegiatan kesehatan.',
   'Kepemimpinan dan Inisiatif','kat-13',
   'Indikator: peran nyata, pembagian tugas, pencapaian kegiatan.',1,0,100,1,'{}',TRUE),
  ('qk-13-2','Q-0041','Inisiatif apa yang pernah Anda ambil untuk memperbaiki pelayanan tanpa diminta atasan?',
   'Kepemimpinan dan Inisiatif','kat-13',
   'Indikator: inisiatif berbasis data, hasil perbaikan, keberlanjutan.',1,0,100,2,'{}',TRUE),

  -- KAT-14 Kesiapan Penempatan dan Pengabdian di Daerah
  ('qk-14-1','Q-0042','Sejauh mana kesiapan diri dan keluarga Anda mengikuti penugasan di daerah, termasuk rencana hunian dan transportasi?',
   'Kesiapan Penempatan dan Pengabdian di Daerah','kat-14',
   'Indikator: kesiapan realistis, rencana logistik keluarga, komitmen tinggal selama penugasan.',1,0,100,1,'{}',TRUE),
  ('qk-14-2','Q-0043','Apa rencana kontribusi Anda bagi masyarakat setempat selama masa penugasan?',
   'Kesiapan Penempatan dan Pengabdian di Daerah','kat-14',
   'Indikator: rencana kontribusi sesuai profesi (UKS, promotif-preventif, pelayanan poli).',1,0,100,2,'{}',TRUE),

  -- KAT-15 Pemahaman Regulasi dan Etika Profesi
  ('qk-15-1','Q-0044','Apa yang Anda ketahui tentang regulasi yang mengatur praktik profesi Anda (UU Kesehatan, PP, aturan organisasi profesi)?',
   'Pemahaman Regulasi dan Etika Profesi','kat-15',
   'Indikator: menyebut regulasi yang relevan, memahami kewajiban registrasi/lisensi/STR.',1,0,100,1,'{}',TRUE),
  ('qk-15-2','Q-0045','Bagaimana Anda bersikap bila ada instruksi kerja yang bertentangan dengan kode etik profesi?',
   'Pemahaman Regulasi dan Etika Profesi','kat-15',
   'Indikator: komunikasi asertif, tidak melaksanakan instruksi melanggar etik, jalur pelaporan.',1,0,100,2,'{}',TRUE)
ON CONFLICT (id) DO NOTHING;
