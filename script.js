'use strict';

/* ============================================================================
   TEST-INT — Sistem Tes Wawancara (vanilla JS, tanpa framework)
   ----------------------------------------------------------------------------
   DATABASE: PostgreSQL serverless NEON — TERHUBUNG LANGSUNG dari browser.
   - Driver resmi @neondatabase/serverless sudah di-vendor ke
     ./vendor/neon-serverless.mjs (fallback CDN bila file tidak ada).
   - Saat pertama terhubung, aplikasi MEMBUAT SKEMA `testint` (CREATE TABLE
     IF NOT EXISTS) dan mengisi data dummy bila tabel masih kosong —
     idempoten, aman dijalankan berulang.
   - Semua operasi (login, CRUD, penilaian, ekspor) adalah query SQL nyata
     ke Neon melalui objek `API` di bawah. Mode koneksi: HTTP (fetch) dengan
     fallback otomatis ke WebSocket (protokol pg over wss, kebal CORS).
   - Database Neon yang dipakai juga berisi tabel aplikasi lain pada schema
     `public`; TEST-INT memakai schema terpisah `testint` agar tidak saling
     mengganggu.
   - PERINGATAN KEAMANAN: connection string tertanam di file sisi klien dan
     dapat dilihat semua pengunjung halaman. Untuk produksi, lindungi dengan
     backend proxy (REST API), batasi hak akses role Neon, dan hash password
     di server (bcrypt/argon2).
   ============================================================================ */

/* ============================== KONSTANTA ============================== */

const SESSION_KEY = 'testint_session'; // key localStorage sesi login (bukan data aplikasi)
const PHOTO_MAX   = 2 * 1024 * 1024;   // ukuran maks. file foto profil (2 MB)
const PHOTO_DIM   = 512;               // sisi maks. foto setelah dikompresi (px)
const PPHOTO_W    = 400;               // lebar pasfoto profil pelamar (px) — rasio 4×6 cm (2:3)
const PPHOTO_H    = 600;               // tinggi pasfoto profil pelamar (px) — rasio 4×6 cm (2:3)

// ---------- KONFIG NEON ----------
// Connection string database Neon (disediakan pemilik database).
const NEON_CONNECTION_STRING =
  'postgresql://neondb_owner:npg_4izZURADnc1M@ep-billowing-heart-biksiv7s-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

// Schema PostgreSQL khusus TEST-INT di database Neon tersebut.
const DB_SCHEMA = 'testint';

// Sumber driver @neondatabase/serverless (dicoba berurutan; file pertama
// di-vendor lokal agar aplikasi tetap jalan tanpa CDN).
const NEON_DRIVER_URLS = [
  './vendor/neon-serverless.mjs',
  'https://esm.sh/@neondatabase/serverless?bundle',
  'https://esm.sh/@neondatabase/serverless',
];

const ROLE_LABEL = {
  peserta: 'Peserta',
  pewawancara: 'Pewawancara',
  superadmin: 'Superadmin',
};

const STATUS_LABEL = {
  menunggu: 'Menunggu Penilaian',
  lulus: 'Lulus',
  tidak_lulus: 'Tidak Lulus',
};

/* ============================== HELPER ============================== */

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const nowISO = () => new Date().toISOString();

const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

const fmtDate = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) +
    ' ' + d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
};

const initials = (name = '?') => {
  const w = String(name).trim().split(/\s+/).filter(Boolean);
  return (w.slice(0, 2).map(x => x[0].toUpperCase()).join('')) || '?';
};

// Avatar inisial sebagai SVG data-URI (untuk data dummy tanpa foto)
const initialsAvatarURI = (name, bg = '#194A86') => {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'>" +
    "<rect width='240' height='240' fill='" + bg + "'/>" +
    "<text x='120' y='152' font-family='Arial, sans-serif' font-size='84' font-weight='bold' " +
    "fill='#FFFFFF' text-anchor='middle'>" + initials(name) + '</text></svg>';
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
};

// Rata-rata dari daftar angka (abaikan null/NaN); null bila kosong
const avgOf = (nums) => {
  const v = (nums || []).filter(n => typeof n === 'number' && !Number.isNaN(n));
  if (!v.length) return null;
  return Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100;
};

const show = (el) => el && el.classList.remove('hidden');
const hide = (el) => el && el.classList.add('hidden');

/* ============================== LOGO & IKON ============================== */

// Logo dibuat sebagai fungsi agar tiap instansi punya id gradient unik
// (id duplikat pada SVG inline dapat membuat referensi url(#...) gagal).
let __logoSeq = 0;
function logoSVG() {
  __logoSeq += 1;
  const g = 'ti-grad-' + __logoSeq;
  return `
<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Logo TEST-INT">
  <defs>
    <linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1D5BA6"/>
      <stop offset="1" stop-color="#0B2447"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="88" height="88" rx="24" fill="url(#${g})"/>
  <rect x="30" y="20" width="36" height="56" rx="8" fill="#FFFFFF" opacity="0.96"/>
  <rect x="40" y="14" width="16" height="12" rx="5" fill="#F59E0B"/>
  <path d="M38 44l6.5 6.5L58 37" fill="none" stroke="#10B981" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="38" y1="59" x2="58" y2="59" stroke="#C7D2E3" stroke-width="5" stroke-linecap="round"/>
  <line x1="38" y1="67" x2="52" y2="67" stroke="#C7D2E3" stroke-width="5" stroke-linecap="round"/>
</svg>`;
}

const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
  users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20c0-3.4 2.9-5.5 6.5-5.5s6.5 2.1 6.5 5.5"/><path d="M15.5 5.6a3.5 3.5 0 0 1 0 5.8"/><path d="M17.8 14.9c2.3.7 3.7 2.5 3.7 5.1"/>',
  list: '<line x1="9" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="18" x2="20" y2="18"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none"/>',
  clipboard: '<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M9 13l2 2 4-4"/>',
  chart: '<line x1="5" y1="20" x2="19" y2="20"/><line x1="8" y1="20" x2="8" y2="11"/><line x1="13" y1="20" x2="13" y2="5"/><line x1="18" y1="20" x2="18" y2="14"/>',
  download: '<path d="M12 3v10"/><path d="M8 9l4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><line x1="21" y1="12" x2="9" y2="12"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12Z"/><circle cx="12" cy="12" r="3"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2Z"/><circle cx="12" cy="13" r="4"/>',
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5"/><path d="M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/>',
  unit: '<rect x="9" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="15" width="6" height="6" rx="1.5"/><rect x="15" y="15" width="6" height="6" rx="1.5"/><path d="M12 9v3"/><path d="M6 15v-1a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/>',
  distribusi: '<path d="M3 7h13"/><path d="M13 3l4 4-4 4"/><path d="M21 17H8"/><path d="M11 13l-4 4 4 4"/>',
  idcard: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10.5" r="2.2"/><path d="M5.5 16c.7-1.6 1.9-2.3 3-2.3s2.3.7 3 2.3"/><line x1="14.5" y1="9.5" x2="18" y2="9.5"/><line x1="14.5" y1="13" x2="17" y2="13"/>',
};

function icon(name, size = 18) {
  const p = ICONS[name] || ICONS.dashboard;
  return '<svg class="ic" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
}

/* ============================== DATABASE (Neon PostgreSQL) ============================== */

// DDL idempoten: schema + tabel dibuat otomatis saat pertama terhubung.
// Satu statement per elemen — driver Neon HTTP memakai prepared statement
// yang menolak multiple commands dalam satu query.
const DDL_STATEMENTS = [
  `CREATE SCHEMA IF NOT EXISTS ${DB_SCHEMA}`,

  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('peserta','pewawancara','superadmin')),
  name TEXT NOT NULL,
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  education TEXT DEFAULT '',
  photo TEXT,
  biodata_completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,

  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.questions (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Umum',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,

  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.assignments (
  id TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  interviewer_id TEXT REFERENCES ${DB_SCHEMA}.users(id) ON DELETE SET NULL,
  question_ids JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id)
)`,

  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.results (
  id TEXT PRIMARY KEY,
  assignment_id TEXT REFERENCES ${DB_SCHEMA}.assignments(id) ON DELETE SET NULL,
  participant_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  interviewer_id TEXT REFERENCES ${DB_SCHEMA}.users(id) ON DELETE SET NULL,
  scores JSONB NOT NULL DEFAULT '{}',
  total REAL,
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'menunggu'
    CHECK (status IN ('menunggu','lulus','tidak_lulus')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id)
)`,

  `CREATE INDEX IF NOT EXISTS ti_users_role ON ${DB_SCHEMA}.users(role)`,
  `CREATE INDEX IF NOT EXISTS ti_assignments_p ON ${DB_SCHEMA}.assignments(participant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_results_p ON ${DB_SCHEMA}.results(participant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_results_status ON ${DB_SCHEMA}.results(status)`,

  // ---- Unit formasi, penugasan pewawancara, distribusi pelamar & audit log ----
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.units (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,

  // M:N pewawancara↔unit — satu unit boleh banyak pewawancara, satu
  // pewawancara boleh banyak unit. UNIQUE(examiner_id, unit_id) mencegah duplikat.
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.examiner_unit_assignments (
  id TEXT PRIMARY KEY,
  examiner_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.units(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif','nonaktif')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (examiner_id, unit_id)
)`,

  // Satu pelamar satu unit penempatan (UNIQUE applicant_id) — "pindahkan
  // ke unit lain" = perbarui unit pada baris yang sama.
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.applicant_unit_assignments (
  id TEXT PRIMARY KEY,
  applicant_id TEXT NOT NULL UNIQUE REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.units(id) ON DELETE CASCADE,
  assigned_by TEXT REFERENCES ${DB_SCHEMA}.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,

  // Profil pelamar (biodata lengkap + pasfoto 4×6) — SATU profil per pelamar
  // (UNIQUE applicant_id) dan SELALU terhubung ke akun pelamar (users.id) yang
  // sama dengan modul wawancara, sehingga data profil & data wawancara tidak
  // bisa saling lepas. Unit penempatan TIDAK diduplikasi di sini — selalu
  // dibaca langsung dari applicant_unit_assignments saat query. Diisi oleh
  // Superadmin; Pewawancara hanya melihat (pembatasan di lapisan API/SQL).
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.applicant_profiles (
  id TEXT PRIMARY KEY,
  applicant_id TEXT NOT NULL UNIQUE REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  full_name TEXT DEFAULT '',
  gelar TEXT DEFAULT '',
  nik TEXT DEFAULT '',
  tempat_lahir TEXT DEFAULT '',
  tanggal_lahir TEXT DEFAULT '',
  jenis_kelamin TEXT DEFAULT '',
  agama TEXT DEFAULT '',
  status_perkawinan TEXT DEFAULT '',
  alamat TEXT DEFAULT '',
  no_hp TEXT DEFAULT '',
  email TEXT DEFAULT '',
  photo TEXT,
  pendidikan_terakhir TEXT DEFAULT '',
  institusi TEXT DEFAULT '',
  program_studi TEXT DEFAULT '',
  tahun_lulus TEXT DEFAULT '',
  ipk TEXT DEFAULT '',
  jenis_tenaga TEXT DEFAULT '',
  profesi TEXT DEFAULT '',
  nomor_str TEXT DEFAULT '',
  str_berlaku TEXT DEFAULT '',
  pengalaman_kerja TEXT DEFAULT '',
  pelatihan_sertifikasi TEXT DEFAULT '',
  kompetensi TEXT DEFAULT '',
  no_registrasi TEXT DEFAULT '',
  kode_formasi TEXT DEFAULT '',
  nama_formasi TEXT DEFAULT '',
  info_tambahan TEXT DEFAULT '',
  created_by TEXT REFERENCES ${DB_SCHEMA}.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,

  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT 'sistem',
  actor_role TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL DEFAULT '',
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,

  // Jadwal wawancara (opsional, kolom baru pada tabel penugasan yang sudah ada)
  `ALTER TABLE ${DB_SCHEMA}.assignments ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ`,

  // Sesi login server-side: localStorage hanya menyimpan token acak, database
  // menyimpan SHA-256-nya — sesi tidak dapat dipalsukan dengan mengedit localStorage.
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
)`,

  `CREATE INDEX IF NOT EXISTS ti_eua_examiner ON ${DB_SCHEMA}.examiner_unit_assignments(examiner_id)`,
  `CREATE INDEX IF NOT EXISTS ti_eua_unit ON ${DB_SCHEMA}.examiner_unit_assignments(unit_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aua_applicant ON ${DB_SCHEMA}.applicant_unit_assignments(applicant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aua_unit ON ${DB_SCHEMA}.applicant_unit_assignments(unit_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aprof_applicant ON ${DB_SCHEMA}.applicant_profiles(applicant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aprof_formasi ON ${DB_SCHEMA}.applicant_profiles(kode_formasi)`,
  `CREATE INDEX IF NOT EXISTS ti_audit_time ON ${DB_SCHEMA}.audit_log(created_at DESC)`,

  // ---- PENILAIAN WAWANCARA MULTI-PEWAWANCARA --------------------------------
  // Master kategori pertanyaan (dikelola Superadmin pada Kelola Pertanyaan).
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.question_categories (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL UNIQUE,
  description   TEXT NOT NULL DEFAULT '',
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,

  // Perluasan tabel questions yang sudah ada (tanpa duplikasi tabel): kolom
  // lama tetap dipakai; kolom `category` tetap berisi NAMA kategori agar
  // seluruh fitur lama tetap berjalan; category_id menghubungkan master.
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS category_id TEXT`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS code TEXT`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS weight NUMERIC(6,2) NOT NULL DEFAULT 1`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS min_score INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS max_score INTEGER NOT NULL DEFAULT 100`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS target_professions TEXT[] NOT NULL DEFAULT '{}'`,
  // Opsi rubrik mode wawancara terpandu: [{label, desc, score}, ...] — 5 opsi
  // dari terbaik ke terlemah; '[]' = belum ada rubrik khusus (pakai fallback).
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS rubric_options JSONB NOT NULL DEFAULT '[]'`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE ${DB_SCHEMA}.questions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,

  `DO $tiqcols$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_code_unique') THEN
    ALTER TABLE ${DB_SCHEMA}.questions ADD CONSTRAINT tiq_code_unique UNIQUE (code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_category_fk') THEN
    ALTER TABLE ${DB_SCHEMA}.questions ADD CONSTRAINT tiq_category_fk
      FOREIGN KEY (category_id) REFERENCES ${DB_SCHEMA}.question_categories(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_weight_ck') THEN
    ALTER TABLE ${DB_SCHEMA}.questions ADD CONSTRAINT tiq_weight_ck CHECK (weight >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tiq_range_ck') THEN
    ALTER TABLE ${DB_SCHEMA}.questions ADD CONSTRAINT tiq_range_ck CHECK (max_score >= min_score);
  END IF;
END $tiqcols$`,

  // Panel pewawancara per pelamar — maksimal 3 pewawancara per pelamar.
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.interviewer_panel (
  id           TEXT PRIMARY KEY,
  applicant_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  examiner_id  TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  assigned_by  TEXT REFERENCES ${DB_SCHEMA}.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (applicant_id, examiner_id)
)`,

  `CREATE OR REPLACE FUNCTION ${DB_SCHEMA}.fn_panel_max3() RETURNS trigger AS $tipanel$
BEGIN
  IF NEW.applicant_id IS NULL OR NEW.examiner_id IS NULL THEN
    RAISE EXCEPTION 'Panel pewawancara wajib mengisi applicant_id dan examiner_id.';
  END IF;
  IF (SELECT count(*)::int FROM ${DB_SCHEMA}.interviewer_panel
      WHERE applicant_id = NEW.applicant_id) >= 3
     AND NOT EXISTS (SELECT 1 FROM ${DB_SCHEMA}.interviewer_panel
                     WHERE applicant_id = NEW.applicant_id
                       AND examiner_id  = NEW.examiner_id) THEN
    RAISE EXCEPTION 'Satu pelamar maksimal ditugaskan kepada 3 pewawancara.';
  END IF;
  RETURN NEW;
END $tipanel$ LANGUAGE plpgsql`,

  `DROP TRIGGER IF EXISTS trg_panel_max3 ON ${DB_SCHEMA}.interviewer_panel`,

  `CREATE TRIGGER trg_panel_max3
  BEFORE INSERT OR UPDATE OF applicant_id, examiner_id
  ON ${DB_SCHEMA}.interviewer_panel
  FOR EACH ROW EXECUTE FUNCTION ${DB_SCHEMA}.fn_panel_max3()`,

  // Sesi penilaian per (pelamar × pewawancara): tepat satu baris per pewawancara
  // untuk satu pelamar → penilaian ketiga pewawancara tersimpan terpisah.
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.interview_sessions (
  id             TEXT PRIMARY KEY,
  applicant_id   TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  examiner_id    TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final')),
  notes          TEXT NOT NULL DEFAULT '',
  recommendation TEXT CHECK (recommendation IS NULL OR recommendation IN ('lulus','tidak_lulus')),
  total_score    NUMERIC(6,2),
  weight_sum     NUMERIC(9,2),
  finalized_at   TIMESTAMPTZ,
  reopened_by    TEXT REFERENCES ${DB_SCHEMA}.users(id) ON DELETE SET NULL,
  reopened_at    TIMESTAMPTZ,
  reopen_reason  TEXT NOT NULL DEFAULT '',
  reopen_count   INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (applicant_id, examiner_id)
)`,

  // Detail skor per (pelamar × pewawancara × pertanyaan) — UNIQUE mencegah
  // duplikasi saat refresh / login ulang (upsert ON CONFLICT).
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.interview_scores (
  id           TEXT PRIMARY KEY,
  session_id   TEXT REFERENCES ${DB_SCHEMA}.interview_sessions(id) ON DELETE CASCADE,
  applicant_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  examiner_id  TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  question_id  TEXT NOT NULL REFERENCES ${DB_SCHEMA}.questions(id) ON DELETE CASCADE,
  score        NUMERIC(6,2) NOT NULL,
  note         TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (applicant_id, examiner_id, question_id)
)`,

  `CREATE INDEX IF NOT EXISTS tiq_category  ON ${DB_SCHEMA}.questions(category_id)`,
  `CREATE INDEX IF NOT EXISTS tiq_active    ON ${DB_SCHEMA}.questions(is_active)`,
  `CREATE INDEX IF NOT EXISTS ti_panel_apl  ON ${DB_SCHEMA}.interviewer_panel(applicant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_panel_ex   ON ${DB_SCHEMA}.interviewer_panel(examiner_id)`,
  `CREATE INDEX IF NOT EXISTS ti_sess_apl   ON ${DB_SCHEMA}.interview_sessions(applicant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_sess_ex    ON ${DB_SCHEMA}.interview_sessions(examiner_id)`,
  `CREATE INDEX IF NOT EXISTS ti_sess_st    ON ${DB_SCHEMA}.interview_sessions(status)`,
  `CREATE INDEX IF NOT EXISTS ti_score_apl  ON ${DB_SCHEMA}.interview_scores(applicant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_score_ex   ON ${DB_SCHEMA}.interview_scores(examiner_id)`,
  `CREATE INDEX IF NOT EXISTS ti_score_q    ON ${DB_SCHEMA}.interview_scores(question_id)`,
];

// Tanggal relatif (ISO) untuk data dummy
const daysAgo = (d, h = 0) =>
  new Date(Date.now() - d * 86400000 - h * 3600000).toISOString();

const SEED_USERS = [
  ['u-admin', 'admin', 'admin123', 'superadmin', 'Super Admin', 'admin@testint.id',
    '081200000001', 'Kantor Pusat TEST-INT, Jakarta', 'S2', null, true, 30, 0],
  ['u-siti', 'siti', 'siti123', 'pewawancara', 'Siti Rahmawati', 'siti@testint.id',
    '081200000002', 'Jl. Melati No. 12, Bandung', 'S1', null, true, 20, 0],
  ['u-budi', 'budi', 'budi123', 'pewawancara', 'Budi Santoso', 'budi@testint.id',
    '081200000003', 'Jl. Kenanga No. 8, Surabaya', 'S1', null, true, 18, 0],
  ['u-andi', 'andi', 'andi123', 'peserta', 'Andi Pratama', 'andi.pratama@mail.com',
    '081234567890', 'Jl. Mawar No. 21, Yogyakarta', 'S1',
    initialsAvatarURI('Andi Pratama', '#194A86'), true, 10, 0],
  ['u-rina', 'rina', 'rina123', 'peserta', 'Rina Wulandari', '',
    '', '', '', null, false, 9, 0],
  ['u-dewi', 'dewi', 'dewi123', 'peserta', 'Dewi Lestari', 'dewi.lestari@mail.com',
    '081298765432', 'Jl. Anggrek No. 5, Semarang', 'D3',
    initialsAvatarURI('Dewi Lestari', '#0E7C5A'), true, 8, 0],
];

const SEED_QUESTIONS = [
  ['q-1', 'Ceritakan secara singkat tentang diri Anda dan latar belakang Anda.', 'Umum'],
  ['q-2', 'Mengapa Anda tertarik mengikuti proses seleksi / tes wawancara ini?', 'Motivasi'],
  ['q-3', 'Jelaskan kelebihan dan kekurangan pribadi Anda beserta cara mengatasinya.', 'Umum'],
  ['q-4', 'Bagaimana cara Anda menangani konflik atau perbedaan pendapat dalam tim?', 'Kepemimpinan'],
  ['q-5', 'Deskripsikan proyek atau pekerjaan paling menantang yang pernah Anda selesaikan.', 'Teknis'],
  ['q-6', 'Bagaimana cara Anda menjelaskan sebuah ide yang kompleks kepada orang yang awam?', 'Komunikasi'],
  ['q-7', 'Di mana Anda melihat diri Anda lima tahun ke depan?', 'Motivasi'],
  ['q-8', 'Bagaimana Anda memprioritaskan pekerjaan ketika beberapa deadline berdekatan?', 'Umum'],
  ['q-9', 'Beri contoh pengalaman Anda memimpin sebuah kelompok mencapai tujuan bersama.', 'Kepemimpinan'],
  ['q-10', 'Apa yang Anda ketahui tentang posisi yang Anda lamar saat ini?', 'Teknis'],
];

// Unit formasi contoh (dari tabel contoh pengguna). Seed hanya bila tabel
// units masih kosong; UNIQUE(name) mencegah duplikat unit formasi.
const SEED_UNITS = [
  ['un-ami', 'RSUD Aji Muhammad Idris'],
  ['un-dr', 'RSUD Dayaku Raja'],
  ['un-pkm', 'UPTD Puskesmas'],
  ['un-psc', 'PSC 119'],
];

// --- SEED PENILAIAN WAWANCARA (dibangkitkan dari migrations/001 — jangan edit manual) ---
// Dipakai hanya untuk DATABASE BARU (tabel kategori masih kosong). Database
// yang sudah diisi (mis. lewat file migrasi) tidak di-seed ulang.
const SEED_CATEGORIES = [
  { id: "kat-01", code: "KAT-01", name: "Integritas dan Kejujuran", description: "Menilai kejujuran, keberpihakan pada nilai etik, kerahasiaan, dan sikap tidak toleran terhadap pelanggaran.", display_order: 1 },
  { id: "kat-02", code: "KAT-02", name: "Loyalitas dan Komitmen Pengabdian", description: "Menilai kesetiaan pada instansi, kesediaan menyelesaikan masa penugasan, dan komitmen mengabdi di daerah penempatan.", display_order: 2 },
  { id: "kat-03", code: "KAT-03", name: "Motivasi dan Etos Kerja", description: "Menilai dorongan mengikuti seleksi, semangat kerja, dan inisiatif pengembangan diri selama penugasan.", display_order: 3 },
  { id: "kat-04", code: "KAT-04", name: "Kemampuan Komunikasi", description: "Menilai kemampuan menyampaikan informasi medis secara tepat, empatik, dan mudah dipahami pasien maupun rekan kerja.", display_order: 4 },
  { id: "kat-05", code: "KAT-05", name: "Kemampuan Berbahasa", description: "Menilai penguasaan bahasa Indonesia formal/laporan tertulis serta penyesuaian bahasa dengan masyarakat setempat.", display_order: 5 },
  { id: "kat-06", code: "KAT-06", name: "Kompetensi Dasar Sesuai Profesi", description: "Menilai penguasaan kewenangan, standar kompetensi, etika profesi, dan ruang lingkup praktik sesuai profesi pelamar.", display_order: 6 },
  { id: "kat-07", code: "KAT-07", name: "Wawasan dan Pengetahuan Umum", description: "Menilai pengetahuan umum, wawasan kebangsaan, dan pemahaman konteks wilayah penempatan.", display_order: 7 },
  { id: "kat-08", code: "KAT-08", name: "Pemecahan Masalah dan Pengambilan Keputusan", description: "Menilai ketepatan analisis masalah, tindakan prioritas, dan keputusan pada kondisi terbatas/mendesak.", display_order: 8 },
  { id: "kat-09", code: "KAT-09", name: "Kerja Sama Tim dan Kolaborasi", description: "Menilai kemampuan bekerja lintas profesi, menghargai peran tim, dan menyelesaikan perbedaan pendapat.", display_order: 9 },
  { id: "kat-10", code: "KAT-10", name: "Adaptasi dan Fleksibilitas", description: "Menilai kecepatan beradaptasi dengan lingkungan, budaya kerja, dan keterbatasan fasilitas di unit penempatan.", display_order: 10 },
  { id: "kat-11", code: "KAT-11", name: "Disiplin dan Tanggung Jawab", description: "Menilai kedisiplinan waktu, kepatuhan pada aturan, dan tanggung jawab atas tugas yang diemban.", display_order: 11 },
  { id: "kat-12", code: "KAT-12", name: "Orientasi Pelayanan dan Empati", description: "Menilai fokus pada kepuasan pelayanan, kesabaran, dan kepekaan terhadap keluhan pasien/keluarga.", display_order: 12 },
  { id: "kat-13", code: "KAT-13", name: "Kepemimpinan dan Inisiatif", description: "Menilai kemampuan memimpin kegiatan, mengoordinasikan tim, dan mengambil inisiatif perbaikan pelayanan.", display_order: 13 },
  { id: "kat-14", code: "KAT-14", name: "Kesiapan Penempatan dan Pengabdian di Daerah", description: "Menilai kesiapan diri dan keluarga untuk ditempatkan di daerah penugasan serta rencana kontribusi di sana.", display_order: 14 },
  { id: "kat-15", code: "KAT-15", name: "Pemahaman Regulasi dan Etika Profesi", description: "Menilai pemahaman regulasi praktik (UU Kesehatan, PP, KKI/per-organisasi profesi) dan penerapan kode etik.", display_order: 15 },
];

const SEED_QUESTIONS_WAWANCARA = [
  { id: "qk-01-1", code: "Q-0001", text: "Bagaimana Anda menyikapi apabila menemukan rekan kerja yang melakukan pelanggaran etika profesi?", category: "Integritas dan Kejujuran", category_id: "kat-01", description: "Indikator: menyebutkan alur pelaporan, tidak melindungi pelanggaran, memahami kanal pelaporan internal.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-01-2", code: "Q-0002", text: "Apa yang akan Anda lakukan apabila diminta melakukan tindakan yang bertentangan dengan standar profesi?", category: "Integritas dan Kejujuran", category_id: "kat-01", description: "Indikator: menolak dengan alasan standar, menawarkan alternatif sesuai standar, mencatat dan melaporkan.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-01-3", code: "Q-0003", text: "Bagaimana Anda menjaga kerahasiaan informasi dan data pasien?", category: "Integritas dan Kejujuran", category_id: "kat-01", description: "Indikator: memahami kerahasiaan rekam medis, tidak menyebarluaskan data, praktik penyimpanan data yang aman.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: [] },
  { id: "qk-02-1", code: "Q-0004", text: "Apa alasan Anda mengikuti program Penugasan Khusus Tenaga Medis dan Tenaga Kesehatan di Kabupaten Kutai Kartanegara?", category: "Loyalitas dan Komitmen Pengabdian", category_id: "kat-02", description: "Indikator: motivasi pengabdian yang rasional, pemahaman program, bukan alasan semata administratif.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-02-2", code: "Q-0005", text: "Apakah Anda bersedia ditempatkan di wilayah yang jauh dari pusat perkotaan?", category: "Loyalitas dan Komitmen Pengabdian", category_id: "kat-02", description: "Indikator: kesediaan tegas disertai pertimbangan realistis dan rencana logistik pribadi.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-02-3", code: "Q-0006", text: "Bagaimana komitmen Anda apabila ditempatkan di fasilitas pelayanan kesehatan dengan keterbatasan sarana dan prasarana?", category: "Loyalitas dan Komitmen Pengabdian", category_id: "kat-02", description: "Indikator: sikap realistis, strategi kerja dengan sarana terbatas, tidak menuntut kondisi ideal.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: [] },
  { id: "qk-02-4", code: "Q-0007", text: "Apakah Anda bersedia menyelesaikan masa penugasan sesuai ketentuan yang berlaku?", category: "Loyalitas dan Komitmen Pengabdian", category_id: "kat-02", description: "Indikator: komitmen menyelesaikan masa penugasan, memahami konsekuensi pembatalan penugasan.", weight: 1, min_score: 0, max_score: 100, display_order: 4, target_professions: [] },
  { id: "qk-02-5", code: "Q-0008", text: "Bagaimana sikap Anda apabila mendapatkan penugasan di luar lokasi yang menjadi pilihan awal?", category: "Loyalitas dan Komitmen Pengabdian", category_id: "kat-02", description: "Indikator: menerima keputusan instansi, tetap profesional, tidak menolak dengan alasan subjektif.", weight: 1, min_score: 0, max_score: 100, display_order: 5, target_professions: [] },
  { id: "qk-03-1", code: "Q-0009", text: "Mengapa Anda memilih mengabdi di instansi pemerintah daerah, dan apa target Anda selama masa penugasan?", category: "Motivasi dan Etos Kerja", category_id: "kat-03", description: "Indikator: motivasi berorientasi pelayanan publik, target pengembangan diri dan pelayanan yang konkret.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-03-2", code: "Q-0010", text: "Bagaimana Anda mempertahankan produktivitas ketika bekerja di bawah tekanan?", category: "Motivasi dan Etos Kerja", category_id: "kat-03", description: "Indikator: strategi manajemen stres, pengaturan prioritas, contoh nyata pengalaman.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-03-3", code: "Q-0011", text: "Ceritakan rencana pengembangan kompetensi Anda selama masa penugasan.", category: "Motivasi dan Etos Kerja", category_id: "kat-03", description: "Indikator: rencana belajar berkelanjutan (pelatihan, STS/sertifikasi, supervisi klinis).", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: [] },
  { id: "qk-04-1", code: "Q-0012", text: "Bagaimana cara Anda menjelaskan kondisi pasien kepada keluarga pasien yang sulit memahami informasi medis?", category: "Kemampuan Komunikasi", category_id: "kat-04", description: "Indikator: bahasa sederhana, memastikan pemahaman (teach-back), empati.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-04-2", code: "Q-0013", text: "Bagaimana Anda menghadapi pasien atau keluarga pasien yang sedang marah?", category: "Kemampuan Komunikasi", category_id: "kat-04", description: "Indikator: tetap tenang, mendengarkan aktif, deeskalasi, menindaklanjuti keluhan.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-04-3", code: "Q-0014", text: "Bagaimana cara Anda membangun komunikasi efektif dengan tenaga kesehatan lainnya?", category: "Kemampuan Komunikasi", category_id: "kat-04", description: "Indikator: serah terima terstruktur (SBAR), rapat tim, hirarki komunikasi yang sehat.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: [] },
  { id: "qk-05-1", code: "Q-0015", text: "Bagaimana kemampuan Anda menyusun laporan pelayanan tertulis yang jelas dan sistematis?", category: "Kemampuan Berbahasa", category_id: "kat-05", description: "Indikator: struktur laporan, ketepatan istilah, pengalaman menyusun laporan kasus/kegiatan.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-05-2", code: "Q-0016", text: "Bagaimana Anda menyesuaikan bahasa saat melayani masyarakat yang lebih familiar dengan bahasa daerah?", category: "Kemampuan Berbahasa", category_id: "kat-05", description: "Indikator: kesediaan beradaptasi bahasa, menghindari jargon medis, melibatkan penerjemah/teman sejawat bila perlu.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-06-0a", code: "Q-0017", text: "Jelaskan standar kompetensi, kewenangan praktik, dan batas tindakan sesuai profesi Anda.", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: memahami ruang lingkup praktik, tidak melampaui kewenangan, rujukan yang tepat.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-06-0b", code: "Q-0018", text: "Bagaimana Anda menjaga mutu dan keselamatan pasien sesuai standar profesi di unit kerja dengan sarana terbatas?", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: prioritas keselamatan pasien, SOP adaptif, pelaporan insiden.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-06-an", code: "Q-0026", text: "Jelaskan persiapan alat dan pemantauan pasien sebelum dan sesudah tindakan anestesi.", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: checklist alat, monitoring standar, penanganan komplikasi awal.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Penata Anestesi"] },
  { id: "qk-06-ap", code: "Q-0023", text: "Bagaimana Anda mengelola obat pada fasilitas dengan stok terbatas agar pelayanan tetap aman?", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: manajemen stok, substitusi rasional, farmakovigilans.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Apoteker"] },
  { id: "qk-06-bd", code: "Q-0022", text: "Jelaskan langkah penanganan kegawatdaruratan obstetri-neonatal dasar yang Anda kuasai.", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: APN/resusitasi bayi baru lahir, kriteria rujukan, dokumentasi persalinan.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Bidan"] },
  { id: "qk-06-dg", code: "Q-0020", text: "Jelaskan penanganan kegawatdaruratan bidang gigi dan mulut di fasilitas dengan sarana terbatas.", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: penanganan awal yang benar, indikasi rujukan, pencegahan infeksi.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Dokter Gigi"] },
  { id: "qk-06-dr", code: "Q-0019", text: "Jelaskan penatalaksanaan satu kasus kegawatdarurat yang paling sering Anda tangani di fasilitas tingkat pertama.", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: algoritma ATLS/APN yang benar, keputusan rujukan, dokumentasi.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Dokter"] },
  { id: "qk-06-fi", code: "Q-0025", text: "Jelaskan program rehabilitasi yang Anda susun untuk pasien pasca-stroke di tingkat puskesmas.", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: asesmen fungsi, program bertahap realistis, edukasi keluarga.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Fisioterapis"] },
  { id: "qk-06-pr", code: "Q-0021", text: "Jelaskan asesmen keperawatan dan implementasi intervensi pada pasien dengan risiko tinggi.", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: metode asesmen (DDL/HD), prioritas masalah, evaluasi intervensi.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Perawat"] },
  { id: "qk-06-ra", code: "Q-0027", text: "Bagaimana Anda menerapkan prinsip proteksi radiasi bagi pasien, petugas, dan lingkungan?", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: ALARA, pelindung, pembatasan repetisi eksposur.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Radiografer"] },
  { id: "qk-06-te", code: "Q-0024", text: "Bagaimana Anda merawat dan memelihara alat elektromedis vital agar selalu siap pakai?", category: "Kompetensi Dasar Sesuai Profesi", category_id: "kat-06", description: "Indikator: jadwal pemeliharaan preventif, penanganan kerusakan, kalibrasi.", weight: 1, min_score: 0, max_score: 100, display_order: 3, target_professions: ["Teknisi Elektromedis"] },
  { id: "qk-07-1", code: "Q-0028", text: "Apa yang Anda ketahui tentang Kabupaten Kutai Kartanegara dan tantangan pelayanan kesehatannya?", category: "Wawasan dan Pengetahuan Umum", category_id: "kat-07", description: "Indikator: pengetahuan dasar wilayah, sebaran fasilitas, isu pelayanan daerah.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-07-2", code: "Q-0029", text: "Apa peran tenaga kesehatan dalam mendukung tujuan pembangunan kesehatan nasional?", category: "Wawasan dan Pengetahuan Umum", category_id: "kat-07", description: "Indikator: memahami transformasi primer, indikator kesehatan dasar.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-08-1", code: "Q-0030", text: "Berikan contoh masalah pelayanan yang pernah Anda selesaikan dengan sumber daya terbatas.", category: "Pemecahan Masalah dan Pengambilan Keputusan", category_id: "kat-08", description: "Indikator: identifikasi akar masalah, langkah solusi, hasil yang terukur.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-08-2", code: "Q-0031", text: "Apa yang Anda lakukan bila alat utama rusak saat pasien membutuhkan pemeriksaan mendesak?", category: "Pemecahan Masalah dan Pengambilan Keputusan", category_id: "kat-08", description: "Indikator: prioritas keselamatan pasien, alternatif alat/rujukan, pelaporan kerusakan.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-09-1", code: "Q-0032", text: "Bagaimana Anda bekerja bersama profesi lain dalam tim pelayanan kesehatan?", category: "Kerja Sama Tim dan Kolaborasi", category_id: "kat-09", description: "Indikator: menghargai peran tiap profesi, komunikasi terstruktur, kolaborasi kasus.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-09-2", code: "Q-0033", text: "Ceritakan pengalaman Anda menyelesaikan perbedaan pendapat dalam tim kerja.", category: "Kerja Sama Tim dan Kolaborasi", category_id: "kat-09", description: "Indikator: fokus pada kepentingan pasien, mediasi, kesepakatan berbasis data.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-10-1", code: "Q-0034", text: "Bagaimana cara Anda beradaptasi dengan budaya kerja dan lingkungan sosial baru di daerah penugasan?", category: "Adaptasi dan Fleksibilitas", category_id: "kat-10", description: "Indikator: strategi adaptasi konkret, sikap terbuka terhadap budaya lokal.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-10-2", code: "Q-0035", text: "Ceritakan pengalaman Anda bekerja di lingkungan dengan keterbatasan fasilitas atau tenaga.", category: "Adaptasi dan Fleksibilitas", category_id: "kat-10", description: "Indikator: contoh nyata, penyesuaian cara kerja, tetap menjaga mutu.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-11-1", code: "Q-0036", text: "Bagaimana Anda menjaga kedisiplinan hadir dan pemberian pelayanan sesuai jam kerja di daerah penugasan?", category: "Disiplin dan Tanggung Jawab", category_id: "kat-11", description: "Indikator: kepatuhan jam kerja/sk jadwal piket, komitmen saat tugas luar.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-11-2", code: "Q-0037", text: "Apa yang Anda lakukan bila rekan kerja yang sejadwal tidak hadir pada saat bertugas?", category: "Disiplin dan Tanggung Jawab", category_id: "kat-11", description: "Indikator: solusi jaga pelayanan, koordinasi atasan, dokumentasi kejadian.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-12-1", code: "Q-0038", text: "Bagaimana Anda menangani keluhan pasien atas pelayanan yang dianggap lambat?", category: "Orientasi Pelayanan dan Empati", category_id: "kat-12", description: "Indikator: empati, komunikasi penjelasan, perbaikan alur pelayanan.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-12-2", code: "Q-0039", text: "Berikan contoh bentuk empati Anda dalam melayani pasien dari kelompok rentan.", category: "Orientasi Pelayanan dan Empati", category_id: "kat-12", description: "Indikator: contoh konkret (lansia, ibu, penyandang disabilitas, kemiskinan).", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-13-1", code: "Q-0040", text: "Ceritakan pengalaman Anda memimpin atau mengoordinasikan kegiatan kesehatan.", category: "Kepemimpinan dan Inisiatif", category_id: "kat-13", description: "Indikator: peran nyata, pembagian tugas, pencapaian kegiatan.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-13-2", code: "Q-0041", text: "Inisiatif apa yang pernah Anda ambil untuk memperbaiki pelayanan tanpa diminta atasan?", category: "Kepemimpinan dan Inisiatif", category_id: "kat-13", description: "Indikator: inisiatif berbasis data, hasil perbaikan, keberlanjutan.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-14-1", code: "Q-0042", text: "Sejauh mana kesiapan diri dan keluarga Anda mengikuti penugasan di daerah, termasuk rencana hunian dan transportasi?", category: "Kesiapan Penempatan dan Pengabdian di Daerah", category_id: "kat-14", description: "Indikator: kesiapan realistis, rencana logistik keluarga, komitmen tinggal selama penugasan.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-14-2", code: "Q-0043", text: "Apa rencana kontribusi Anda bagi masyarakat setempat selama masa penugasan?", category: "Kesiapan Penempatan dan Pengabdian di Daerah", category_id: "kat-14", description: "Indikator: rencana kontribusi sesuai profesi (UKS, promotif-preventif, pelayanan poli).", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
  { id: "qk-15-1", code: "Q-0044", text: "Apa yang Anda ketahui tentang regulasi yang mengatur praktik profesi Anda (UU Kesehatan, PP, aturan organisasi profesi)?", category: "Pemahaman Regulasi dan Etika Profesi", category_id: "kat-15", description: "Indikator: menyebut regulasi yang relevan, memahami kewajiban registrasi/lisensi/STR.", weight: 1, min_score: 0, max_score: 100, display_order: 1, target_professions: [] },
  { id: "qk-15-2", code: "Q-0045", text: "Bagaimana Anda bersikap bila ada instruksi kerja yang bertentangan dengan kode etik profesi?", category: "Pemahaman Regulasi dan Etika Profesi", category_id: "kat-15", description: "Indikator: komunikasi asertif, tidak melaksanakan instruksi melanggar etik, jalur pelaporan.", weight: 1, min_score: 0, max_score: 100, display_order: 2, target_professions: [] },
];

/* ============================== MODE WAWANCARA TERPANDU ==============================
   Rubrik 5 opsi per pertanyaan: pewawancara cukup memilih satu opsi jawaban
   paling sesuai, sistem langsung menetapkan nilai. Urutan opsi dari terbaik ke
   terlemah; skor mengikuti kisaran pedoman penilaian:
   Sangat Baik 95 · Baik 85 · Cukup 75 · Kurang 65 · Sangat Kurang 50. */
const GW_BANDS = [
  { label: 'Sangat Baik',   score: 95 },
  { label: 'Baik',          score: 85 },
  { label: 'Cukup',         score: 75 },
  { label: 'Kurang',        score: 65 },
  { label: 'Sangat Kurang', score: 50 },
];
// Deskripsi opsi per pertanyaan (index 0 = Sangat Baik ... 4 = Sangat Kurang),
// disesuaikan dengan indikator jawaban tiap pertanyaan.
const GW_RUBRIC = {
  'qk-01-1': [
    'Jelas alur dan kanal pelaporan internal, tidak melindungi pelanggaran, disertai contoh tindak lanjut nyata.',
    'Menyebut alur pelaporan dan tidak melindungi pelanggaran; contoh nyata belum detail.',
    'Paham harus dilaporkan, tetapi alur dan kanal pelaporan belum lengkap.',
    'Jawaban umum seperti "akan dibicarakan"; tanpa langkah konkret dan contoh.',
    'Mengejanakan rekan atau menghindari pelaporan; salah paham alur etik.',
  ],
  'qk-01-2': [
    'Tegas menolak dengan alasan standar, menawarkan alternatif, mencatat dan melaporkan, disertai contoh.',
    'Menolak dengan alasan standar dan menawarkan alternatif; dokumentasi dan pelaporan belum disebut.',
    'Menolak tindakan tersebut tetapi tanpa alternatif atau tanpa menyebut pelaporan.',
    'Ragu-ragu dan cenderung mengikuti bila ditekan atasan atau rekan kerja.',
    'Bersedia melaksanakan; tidak memahami standar profesi yang berlaku.',
  ],
  'qk-01-3': [
    'Memahami kewajiban hukum kerahasiaan, praktik penyimpanan aman, dan contoh situasi penolakan akses tidak sah.',
    'Menyebut prinsip kerahasiaan dan praktik penyimpanan aman; contoh belum konkret.',
    'Paham pentingnya kerahasiaan; langkah praktik sehari-hari kurang jelas.',
    'Jawaban umum; sadar atau tidak, terbiasa membahas kasus di ruang publik.',
    'Tidak memahami kewajiban kerahasiaan informasi dan rekam medis.',
  ],
  'qk-02-1': [
    'Motivasi pengabdian rasional dan pemahaman program yang benar, bukan alasan administratif semata.',
    'Motivasi pengabdian jelas; pemahaman program cukup tetapi belum dalam.',
    'Motivasi campuran antara pengabdian dan kepentingan pribadi; pemahaman program dangkal.',
    'Alasan administratif atau karier semata; tidak memahami program.',
    'Tidak dapat menyebut alasan yang masuk akal untuk mengikuti program.',
  ],
  'qk-02-2': [
    'Kesediaan tegas disertai pertimbangan realistis dan rencana logistik pribadi yang matang.',
    'Bersedia dengan pertimbangan realistis; rencana logistik masih sederhana.',
    'Bersedia tetapi ragu-ragu; belum ada rencana nyata.',
    'Bersedia asalkan ada kemudahan; pertimbangan sangat minim.',
    'Menolak atau bersyarat berat di luar ketentuan penugasan.',
  ],
  'qk-02-3': [
    'Sikap realistis dengan strategi kerja jelas di sarana terbatas, disertai contoh pengalaman relevan.',
    'Realistis dan mau beradaptasi; strategi kerja belum terinci.',
    'Menerima penugasan namun menuntut kondisi ideal terlebih dahulu.',
    'Cenderung mengeluhkan keterbatasan; tanpa strategi kerja.',
    'Menolak bekerja pada fasilitas dengan keterbatasan sarana.',
  ],
  'qk-02-4': [
    'Komitmen penuh menyelesaikan masa penugasan dan memahami konsekuensi pembatalannya.',
    'Berkomitmen menyelesaikan penugasan; konsekuensi pembatalan dipahami sebagian.',
    'Bersedia tetapi menyebut kemungkinan berhenti tanpa alasan kuat.',
    'Ragu-ragu; lebih fokus mencari celah berhenti lebih awal.',
    'Tidak berkomitmen atau tidak mengetahui ketentuan masa penugasan.',
  ],
  'qk-02-5': [
    'Menerima keputusan instansi dan tetap profesional, disertai contoh sikap serupa di masa lalu.',
    'Menerima dan profesional; contoh penerapan belum ada.',
    'Menerima dengan keberatan pribadi yang cukup besar.',
    'Menyatakan akan segera mengajukan permohonan pindah.',
    'Menolak penugasan di luar lokasi pilihannya.',
  ],
  'qk-03-1': [
    'Motivasi berorientasi pelayanan publik dengan target pengembangan diri dan pelayanan yang konkret dan terukur.',
    'Motivasi jelas; target ada tetapi masih umum.',
    'Motivasi cukup; target samar dan belum terukur.',
    'Motivasi lemah; tidak memiliki target.',
    'Tidak dapat menjelaskan alasan maupun target.',
  ],
  'qk-03-2': [
    'Strategi manajemen stres dan prioritas jelas, disertai contoh nyata produktivitas yang terjaga.',
    'Ada strategi dan contoh nyata; kedalaman analisis sedang.',
    'Menyebut strategi umum; contoh kurang spesifik.',
    'Mengaku terbebani tekanan; tanpa strategi menghadapi.',
    'Tidak dapat menjawab atau menyerah pada tekanan kerja.',
  ],
  'qk-03-3': [
    'Rencana belajar berkelanjutan konkret: pelatihan, STS/sertifikasi, atau supervisi klinis dengan tahapan.',
    'Rencana pengembangan jelas namun belum bertahap.',
    'Rencana umum seperti "belajar dari pengalaman".',
    'Belum memiliki rencana pengembangan diri.',
    'Tidak melihat perlunya pengembangan kompetensi.',
  ],
  'qk-04-1': [
    'Bahasa sederhana, verifikasi pemahaman (teach-back), dan empati, disertai contoh nyata.',
    'Bahasa sederhana dan empati; pemahaman belum diverifikasi (teach-back).',
    'Cara menjelaskan benar sebagian; tanpa pengecekan pemahaman.',
    'Menggunakan jargon teknis; tidak mengecek pemahaman keluarga.',
    'Tidak mampu menjelaskan atau bersikap tidak sabar.',
  ],
  'qk-04-2': [
    'Tetap tenang, mendengarkan aktif, deeskalasi terukur, dan menindaklanjuti keluhan, disertai contoh.',
    'Tenang dan mendengarkan aktif; tindak lanjut keluhan kurang jelas.',
    'Tenang tetapi pasif; keluhan tidak ditindaklanjuti.',
    'Ikut emosional atau menghindari pasien yang marah.',
    'Membalas dengan kasar atau menyalahkan pasien/keluarga.',
  ],
  'qk-04-3': [
    'Menyebut serah terima terstruktur (SBAR), rapat tim, dan hirarki komunikasi sehat, disertai contoh kolaborasi.',
    'Menyebut serah terima terstruktur; contoh kolaborasi kurang.',
    'Komunikasi informal saja; tanpa struktur baku.',
    'Jawaban umum seperti "komunikasi harus baik".',
    'Tidak memahami pentingnya komunikasi dalam tim.',
  ],
  'qk-05-1': [
    'Menyebut struktur laporan, ketepatan istilah, dan pengalaman nyata menyusun laporan kasus/kegiatan.',
    'Struktur dan pengalaman menyusun laporan ada; contoh sedang.',
    'Menyusun laporan tetapi belum sistematis.',
    'Jarang menyusun laporan tertulis dalam pekerjaan.',
    'Kesulitan menyusun laporan dasar.',
  ],
  'qk-05-2': [
    'Adaptif, menghindari jargon, melibatkan penerjemah/teman sejawat bila perlu, disertai contoh.',
    'Adaptif dan menghindari jargon; strategi pendamping belum disebut.',
    'Mau menyesuaikan bahasa tetapi caranya belum jelas.',
    'Tetap memakai jargon; kurang mau menyesuaikan diri.',
    'Menolak menyesuaikan bahasa dengan masyarakat setempat.',
  ],
  'qk-06-0a': [
    'Menjelaskan ruang lingkup praktik, batas tindakan, dan rujukan yang tepat, disertai contoh.',
    'Memahami kewenangan dan rujukan; detail batas tindakan kurang.',
    'Pemahaman parsial atas batas kewenangan praktik.',
    'Tidak yakin batas tindakan yang boleh dilakukan.',
    'Salah konsep tentang kewenangan praktik profesi.',
  ],
  'qk-06-0b': [
    'Prioritas keselamatan pasien, SOP adaptif pada sarana terbatas, dan pelaporan insiden, disertai contoh.',
    'Menyebut prioritas keselamatan dan SOP; pelaporan insiden kurang.',
    'Fokus pada pelayanan; keselamatan pasien belum eksplisit.',
    'Tidak memiliki konsep SOP dan keselamatan pasien.',
    'Pandangan bertentangan dengan prinsip keselamatan pasien.',
  ],
  'qk-06-dr': [
    'Algoritma ATLS/APN tepat urut, keputusan rujukan jelas, dokumentasi lengkap.',
    'Algoritma benar; keputusan rujukan atau dokumentasi kurang rinci.',
    'Penanganan benar sebagian; langkah tidak utuh.',
    'Langkah penatalaksanaan tidak sistematis.',
    'Salah algoritma atau tidak memahami kasus kegawatdaruratan.',
  ],
  'qk-06-dg': [
    'Penanganan awal benar, indikasi rujukan tepat, dan pencegahan infeksi lengkap.',
    'Penanganan awal benar; indikasi rujukan atau pencegahan infeksi kurang.',
    'Penanganan benar sebagian; langkah tidak utuh.',
    'Langkah penanganan tidak sistematis.',
    'Salah prosedur atau tidak memahami kegawatdaruratan gigi-mulut.',
  ],
  'qk-06-pr': [
    'Metode asesmen (DDL/HD) tepat, prioritas masalah jelas, dan evaluasi intervensi terukur.',
    'Metode asesmen tepat; prioritas atau evaluasi kurang rinci.',
    'Asesmen benar sebagian; langkah tidak utuh.',
    'Asesmen tidak sistematis.',
    'Salah metode atau tidak memahami asesmen pasien risiko tinggi.',
  ],
  'qk-06-bd': [
    'Langkah APN/resusitasi bayi baru lahir tepat, kriteria rujukan jelas, dokumentasi persalinan lengkap.',
    'Langkah APN benar; kriteria rujukan atau dokumentasi kurang.',
    'Penanganan benar sebagian; langkah tidak utuh.',
    'Langkah penanganan tidak sistematis.',
    'Salah prosedur atau tidak memahami kegawatdaruratan obstetri-neonatal.',
  ],
  'qk-06-ap': [
    'Manajemen stok, substitusi rasional, dan farmakovigilans dijelaskan lengkap dengan contoh.',
    'Manajemen stok dan substitusi rasional ada; farmakovigilans kurang.',
    'Pengelolaan stok benar sebagian.',
    'Pengelolaan obat tidak sistematis.',
    'Praktik berisiko bagi keselamatan pelayanan obat.',
  ],
  'qk-06-te': [
    'Jadwal pemeliharaan preventif, penanganan kerusakan, dan kalibrasi dijelaskan terencana.',
    'Pemeliharaan preventif dan penanganan kerusakan ada; kalibrasi kurang.',
    'Pemeliharaan benar sebagian.',
    'Perawatan alat tidak sistematis.',
    'Praktik berisiko terhadap kesiapan alat vital.',
  ],
  'qk-06-fi': [
    'Asesmen fungsi, program rehabilitasi bertahap realistis, dan edukasi keluarga lengkap.',
    'Asesmen dan program bertahap ada; edukasi keluarga kurang.',
    'Program rehabilitasi benar sebagian.',
    'Program tidak sistematis.',
    'Salah prinsip rehabilitasi pasca-stroke.',
  ],
  'qk-06-an': [
    'Checklist alat, monitoring standar sebelum-sesudah tindakan, dan kesiapan komplikasi awal lengkap.',
    'Checklist dan monitoring standar ada; penanganan komplikasi kurang.',
    'Persiapan benar sebagian.',
    'Persiapan dan pemantauan tidak sistematis.',
    'Praktik berisiko bagi keselamatan pasien anestesi.',
  ],
  'qk-06-ra': [
    'Prinsip ALARA, penggunaan pelindung, dan pembatasan repetisi eksposur diterapkan konsisten.',
    'ALARA dan pelindung ada; pembatasan eksposur kurang.',
    'Proteksi benar sebagian.',
    'Proteksi radiasi tidak sistematis.',
    'Praktik berisiko paparan radiasi bagi pasien/petugas.',
  ],
  'qk-07-1': [
    'Pengetahuan wilayah baik: sebaran fasilitas dan isu pelayanan daerah disebut dengan tepat.',
    'Pengetahuan dasar wilayah ada; isu pelayanan kurang dalam.',
    'Hanya memiliki pengetahuan sangat umum tentang wilayah.',
    'Hampir tidak mengetahui wilayah penugasan.',
    'Informasi mendasar salah atau tidak tahu sama sekali.',
  ],
  'qk-07-2': [
    'Memahami transformasi primer, indikator kesehatan dasar, dan kaitannya dengan peran profesi.',
    'Memahami arah pembangunan kesehatan nasional secara umum.',
    'Jawaban sangat umum tanpa rujukan kebijakan.',
    'Tidak memahami arah kebijakan kesehatan.',
    'Salah konsep peran tenaga kesehatan nasional.',
  ],
  'qk-08-1': [
    'Akar masalah teridentifikasi, langkah solusi runtut, dan hasil terukur.',
    'Contoh nyata dengan langkah solusi baik; hasil kurang terukur.',
    'Contoh umum tanpa hasil yang jelas.',
    'Tidak dapat memberikan contoh.',
    'Menghindari pertanyaan atau jawaban tidak relevan.',
  ],
  'qk-08-2': [
    'Prioritas keselamatan pasien, alternatif alat/rujukan, dan pelaporan kerusakan dijawab cepat dan tepat.',
    'Alternatif alat/rujukan ada; pelaporan kerusakan kurang.',
    'Mencari alternatif saja tanpa prioritas keselamatan.',
    'Bingung; tidak ada langkah yang bisa disebut.',
    'Melanjutkan pemeriksaan tanpa penanganan yang aman.',
  ],
  'qk-09-1': [
    'Menghargai peran tiap profesi, komunikasi terstruktur, dan contoh kolaborasi kasus nyata.',
    'Kolaborasi baik; struktur komunikasi belum disebut.',
    'Kerja sama umum; tanpa contoh kolaborasi.',
    'Cenderung bekerja sendiri tanpa tim.',
    'Menganggap peran profesi lain tidak diperlukan.',
  ],
  'qk-09-2': [
    'Fokus pada kepentingan pasien, mediasi baik, dan kesepakatan berbasis data, disertai contoh.',
    'Mediasi baik; dasar data kurang ditekankan.',
    'Menyerah pada senioritas tanpa diskusi.',
    'Menghindari konflik tanpa penyelesaian.',
    'Memaksakan pendapat atau memicu konflik.',
  ],
  'qk-10-1': [
    'Strategi adaptasi konkret, sikap terbuka terhadap budaya lokal, dan contoh nyata.',
    'Adaptif dan terbuka; strategi belum rinci.',
    'Menyesuaikan diri secara pasif.',
    'Kesulitan beradaptasi tanpa solusi.',
    'Menolak menyesuaikan diri dengan lingkungan baru.',
  ],
  'qk-10-2': [
    'Contoh nyata, penyesuaian cara kerja, dan mutu pelayanan tetap terjaga.',
    'Contoh nyata ada; aspek mutu tidak dibahas.',
    'Pengalaman singkat tanpa penyesuaian cara kerja.',
    'Tidak punya pengalaman dan tanpa strategi.',
    'Menyerah pada keterbatasan lingkungan kerja.',
  ],
  'qk-11-1': [
    'Kepatuhan jam kerja/jadwal piket dan komitmen saat tugas luar, disertai rekam jejak.',
    'Disiplin baik; bukti rekam jejak kurang.',
    'Disiplin cukup dengan catatan tertentu.',
    'Pandangan longgar terhadap jam kerja.',
    'Tidak menganggap disiplin penting.',
  ],
  'qk-11-2': [
    'Solusi menjaga pelayanan, koordinasi atasan, dan dokumentasi kejadian disebut lengkap.',
    'Solusi dan koordinasi ada; dokumentasi kurang.',
    'Hanya menggantikan jaga tanpa koordinasi.',
    'Membiarkan jaga pelayanan kosong.',
    'Tidak peduli kelanjutan pelayanan.',
  ],
  'qk-12-1': [
    'Empati, penjelasan yang jelas, dan upaya perbaikan alur pelayanan, disertai contoh.',
    'Empati dan penjelasan baik; perbaikan alur kurang.',
    'Hanya meminta maaf tanpa tindak lanjut.',
    'Defensif saat menerima keluhan.',
    'Mengabaikan keluhan pasien.',
  ],
  'qk-12-2': [
    'Contoh konkret (lansia, ibu, penyandang disabilitas, kemiskinan) dengan tindakan nyata dan dampak.',
    'Contoh nyata ada; tindakan kurang rinci.',
    'Contoh umum tanpa situasi nyata.',
    'Tidak memiliki contoh.',
    'Sikap tidak empatik terhadap kelompok rentan.',
  ],
  'qk-13-1': [
    'Peran nyata, pembagian tugas jelas, dan pencapaian kegiatan terukur.',
    'Pengalaman memimpin ada; hasil kurang terukur.',
    'Ikut kegiatan tanpa peran kepemimpinan.',
    'Belum pernah memimpin dan belum siap.',
    'Tidak tertarik memimpin atau mengoordinasikan.',
  ],
  'qk-13-2': [
    'Inisiatif berbasis data dengan hasil perbaikan yang berkelanjutan.',
    'Inisiatif nyata; hasil belum diukur atau belum berkelanjutan.',
    'Inisiatif kecil tanpa kelanjutan.',
    'Hanya menjalankan instruksi atasan.',
    'Tidak melihat perlunya inisiatif perbaikan.',
  ],
  'qk-14-1': [
    'Kesiapan realistis, rencana hunian dan transportasi jelas, serta komitmen tinggal selama penugasan.',
    'Siap dengan rencana logistik sederhana.',
    'Siap tetapi keraguan logistik cukup besar.',
    'Belum memikirkan logistik penempatan.',
    'Tidak siap atau menyertakan syarat berat.',
  ],
  'qk-14-2': [
    'Rencana kontribusi konkret sesuai profesi (UKS, promotif-preventif, pelayanan poli) dan berkelanjutan.',
    'Rencana kontribusi jelas namun masih umum.',
    'Kontribusi belum dirancang.',
    'Tidak memiliki rencana kontribusi.',
    'Tidak berniat berkontribusi bagi masyarakat.',
  ],
  'qk-15-1': [
    'Menyebut regulasi relevan (UU Kesehatan, PP, aturan organisasi profesi) dan kewajiban registrasi/STR dengan tepat.',
    'Menyebut regulasi inti; detail kewajiban registrasi kurang.',
    'Tahu ada regulasi tetapi tidak dapat menyebutkannya.',
    'Tidak memahami regulasi praktik profesi.',
    'Salah kaprah tentang aturan praktik profesi.',
  ],
  'qk-15-2': [
    'Komunikasi asertif, tidak melaksanakan instruksi melanggar etik, dan melaporkan lewat jalur tepat.',
    'Menolak dengan baik; jalur pelaporan kurang jelas.',
    'Ragu menghadapi instruksi yang tidak etis.',
    'Cenderung mengikuti instruksi meski bertentangan dengan etik.',
    'Melaksanakan instruksi yang melanggar kode etik.',
  ],
};
// Opsi rubrik sebuah pertanyaan; fallback generik bila rubrik khusus belum ada.
const gwRubricFor = (q) => {
  const arr = GW_RUBRIC[q.id];
  const gen = [
    'Jawaban lengkap sesuai indikator, disertai contoh pengalaman nyata dan hasil yang jelas.',
    'Jawaban sesuai indikator dengan contoh nyata; penjelasan belum terlalu dalam.',
    'Jawaban benar sebagian; contoh masih umum dan kurang spesifik.',
    'Jawaban menyentuh indikator secara permukaan; tanpa contoh nyata.',
    'Jawaban tidak sesuai indikator, salah konsep, atau menghindari pertanyaan.',
  ];
  return GW_BANDS.map((b, i) => ({
    label: b.label, score: b.score,
    desc: (arr && arr[i]) || gen[i],
  }));
};

// INSERT multi-baris generik; kolom jsonb di-JSON.stringify lalu di-cast ::jsonb
function multiInsert(table, columns, jsonCols, rows) {
  const params = [];
  const tuples = rows.map(row => {
    const ph = columns.map(col => {
      const v = typeof row[col] === 'function' ? row[col]() : row[col];
      params.push(jsonCols.includes(col) ? JSON.stringify(v) : v);
      return '$' + params.length + (jsonCols.includes(col) ? '::jsonb' : '');
    });
    return '(' + ph.join(', ') + ')';
  });
  return {
    text: 'INSERT INTO ' + DB_SCHEMA + '.' + table +
      ' (' + columns.join(', ') + ') VALUES ' + tuples.join(', ') +
      ' ON CONFLICT DO NOTHING',
    params: params,
  };
}

// Array JS → literal TEXT[] Postgres ('{A,B}'). Nilai target profesi bebas
// koma/kutip sehingga aman tanpa escaping.
const pgTextArray = (arr) =>
  '{' + (arr || []).map(v => String(v).trim()).filter(Boolean).join(',') + '}';

// Pembentuk baris: samakan tipe kembali dari Postgres dengan bentuk objek UI
const mapUser = (r) => ({
  id: r.id, username: r.username, password: r.password, role: r.role,
  name: r.name, email: r.email || '', phone: r.phone || '',
  address: r.address || '', education: r.education || '',
  photo: r.photo || null,
  biodata_completed: !!r.biodata_completed,
  created_at: r.created_at, updated_at: r.updated_at,
});
const mapQuestion = (r) => ({
  id: r.id, text: r.text, category: r.category || 'Umum', created_at: r.created_at,
  // Kolom baru penilaian wawancara (bisa null pada pertanyaan lama)
  category_id: r.category_id || null,
  code: r.code || null,
  description: r.description || '',
  weight: (r.weight == null || r.weight === '') ? 1 : Number(r.weight),
  min_score: (r.min_score == null) ? 0 : Number(r.min_score),
  max_score: (r.max_score == null) ? 100 : Number(r.max_score),
  display_order: (r.display_order == null) ? 0 : Number(r.display_order),
  target_professions: Array.isArray(r.target_professions) ? r.target_professions : [],
  rubric_options: Array.isArray(r.rubric_options) ? r.rubric_options : [],
  is_active: r.is_active === undefined ? true : !!r.is_active,
  category_name: r.category_name || null,
  updated_at: r.updated_at || null,
});
const mapAssignment = (r) => ({
  id: r.id, participant_id: r.participant_id, interviewer_id: r.interviewer_id,
  question_ids: Array.isArray(r.question_ids) ? r.question_ids : [],
  scheduled_at: r.scheduled_at || null,
  created_at: r.created_at, updated_at: r.updated_at,
});
const mapResult = (r) => ({
  id: r.id, assignment_id: r.assignment_id,
  participant_id: r.participant_id, interviewer_id: r.interviewer_id,
  scores: r.scores || {},
  total: (r.total == null || r.total === '') ? null : Number(r.total),
  notes: r.notes || '', status: r.status || 'menunggu',
  created_at: r.created_at, updated_at: r.updated_at,
});
const mapUnit = (r) => ({
  id: r.id, name: r.name, is_active: !!r.is_active,
  created_at: r.created_at, updated_at: r.updated_at,
});
const mapExaminerAssignment = (r) => ({
  id: r.id, examiner_id: r.examiner_id, unit_id: r.unit_id,
  status: r.status || 'aktif', created_at: r.created_at, updated_at: r.updated_at,
  examiner_name: r.examiner_name || null, examiner_username: r.examiner_username || null,
  examiner_photo: r.examiner_photo || null, unit_name: r.unit_name || null,
});
const mapApplicantAssignment = (r) => ({
  applicant_id: r.applicant_id, applicant_name: r.applicant_name,
  applicant_username: r.applicant_username, applicant_photo: r.applicant_photo || null,
  applicant_email: r.applicant_email || '', biodata_completed: !!r.biodata_completed,
  assignment_row_id: r.assignment_row_id || null,
  unit_id: r.unit_id || null, unit_name: r.unit_name || null,
  assigned_by: r.assigned_by || null, assigned_at: r.assigned_at || null,
  assigned_updated: r.assigned_updated || null,
  scheduled_at: r.scheduled_at || null,
  n_soal: (r.n_soal == null ? 0 : Number(r.n_soal)),
  result_total: (r.result_total == null || r.result_total === '') ? null : Number(r.result_total),
  result_status: r.result_status || null,
  w_status: r.w_status || 'belum', // belum | sedang | sudah (pelaksanaan wawancara)
});
const mapMyApplicant = (r) => ({
  id: r.id, name: r.name, username: r.username, photo: r.photo || null,
  email: r.email || '', phone: r.phone || '', address: r.address || '',
  education: r.education || '', biodata_completed: !!r.biodata_completed,
  unit_id: r.unit_id, unit_name: r.unit_name,
  assignment_id: r.assignment_id || null, scheduled_at: r.scheduled_at || null,
  n_soal: (r.n_soal == null ? 0 : Number(r.n_soal)),
  result_total: (r.result_total == null || r.result_total === '') ? null : Number(r.result_total),
  result_status: r.result_status || null,
  w_status: r.w_status || 'belum',
});
const mapAudit = (r) => ({
  id: r.id, actor_id: r.actor_id, actor_name: r.actor_name, actor_role: r.actor_role,
  action: r.action, entity: r.entity, entity_id: r.entity_id,
  details: r.details || {}, created_at: r.created_at,
});
const mapApplicantProfile = (r) => ({
  id: r.id, applicant_id: r.applicant_id,
  full_name: r.full_name || '', gelar: r.gelar || '',
  nik: r.nik || '', tempat_lahir: r.tempat_lahir || '',
  tanggal_lahir: r.tanggal_lahir || '', jenis_kelamin: r.jenis_kelamin || '',
  agama: r.agama || '', status_perkawinan: r.status_perkawinan || '',
  alamat: r.alamat || '', no_hp: r.no_hp || '', email: r.email || '',
  photo: r.photo || null,
  pendidikan_terakhir: r.pendidikan_terakhir || '', institusi: r.institusi || '',
  program_studi: r.program_studi || '', tahun_lulus: r.tahun_lulus || '', ipk: r.ipk || '',
  jenis_tenaga: r.jenis_tenaga || '', profesi: r.profesi || '',
  nomor_str: r.nomor_str || '', str_berlaku: r.str_berlaku || '',
  pengalaman_kerja: r.pengalaman_kerja || '',
  pelatihan_sertifikasi: r.pelatihan_sertifikasi || '', kompetensi: r.kompetensi || '',
  no_registrasi: r.no_registrasi || '', kode_formasi: r.kode_formasi || '',
  nama_formasi: r.nama_formasi || '', info_tambahan: r.info_tambahan || '',
  created_by: r.created_by || null, created_at: r.created_at, updated_at: r.updated_at,
  // Data terhubung (hasil JOIN): akun pelamar & unit penempatan terkini —
  // identitas yang sama dengan modul wawancara (users.id).
  applicant_name: r.applicant_name || null, applicant_username: r.applicant_username || null,
  applicant_email: r.applicant_email || '', account_photo: r.account_photo || null,
  biodata_completed: !!r.biodata_completed,
  unit_id: r.unit_id || null, unit_name: r.unit_name || null,
});

const mapCategory = (r) => ({
  id: r.id, code: r.code, name: r.name, description: r.description || '',
  display_order: (r.display_order == null) ? 0 : Number(r.display_order),
  is_active: !!r.is_active, created_at: r.created_at, updated_at: r.updated_at,
  n_questions: (r.n_questions == null) ? null : Number(r.n_questions),
});
const mapPanelRow = (r) => ({
  id: r.id, applicant_id: r.applicant_id, examiner_id: r.examiner_id,
  examiner_name: r.examiner_name || null, examiner_username: r.examiner_username || null,
  examiner_photo: r.examiner_photo || null,
  session_id: r.session_id || null, session_status: r.session_status || null,
  session_total: (r.session_total == null || r.session_total === '') ? null : Number(r.session_total),
  finalized_at: r.finalized_at || null, updated_at: r.updated_at || null,
});
const mapSession = (r) => ({
  id: r.id, applicant_id: r.applicant_id, examiner_id: r.examiner_id,
  status: r.status || 'draft', notes: r.notes || '',
  recommendation: r.recommendation || null,
  total_score: (r.total_score == null || r.total_score === '') ? null : Number(r.total_score),
  weight_sum: (r.weight_sum == null || r.weight_sum === '') ? null : Number(r.weight_sum),
  finalized_at: r.finalized_at || null,
  reopened_at: r.reopened_at || null, reopen_reason: r.reopen_reason || '',
  reopen_count: (r.reopen_count == null) ? 0 : Number(r.reopen_count),
  reopened_by_name: r.reopened_by_name || null,
  created_at: r.created_at, updated_at: r.updated_at,
});
const mapScore = (r) => ({
  id: r.id, session_id: r.session_id, applicant_id: r.applicant_id,
  examiner_id: r.examiner_id, question_id: r.question_id,
  score: (r.score == null || r.score === '') ? null : Number(r.score),
  note: r.note || '', created_at: r.created_at, updated_at: r.updated_at,
});
const mapRekapRow = (r) => ({
  applicant_id: r.applicant_id,
  applicant_name: r.applicant_name, applicant_username: r.applicant_username,
  applicant_photo: r.applicant_photo || null,
  unit_id: r.unit_id || null, unit_name: r.unit_name || null,
  profesi: r.profesi || '', nama_formasi: r.nama_formasi || '', kode_formasi: r.kode_formasi || '',
  panel: (r.panel || []).map(mapPanelRow),
  n_final: (r.n_final == null) ? 0 : Number(r.n_final),
  n_panel: (r.n_panel == null) ? 0 : Number(r.n_panel),
  total: (r.total == null || r.total === '') ? null : Number(r.total),
  average: (r.average == null || r.average === '') ? null : Number(r.average),
  complete: !!r.complete,
});

const NeonDB = {
  state: 'disconnected', // disconnected | connecting | ok | error
  error: null,
  mode: null,            // 'http' | 'ws'
  client: null,
  _listeners: [],

  onStateChange(fn) { this._listeners.push(fn); },
  _setState(state, error) {
    this.state = state;
    this.error = error || null;
    this._listeners.forEach(fn => { try { fn(state, error); } catch (e) { /* abaikan */ } });
  },

  // Bentuk kembali dibakukan menjadi { rows: [...] }:
  // mode HTTP driver Neon mengembalikan array baris langsung,
  // mode WS (pg Pool) mengembalikan pg Result.
  _norm(res) {
    if (Array.isArray(res)) return { rows: res };
    if (res && Array.isArray(res.rows)) return res;
    return { rows: [] };
  },

  async query(text, params = []) {
    // Guard hanya cek client: ensureSchemaAndSeed() dijalankan saat state
    // masih 'connecting' (sebelum _setState('ok')) tepat setelah client siap.
    if (!this.client) {
      throw new Error('Database belum terhubung.');
    }
    try {
      return this._norm(await this.client.query(text, params));
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      toast('Database error: ' + msg, 'error');
      throw err;
    }
  },

  async connect() {
    if (this.state === 'ok' || this.state === 'connecting') return;
    this._setState('connecting');

    // channel_binding tidak didukung driver serverless — buang dari URL
    const conn = NEON_CONNECTION_STRING.replace(/&?channel_binding=[^&]*/g, '');

    try {
      // 1) Muat driver (vendor lokal dulu, lalu CDN)
      let mod = null, loadErr = null;
      for (const url of NEON_DRIVER_URLS) {
        try { mod = await import(url); break; } catch (e) { loadErr = e; }
      }
      if (!mod) {
        throw new Error('Driver Neon gagal dimuat: ' +
          (loadErr && loadErr.message ? loadErr.message : 'tidak ada sumber tersedia'));
      }
      // Matikan banner peringatan driver di console browser (cosmetik)
      if (mod.neonConfig) {
        try { mod.neonConfig.disableWarningInBrowsers = true; } catch (e) { /* abaikan */ }
      }

      // 2) Mode HTTP (fetch ke proxy Neon) — tercepat
      let httpErr = null;
      try {
        const httpFn = mod.neon(conn);
        await httpFn.query('SELECT 1');
        this.client = httpFn;
        this.mode = 'http';
      } catch (e) {
        httpErr = e;
      }

      // 3) Fallback: mode WebSocket (protokol pg over wss) — kebal CORS
      if (!this.client) {
        try {
          if (mod.neonConfig && typeof WebSocket !== 'undefined') {
            mod.neonConfig.webSocketConstructor = WebSocket;
          }
          const pool = new mod.Pool({ connectionString: conn, max: 1 });
          await pool.query('SELECT 1');
          this.client = pool;
          this.mode = 'ws';
        } catch (e) {
          throw new Error('HTTP: ' + (httpErr && httpErr.message ? httpErr.message : httpErr) +
            ' | WebSocket: ' + (e && e.message ? e.message : e));
        }
      }

      // 4) Pastikan schema + data dummy siap
      await this.ensureSchemaAndSeed();
      this._setState('ok');
    } catch (err) {
      this.client = null;
      this.mode = null;
      this._setState('error', err && err.message ? err.message : String(err));
      throw err;
    }
  },

};

// Idempoten: CREATE IF NOT EXISTS; seed hanya bila tabel users kosong.
// ID dummy deterministik + ON CONFLICT DO NOTHING → aman dari double-seed.
NeonDB.ensureSchemaAndSeed = async function () {
  const T = DB_SCHEMA + '.';
  for (const stmt of DDL_STATEMENTS) {
    await this.query(stmt);
  }

  // Unit formasi + contoh penugasan awal (idempoten; seed hanya bila tabel
  // units kosong — unit yang dihapus superadmin tidak "hidup" kembali).
  // Diletakkan sebelum pemeriksaan users agar tetap dieksekusi pada database
  // yang sudah berisi data aplikasi.
  const nU = (await this.query('SELECT count(*)::int AS n FROM ' + T + 'units')).rows[0].n;
  if (nU === 0) {
    const insU = multiInsert('units', ['id', 'name'], [],
      SEED_UNITS.map(u => ({ id: u[0], name: u[1] })));
    await this.query(insU.text, insU.params);

    const insE = multiInsert('examiner_unit_assignments',
      ['id', 'examiner_id', 'unit_id', 'status'], [],
      [
        { id: 'xu-siti-ami', examiner_id: 'u-siti', unit_id: 'un-ami', status: 'aktif' },
        { id: 'xu-budi-dr', examiner_id: 'u-budi', unit_id: 'un-dr', status: 'aktif' },
      ]);
    await this.query(insE.text, insE.params);

    const insP = multiInsert('applicant_unit_assignments',
      ['id', 'applicant_id', 'unit_id', 'assigned_by'], [],
      [
        { id: 'xa-andi-ami', applicant_id: 'u-andi', unit_id: 'un-ami', assigned_by: 'u-admin' },
        { id: 'xa-dewi-dr', applicant_id: 'u-dewi', unit_id: 'un-dr', assigned_by: 'u-admin' },
      ]);
    await this.query(insP.text, insP.params);
  }

  // Master kategori & pertanyaan wawancara (modul penilaian multi-pewawancara)
  // — seed hanya bila master kategori masih kosong; database yang sudah diisi
  // (mis. lewat migrations/001) tidak di-seed ulang.
  const nKat = (await this.query(
    'SELECT count(*)::int AS n FROM ' + T + 'question_categories')).rows[0].n;
  if (nKat === 0) {
    const insKat = multiInsert('question_categories',
      ['id', 'code', 'name', 'description', 'display_order'], [], SEED_CATEGORIES);
    await this.query(insKat.text, insKat.params);

    const qwParams = [];
    const qwTuples = SEED_QUESTIONS_WAWANCARA.map(q => {
      const vals = [q.id, q.code, q.text, q.category, q.category_id, q.description,
        q.weight, q.min_score, q.max_score, q.display_order,
        pgTextArray(q.target_professions), q.is_active !== false,
        JSON.stringify(GW_RUBRIC[q.id] || [])];
      return '(' + vals.map(v => { qwParams.push(v); return '$' + qwParams.length; }).join(', ') + ')';
    });
    await this.query(
      'INSERT INTO ' + T + 'questions ' +
      '(id, code, text, category, category_id, description, weight, min_score, max_score, ' +
      'display_order, target_professions, is_active, rubric_options) VALUES ' + qwTuples.join(', ') +
      ' ON CONFLICT DO NOTHING', qwParams);
  }

  const n = (await this.query('SELECT count(*)::int AS n FROM ' + T + 'users')).rows[0].n;
  if (n === 0) {
    const insUsers = multiInsert('users',
    ['id', 'username', 'password', 'role', 'name', 'email', 'phone', 'address',
     'education', 'photo', 'biodata_completed', 'created_at'], [],
    SEED_USERS.map(u => ({
      id: u[0], username: u[1], password: u[2], role: u[3], name: u[4],
      email: u[5], phone: u[6], address: u[7], education: u[8],
      photo: u[9], biodata_completed: u[10],
      created_at: daysAgo(u[11], u[12]),
    })));
  await this.query(insUsers.text, insUsers.params);

  const insQ = multiInsert('questions', ['id', 'text', 'category', 'created_at'], [],
    SEED_QUESTIONS.map((x, i) => ({
      id: x[0], text: x[1], category: x[2],
      created_at: daysAgo(0, 15 * 24 - (i + 1) * 3),
    })));
  await this.query(insQ.text, insQ.params);

  const insA = multiInsert('assignments',
    ['id', 'participant_id', 'interviewer_id', 'question_ids', 'created_at', 'updated_at'],
    ['question_ids'],
    [
      { id: 'a-1', participant_id: 'u-andi', interviewer_id: 'u-siti',
        question_ids: ['q-1', 'q-2', 'q-4', 'q-7', 'q-10'],
        created_at: daysAgo(2), updated_at: daysAgo(2) },
      { id: 'a-2', participant_id: 'u-dewi', interviewer_id: 'u-budi',
        question_ids: ['q-3', 'q-5', 'q-6', 'q-8'],
        created_at: daysAgo(1), updated_at: daysAgo(1) },
    ]);
  await this.query(insA.text, insA.params);

  const scores = { 'q-1': 85, 'q-2': 80, 'q-4': 75, 'q-7': 88, 'q-10': 78 };
  const insR = multiInsert('results',
    ['id', 'assignment_id', 'participant_id', 'interviewer_id', 'scores', 'total',
     'notes', 'status', 'created_at', 'updated_at'],
    ['scores'],
    [
      { id: 'r-1', assignment_id: 'a-1', participant_id: 'u-andi', interviewer_id: 'u-siti',
        scores: scores, total: avgOf(Object.values(scores)),
        notes: 'Komunikasi lancar dan percaya diri. Jawaban motivasi sangat baik. Perlu memperdalam pemahaman teknis terkait posisi yang dilamar.',
        status: 'lulus', created_at: daysAgo(0, 20), updated_at: daysAgo(0, 20) },
    ]);
    await this.query(insR.text, insR.params);
  }
};

/* ============================== KONTROL AKSES & AUDIT ============================== */
// Pembatasan akses diterapkan di lapisan data (API): setiap query pewawancara
// selalu memfilter lewat JOIN tabel penugasan unit di SQL — bukan sekadar
// menyembunyikan menu di frontend.

function actor() {
  return (typeof state !== 'undefined' && state && state.user) ? state.user : null;
}

function requireActor() {
  const u = actor();
  if (!u) throw new Error('Sesi berakhir. Muat ulang halaman dan login kembali.');
  return u;
}

function requireSuperadmin() {
  const u = requireActor();
  if (u.role !== 'superadmin') {
    throw new Error('Akses ditolak: operasi ini hanya untuk Superadmin.');
  }
  return u;
}

function requirePewawancara() {
  const u = requireActor();
  if (u.role !== 'pewawancara') {
    throw new Error('Akses ditolak: operasi ini hanya untuk Pewawancara.');
  }
  return u;
}

// Validasi hak akses pewawancara atas satu pelamar: wajib ada penugasan unit
// BERSTATUS AKTIF pada unit formasi tempat pelamar ditempatkan.
async function assertExaminerCanAccess(applicantId) {
  const u = requirePewawancara();
  const res = await NeonDB.query(
    'SELECT 1 FROM ' + DB_SCHEMA + '.applicant_unit_assignments aua ' +
    'WHERE aua.applicant_id = $1 AND aua.unit_id IN ' +
    '(SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
    "WHERE examiner_id = $2 AND status = 'aktif') LIMIT 1",
    [applicantId, u.id]);
  if (!res.rows.length) {
    throw new Error('Akses ditolak: pelamar berada di luar unit formasi penugasan Anda.');
  }
  return u;
}

// Catat aktivitas penting ke audit_log (user, aksi, waktu, data berubah).
// Kegagalan pencatatan tidak menggagalkan operasi utama.
async function auditLog(action, entity, entityId, details) {
  try {
    const u = actor();
    await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.audit_log ' +
      '(id, actor_id, actor_name, actor_role, action, entity, entity_id, details) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',
      [uid(), u ? u.id : null, u ? u.name : 'sistem', u ? u.role : null,
       action, entity || '', entityId || null, JSON.stringify(details || {})]);
  } catch (e) { /* diamkan */ }
}

// SHA-256 (Web Crypto) untuk hash token sesi. Bila crypto.subtle tidak
// tersedia (mis. dibuka via file://), pakai hash fallback sederhana.
async function sha256hex(text) {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16) + text.length.toString(16);
}

/* ============================== API (query SQL ke Neon) ============================== */

const API = {
  /* AUTH: verifikasi kredensial (demo: password polos; produksi → hash di server).
     Berhasil → buat sesi server-side: token acak disimpan sebagai SHA-256 di
     tabel sessions (kedaluwarsa 7 hari); token asli hanya di localStorage. */
  async authenticate(username, password) {
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.users WHERE lower(username) = lower($1) LIMIT 1',
      [String(username).trim()]);
    const u = res.rows[0] ? mapUser(res.rows[0]) : null;
    if (!u || u.password !== password) {
      throw new Error('Username atau password salah.');
    }
    await NeonDB.query(
      'DELETE FROM ' + DB_SCHEMA + '.sessions WHERE expires_at < NOW()');
    const token = uid() + uid() + uid() + uid();
    const token_hash = await sha256hex(token);
    await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.sessions (id, user_id, token_hash, expires_at) ' +
      "VALUES ($1,$2,$3, NOW() + INTERVAL '7 days')",
      [uid(), u.id, token_hash]);
    auditLog('login', 'users', u.id, { username: u.username });
    return { user: u, token: token };
  },

  /* Identitas dari token sesi (dipakai restoreSession; tidak bisa dipalsukan) */
  async sessionUser(token) {
    if (!token) throw new Error('Sesi tidak ditemukan.');
    const token_hash = await sha256hex(token);
    const res = await NeonDB.query(
      'SELECT us.* FROM ' + DB_SCHEMA + '.sessions s ' +
      'JOIN ' + DB_SCHEMA + '.users us ON us.id = s.user_id ' +
      'WHERE s.token_hash = $1 AND s.expires_at > NOW() LIMIT 1', [token_hash]);
    if (!res.rows[0]) throw new Error('Sesi berakhir. Silakan login kembali.');
    const u = mapUser(res.rows[0]);
    delete u.password;
    return u;
  },

  /* Cabut sesi (logout) */
  async revokeSession(token) {
    if (!token) return;
    const token_hash = await sha256hex(token);
    await NeonDB.query(
      'DELETE FROM ' + DB_SCHEMA + '.sessions WHERE token_hash = $1', [token_hash]);
  },

  /* USERS — role-aware:
     superadmin  → semua akun
     pewawancara → hanya pelamar pada unit formasi penugasan aktifnya (di SQL)
     peserta     → tidak diizinkan (gunakan getUserName untuk nama) */
  async listUsers() {
    const u = requireActor();
    if (u.role === 'superadmin') {
      const res = await NeonDB.query(
        'SELECT * FROM ' + DB_SCHEMA + '.users ORDER BY created_at DESC');
      return res.rows.map(mapUser);
    }
    if (u.role === 'pewawancara') {
      const res = await NeonDB.query(
        'SELECT us.* FROM ' + DB_SCHEMA + '.users us ' +
        'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
        "WHERE us.role = 'peserta' AND aua.unit_id IN " +
        '(SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
        "WHERE examiner_id = $1 AND status = 'aktif') " +
        'ORDER BY us.name', [u.id]);
      // Pewawancara tidak perlu kolom password pelamar
      return res.rows.map(r => { const m = mapUser(r); delete m.password; return m; });
    }
    throw new Error('Akses ditolak: daftar pengguna hanya untuk Superadmin dan Pewawancara.');
  },

  async getUser(id) {
    const u = requireActor();
    if (u.role === 'peserta' && id !== u.id) {
      throw new Error('Akses ditolak: peserta hanya dapat mengakses data dirinya sendiri.');
    }
    if (u.role === 'pewawancara' && id !== u.id) {
      const ok = await NeonDB.query(
        'SELECT 1 FROM ' + DB_SCHEMA + '.applicant_unit_assignments aua ' +
        'JOIN ' + DB_SCHEMA + '.users us ON us.id = aua.applicant_id ' +
        "WHERE aua.applicant_id = $1 AND us.role = 'peserta' AND aua.unit_id IN " +
        '(SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
        "WHERE examiner_id = $2 AND status = 'aktif') LIMIT 1",
        [id, u.id]);
      if (!ok.rows.length) {
        throw new Error('Akses ditolak: pelamar di luar unit formasi penugasan Anda.');
      }
    }
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.users WHERE id = $1', [id]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  },

  /* Nama saja (aman untuk semua role yang sudah login) — dipakai peserta
     untuk menampilkan nama pewawancara pada halamannya. */
  async getUserName(id) {
    requireActor();
    const res = await NeonDB.query(
      'SELECT id, name FROM ' + DB_SCHEMA + '.users WHERE id = $1', [id]);
    return res.rows[0] || null;
  },

  /* Satu pelamar dengan validasi akses penuh (getUser memfilter per role:
     pewawancara hanya pelamar pada unit penugasan aktifnya). */
  async getApplicant(id) {
    return this.getUser(id);
  },

  async createUser(p) {
    requireSuperadmin();
    try {
      const res = await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.users ' +
        '(id, username, password, role, name, email, photo, biodata_completed, created_at, updated_at) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,NULL,FALSE,NOW(),NOW()) RETURNING *',
        [uid(), p.username.trim(), p.password, p.role, p.name.trim(), p.email || '']);
      auditLog('user_create', 'users', res.rows[0].id, { username: p.username, role: p.role });
      return mapUser(res.rows[0]);
    } catch (err) {
      if (err && err.code === '23505') throw new Error('Username sudah digunakan.');
      throw err;
    }
  },

  async updateUser(id, patch) {
    const u = requireActor();
    if (u.role !== 'superadmin') {
      // Pengguna biasa hanya boleh memperbarui biodata dirinya sendiri,
      // dan hanya pada kolom biodata (role/username/password terkunci).
      if (id !== u.id) {
        throw new Error('Akses ditolak: hanya Superadmin yang dapat mengubah akun lain.');
      }
      const ALLOWED = ['name', 'email', 'phone', 'address', 'education', 'photo', 'biodata_completed'];
      patch = Object.fromEntries(Object.entries(patch).filter(([k]) => ALLOWED.includes(k)));
    }
    const COLS = {
      name: 'name', username: 'username', email: 'email', phone: 'phone',
      address: 'address', education: 'education', photo: 'photo',
      biodata_completed: 'biodata_completed', password: 'password',
    };
    if (patch.username !== undefined) {
      const uname = String(patch.username).trim();
      const clash = await NeonDB.query(
        'SELECT 1 FROM ' + DB_SCHEMA + '.users WHERE lower(username) = lower($1) AND id <> $2 LIMIT 1',
        [uname, id]);
      if (clash.rows.length) throw new Error('Username sudah digunakan.');
      patch = Object.assign({}, patch, { username: uname });
    }
    const keys = Object.keys(patch).filter(k => COLS[k] && patch[k] !== undefined);
    if (!keys.length) return this.getUser(id);

    const params = [];
    const sets = keys.map(k => {
      let v = patch[k];
      if (k === 'username') v = String(v).trim();
      if (k === 'photo') v = v || null;
      params.push(v);
      return COLS[k] + ' = $' + params.length;
    });
    params.push(id);
    const res = await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.users SET ' + sets.join(', ') +
      ', updated_at = NOW() WHERE id = $' + params.length + ' RETURNING *',
      params);
    if (!res.rows[0]) throw new Error('Pengguna tidak ditemukan.');
    return mapUser(res.rows[0]);
  },

  /* Penugasan & hasil peserta ikut terhapus (ON DELETE CASCADE) */
  async deleteUser(id) {
    requireSuperadmin();
    await NeonDB.query('DELETE FROM ' + DB_SCHEMA + '.users WHERE id = $1', [id]);
  },

  /* QUESTIONS */
  async listQuestions() {
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.questions ORDER BY created_at, id');
    return res.rows.map(mapQuestion);
  },

  async createQuestion(p) {
    requireSuperadmin();
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.questions (id, text, category, created_at) ' +
      'VALUES ($1,$2,$3,NOW()) RETURNING *',
      [uid(), p.text.trim(), p.category || 'Umum']);
    return mapQuestion(res.rows[0]);
  },

  async updateQuestion(id, patch) {
    requireSuperadmin();
    const res = await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.questions SET text = $1, category = $2 WHERE id = $3 RETURNING *',
      [patch.text, patch.category || 'Umum', id]);
    if (!res.rows[0]) throw new Error('Pertanyaan tidak ditemukan.');
    return mapQuestion(res.rows[0]);
  },

  /* Hapus pertanyaan + bersihkan referensinya di penugasan & hasil */
  async deleteQuestion(id) {
    requireSuperadmin();
    await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.assignments ' +
      "SET question_ids = (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) " +
      'FROM jsonb_array_elements_text(question_ids) AS x(e) WHERE e <> $1), ' +
      'updated_at = NOW() ' +
      'WHERE question_ids @> to_jsonb($1::text)', [id]);

    const res = await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.results SET scores = scores - $1, updated_at = NOW() ' +
      'WHERE scores ? $1 RETURNING id, scores', [id]);
    for (const row of res.rows) {
      const vals = Object.values(row.scores || {}).filter(v => typeof v === 'number');
      await NeonDB.query(
        'UPDATE ' + DB_SCHEMA + '.results SET total = $2 WHERE id = $1',
        [row.id, avgOf(vals)]);
    }

    await NeonDB.query('DELETE FROM ' + DB_SCHEMA + '.questions WHERE id = $1', [id]);
  },

  /* ASSIGNMENTS — role-aware (pembatasan di SQL):
     superadmin  → semua penugasan
     pewawancara → hanya penugasan pelamar pada unit penugasan aktifnya
     peserta     → hanya penugasannya sendiri */
  async listAssignments() {
    const u = requireActor();
    if (u.role === 'superadmin') {
      const res = await NeonDB.query('SELECT * FROM ' + DB_SCHEMA + '.assignments');
      return res.rows.map(mapAssignment);
    }
    if (u.role === 'pewawancara') {
      const res = await NeonDB.query(
        'SELECT a.* FROM ' + DB_SCHEMA + '.assignments a ' +
        'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = a.participant_id ' +
        'WHERE aua.unit_id IN (SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
        "WHERE examiner_id = $1 AND status = 'aktif')", [u.id]);
      return res.rows.map(mapAssignment);
    }
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.assignments WHERE participant_id = $1', [u.id]);
    return res.rows.map(mapAssignment);
  },

  async saveAssignment({ participant_id, interviewer_id, question_ids, scheduled_at }) {
    const u = requireActor();
    if (u.role === 'pewawancara') {
      // Validasi hak akses di lapisan data + paksa pewawancara = sesi aktif
      // (tidak bisa menyimpan atas nama pewawancara lain).
      await assertExaminerCanAccess(participant_id);
      interviewer_id = u.id;
    } else if (u.role !== 'superadmin') {
      throw new Error('Akses ditolak: hanya pewawancara/superadmin yang menetapkan soal.');
    }
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.assignments ' +
      '(id, participant_id, interviewer_id, question_ids, scheduled_at, created_at, updated_at) ' +
      'VALUES ($1,$2,$3,$4::jsonb,$5,NOW(),NOW()) ' +
      'ON CONFLICT (participant_id) DO UPDATE SET ' +
      'interviewer_id = EXCLUDED.interviewer_id, question_ids = EXCLUDED.question_ids, ' +
      'scheduled_at = EXCLUDED.scheduled_at, updated_at = NOW() RETURNING *',
      [uid(), participant_id, interviewer_id, JSON.stringify(question_ids), scheduled_at || null]);
    const row = mapAssignment(res.rows[0]);
    auditLog('assignment_save', 'assignments', row.id,
      { participant_id, interviewer_id: row.interviewer_id,
        jumlah_soal: (question_ids || []).length, scheduled_at: row.scheduled_at });
    return row;
  },

  /* RESULTS — role-aware (pembatasan di SQL) */
  async listResults() {
    const u = requireActor();
    if (u.role === 'superadmin') {
      const res = await NeonDB.query('SELECT * FROM ' + DB_SCHEMA + '.results');
      return res.rows.map(mapResult);
    }
    if (u.role === 'pewawancara') {
      const res = await NeonDB.query(
        'SELECT r.* FROM ' + DB_SCHEMA + '.results r ' +
        'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = r.participant_id ' +
        'WHERE aua.unit_id IN (SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
        "WHERE examiner_id = $1 AND status = 'aktif')", [u.id]);
      return res.rows.map(mapResult);
    }
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.results WHERE participant_id = $1', [u.id]);
    return res.rows.map(mapResult);
  },

  async saveResult({ participant_id, interviewer_id, assignment_id, scores, total, notes, status }) {
    const u = requireActor();
    if (u.role === 'pewawancara') {
      // Pewawancara hanya boleh menilai pelamar pada unit penugasan aktifnya
      await assertExaminerCanAccess(participant_id);
      interviewer_id = u.id;
    } else if (u.role !== 'superadmin') {
      throw new Error('Akses ditolak: hanya pewawancara/superadmin yang menilai.');
    }
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.results ' +
      '(id, assignment_id, participant_id, interviewer_id, scores, total, notes, status, created_at, updated_at) ' +
      'VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,NOW(),NOW()) ' +
      'ON CONFLICT (participant_id) DO UPDATE SET ' +
      'assignment_id = EXCLUDED.assignment_id, interviewer_id = EXCLUDED.interviewer_id, ' +
      'scores = EXCLUDED.scores, total = EXCLUDED.total, notes = EXCLUDED.notes, ' +
      'status = EXCLUDED.status, updated_at = NOW() RETURNING *',
      [uid(), assignment_id || null, participant_id, interviewer_id,
       JSON.stringify(scores || {}), total, notes || '', status]);
    const row = mapResult(res.rows[0]);
    auditLog('result_save', 'results', row.id,
      { participant_id, interviewer_id: row.interviewer_id, total: row.total, status: row.status });
    return row;
  },

  async deleteResult(id) {
    requireSuperadmin();
    await NeonDB.query('DELETE FROM ' + DB_SCHEMA + '.results WHERE id = $1', [id]);
  },

  /* ====================== MASTER KATEGORI PERTANYAAN ======================
     Dikelola Superadmin pada menu Kelola Pertanyaan. Semua role yang sudah
     login boleh MEMBACA (form penilaian pewawancara membutuhkan daftar
     kategori); perubahan data hanya Superadmin. */

  async listCategories() {
    requireActor();
    const res = await NeonDB.query(
      'SELECT c.*, (SELECT count(*)::int FROM ' + DB_SCHEMA + '.questions q ' +
      'WHERE q.category_id = c.id) AS n_questions ' +
      'FROM ' + DB_SCHEMA + '.question_categories c ORDER BY c.display_order, c.code');
    return res.rows.map(mapCategory);
  },

  async saveCategory(p) {
    requireSuperadmin();
    const name = String(p.name || '').trim();
    const description = String(p.description || '').trim().slice(0, 500);
    const display_order = Number.isFinite(Number(p.display_order)) ? Number(p.display_order) : 0;
    const is_active = p.is_active === undefined ? true : !!p.is_active;
    if (name.length < 3) throw new Error('Nama kategori minimal 3 karakter.');

    if (p.id) {
      const res = await NeonDB.query(
        'UPDATE ' + DB_SCHEMA + '.question_categories ' +
        'SET name = $2, description = $3, display_order = $4, is_active = $5, updated_at = NOW() ' +
        'WHERE id = $1 RETURNING *', [p.id, name, description, display_order, is_active]);
      if (!res.rows.length) throw new Error('Kategori tidak ditemukan.');
      // Selaraskan label kategori lama (kolom `category`) pada pertanyaannya
      const old = mapCategory(res.rows[0]);
      await NeonDB.query(
        'UPDATE ' + DB_SCHEMA + '.questions SET category = $2 WHERE category_id = $1',
        [p.id, old.name]);
      auditLog('category_update', 'question_categories', p.id, { name });
      return mapCategory(res.rows[0]);
    }

    // Kode otomatis KAT-01, KAT-02, ... (lanjut dari nomor terbesar)
    const mx = await NeonDB.query(
      "SELECT COALESCE(max(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::bigint), 0)::int AS n " +
      'FROM ' + DB_SCHEMA + '.question_categories WHERE code ~ \'^KAT-[0-9]+$\'');
    const nextNo = (mx.rows[0].n || 0) + 1;
    const code = 'KAT-' + String(nextNo).padStart(2, '0');
    try {
      const res = await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.question_categories ' +
        '(id, code, name, description, display_order, is_active) ' +
        'VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [uid(), code, name, description, display_order, is_active]);
      auditLog('category_create', 'question_categories', res.rows[0].id, { code, name });
      return mapCategory(res.rows[0]);
    } catch (err) {
      if (err && err.code === '23505') {
        throw new Error('Kode/nama kategori sudah digunakan: ' + code + ' / ' + name);
      }
      throw err;
    }
  },

  async deleteCategory(id) {
    requireSuperadmin();
    const n = (await NeonDB.query(
      'SELECT count(*)::int AS n FROM ' + DB_SCHEMA + '.questions WHERE category_id = $1',
      [id])).rows[0].n;
    if (n > 0) {
      throw new Error('Kategori masih memiliki ' + n + ' pertanyaan. Pindahkan atau hapus pertanyaannya terlebih dahulu.');
    }
    const res = await NeonDB.query(
      'DELETE FROM ' + DB_SCHEMA + '.question_categories WHERE id = $1 RETURNING id, name', [id]);
    if (!res.rows.length) throw new Error('Kategori tidak ditemukan.');
    auditLog('category_delete', 'question_categories', id, { name: res.rows[0].name });
    return true;
  },

  async setCategoryStatus(id, is_active) {
    requireSuperadmin();
    const res = await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.question_categories SET is_active = $2, updated_at = NOW() ' +
      'WHERE id = $1 RETURNING *', [id, !!is_active]);
    if (!res.rows.length) throw new Error('Kategori tidak ditemukan.');
    const row = mapCategory(res.rows[0]);
    auditLog('category_status', 'question_categories', id,
      { name: row.name, is_active: row.is_active });
    return row;
  },

  /* ====================== PERTANYAAN WAWANCARA (master) ====================== */

  /* Kode pertanyaan otomatis Q-0001, Q-0002, ... */
  async _nextQuestionCode() {
    const mx = await NeonDB.query(
      "SELECT COALESCE(max(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::bigint), 0)::int AS n " +
      'FROM ' + DB_SCHEMA + '.questions WHERE code ~ \'^Q-[0-9]+$\'');
    return 'Q-' + String((mx.rows[0].n || 0) + 1).padStart(4, '0');
  },

  /* Tambah / ubah pertanyaan master. patch: { id?, category_id, text, code?,
     description?, weight?, min_score?, max_score?, display_order?,
     target_professions?, is_active? }. Kolom lama `category` (nama kategori)
     ikut diselaraskan agar seluruh fitur lama tetap tampil benar. */
  async saveQuestionWawancara(patch) {
    requireSuperadmin();
    const text = String(patch.text || '').trim();
    if (text.length < 5) throw new Error('Isi pertanyaan minimal 5 karakter.');
    const cat = (await NeonDB.query(
      'SELECT id, name FROM ' + DB_SCHEMA + '.question_categories WHERE id = $1',
      [patch.category_id]));
    if (!cat.rows.length) throw new Error('Kategori pertanyaan tidak ditemukan.');
    const description = String(patch.description || '').trim().slice(0, 500);
    const weight = Math.max(0, Number(patch.weight ?? 1) || 0);
    const min_score = Number.isFinite(Number(patch.min_score)) ? Number(patch.min_score) : 0;
    const max_score = Number.isFinite(Number(patch.max_score)) ? Number(patch.max_score) : 100;
    if (max_score < min_score) throw new Error('Skor maksimal tidak boleh lebih kecil dari skor minimal.');
    const target = (patch.target_professions || []).map(v => String(v).trim()).filter(Boolean);
    const is_active = patch.is_active === undefined ? true : !!patch.is_active;

    if (patch.id) {
      let display_order = patch.display_order;
      if (!Number.isFinite(Number(display_order))) {
        const cur = await NeonDB.query(
          'SELECT display_order FROM ' + DB_SCHEMA + '.questions WHERE id = $1', [patch.id]);
        display_order = cur.rows.length ? Number(cur.rows[0].display_order) : 0;
      }
      const res = await NeonDB.query(
        'UPDATE ' + DB_SCHEMA + '.questions SET text = $2, category = $3, category_id = $4, ' +
        'description = $5, weight = $6, min_score = $7, max_score = $8, display_order = $9, ' +
        'target_professions = $10::text[], is_active = $11, updated_at = NOW() ' +
        'WHERE id = $1 RETURNING *',
        [patch.id, text, cat.rows[0].name, patch.category_id, description, weight,
         min_score, max_score, Number(display_order), pgTextArray(target), is_active]);
      if (!res.rows.length) throw new Error('Pertanyaan tidak ditemukan.');
      auditLog('question_save', 'questions', patch.id, { text: text.slice(0, 120) });
      return mapQuestion(res.rows[0]);
    }

    const code = (patch.code && String(patch.code).trim()) || await this._nextQuestionCode();
    const mx = await NeonDB.query(
      'SELECT COALESCE(max(display_order),0)::int AS m FROM ' + DB_SCHEMA + '.questions WHERE category_id = $1',
      [patch.category_id]);
    const display_order = Number.isFinite(Number(patch.display_order))
      ? Number(patch.display_order) : (Number(mx.rows[0].m) + 1);
    try {
      const res = await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.questions ' +
        '(id, code, text, category, category_id, description, weight, min_score, max_score, ' +
        'display_order, target_professions, is_active) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text[],$12) RETURNING *',
        [uid(), code, text, cat.rows[0].name, patch.category_id, description, weight,
         min_score, max_score, display_order, pgTextArray(target), is_active]);
      auditLog('question_create', 'questions', res.rows[0].id,
        { code, kategori: cat.rows[0].name, text: text.slice(0, 120) });
      return mapQuestion(res.rows[0]);
    } catch (err) {
      if (err && err.code === '23505' && String(err.message || '').includes('tiq_code_unique')) {
        throw new Error('Kode pertanyaan "' + code + '" sudah dipakai pertanyaan lain.');
      }
      throw err;
    }
  },

  /* Pindahkan pertanyaan ke kategori lain (urutan ditempatkan di akhir). */
  async moveQuestionToCategory(id, category_id) {
    requireSuperadmin();
    const cat = (await NeonDB.query(
      'SELECT id, name FROM ' + DB_SCHEMA + '.question_categories WHERE id = $1', [category_id]));
    if (!cat.rows.length) throw new Error('Kategori tujuan tidak ditemukan.');
    const mx = await NeonDB.query(
      'SELECT COALESCE(max(display_order),0)::int AS m FROM ' + DB_SCHEMA + '.questions WHERE category_id = $1',
      [category_id]);
    const res = await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.questions SET category = $2, category_id = $3, ' +
      'display_order = $4, updated_at = NOW() WHERE id = $1 RETURNING *',
      [id, cat.rows[0].name, category_id, Number(mx.rows[0].m) + 1]);
    if (!res.rows.length) throw new Error('Pertanyaan tidak ditemukan.');
    auditLog('question_move', 'questions', id, { ke_kategori: cat.rows[0].name });
    return mapQuestion(res.rows[0]);
  },

  /* Atur urutan pertanyaan dalam kategorinya (naik/turun satu posisi). */
  async reorderQuestion(id, direction) {
    requireSuperadmin();
    const cur = (await NeonDB.query(
      'SELECT id, category_id, display_order FROM ' + DB_SCHEMA + '.questions WHERE id = $1', [id]));
    if (!cur.rows.length) throw new Error('Pertanyaan tidak ditemukan.');
    const c = cur.rows[0];
    const dir = direction === 'up' ? -1 : 1;
    const nb = (await NeonDB.query(
      'SELECT id, display_order FROM ' + DB_SCHEMA + '.questions ' +
      'WHERE category_id = $1 AND display_order ' + (dir < 0 ? '<' : '>') + ' $2 ' +
      'ORDER BY display_order ' + (dir < 0 ? 'DESC' : 'ASC') + ' LIMIT 1',
      [c.category_id, c.display_order]));
    if (!nb.rows.length) return mapQuestion((await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.questions WHERE id = $1', [id])).rows[0]);
    const n = nb.rows[0];
    await NeonDB.query('UPDATE ' + DB_SCHEMA + '.questions SET display_order = $2, updated_at = NOW() WHERE id = $1',
      [n.id, c.display_order]);
    await NeonDB.query('UPDATE ' + DB_SCHEMA + '.questions SET display_order = $2, updated_at = NOW() WHERE id = $1',
      [c.id, n.display_order]);
    auditLog('question_reorder', 'questions', id, { arah: direction });
    return true;
  },

  /* Tambah beberapa pertanyaan sekaligus dalam satu kategori. */
  async addQuestionsBulk(category_id, texts) {
    requireSuperadmin();
    const cat = (await NeonDB.query(
      'SELECT id, name FROM ' + DB_SCHEMA + '.question_categories WHERE id = $1', [category_id]));
    if (!cat.rows.length) throw new Error('Kategori tidak ditemukan.');
    const list = (texts || []).map(t => String(t || '').trim()).filter(t => t.length >= 5);
    if (!list.length) throw new Error('Isi minimal satu pertanyaan (minimal 5 karakter).');
    const mx = await NeonDB.query(
      'SELECT COALESCE(max(display_order),0)::int AS m FROM ' + DB_SCHEMA + '.questions WHERE category_id = $1',
      [category_id]);
    let order = Number(mx.rows[0].m);
    const created = [];
    for (const t of list) {
      order += 1;
      const code = await this._nextQuestionCode();
      const res = await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.questions ' +
        '(id, code, text, category, category_id, description, weight, min_score, max_score, ' +
        'display_order, target_professions, is_active) ' +
        "VALUES ($1,$2,$3,$4,$5,'',1,0,100,$6,'{}',TRUE) RETURNING *",
        [uid(), code, t, cat.rows[0].name, category_id, order]);
      created.push(mapQuestion(res.rows[0]));
    }
    auditLog('question_bulk', 'questions', category_id,
      { kategori: cat.rows[0].name, jumlah: created.length });
    return created;
  },

  /* ====================== PANEL PEWAWANCARA (Superadmin) ======================
     Penugasan maksimal 3 pewawancara per pelamar (dijaga pula oleh trigger
     database trg_panel_max3). Pewawancara hanya menilai pelamar yang menjadi
     anggota panelnya — penugasan unit tetap menjadi syarat tambahan. */

  /* Rekapitulasi seluruh pelamar + panel + status penilaian per pewawancara.
     Dipakai menu Panel Wawancara, Rekapitulasi, dan dashboard Superadmin. */
  async listRekap() {
    requireSuperadmin();
    const base = await NeonDB.query(
      'SELECT us.id AS applicant_id, us.name AS applicant_name, us.username AS applicant_username, ' +
      'us.photo AS applicant_photo, aua.unit_id, un.name AS unit_name, ' +
      "ap.profesi, ap.nama_formasi, ap.kode_formasi " +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_profiles ap ON ap.applicant_id = us.id ' +
      "WHERE us.role = 'peserta' ORDER BY us.name");
    const panel = await NeonDB.query(
      'SELECT ip.id, ip.applicant_id, ip.examiner_id, ' +
      'us2.name AS examiner_name, us2.username AS examiner_username, us2.photo AS examiner_photo, ' +
      's.id AS session_id, s.status AS session_status, s.total_score AS session_total, ' +
      's.finalized_at, ip.updated_at ' +
      'FROM ' + DB_SCHEMA + '.interviewer_panel ip ' +
      'JOIN ' + DB_SCHEMA + '.users us2 ON us2.id = ip.examiner_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.interview_sessions s ' +
      'ON s.applicant_id = ip.applicant_id AND s.examiner_id = ip.examiner_id ' +
      'ORDER BY ip.applicant_id, ip.created_at');
    const byApl = {};
    panel.rows.forEach(r => { (byApl[r.applicant_id] = byApl[r.applicant_id] || []).push(r); });
    return base.rows.map(r => {
      const members = byApl[r.applicant_id] || [];
      const finals = members.filter(m => m.session_status === 'final' && m.session_total != null);
      // Total & rata-rata hanya ditetapkan setelah SELURUH anggota panel final —
      // pewawancara yang belum menilai tidak dianggap nol.
      const complete = members.length > 0 && finals.length === members.length;
      const total = complete
        ? Math.round(finals.reduce((a, b) => a + Number(b.session_total), 0) * 100) / 100
        : null;
      const average = complete && members.length > 0
        ? Math.round((total / members.length) * 100) / 100 : null;
      return mapRekapRow({
        ...r,
        panel: members,
        n_panel: members.length,
        n_final: finals.length,
        total: total,
        average: average,
        complete: complete,
      });
    });
  },

  /* Simpan panel pewawancara untuk satu pelamar (ganti seluruh anggota).
     Anggota yang dihapus: sesi final tidak boleh dihapus — buka kembali
     terlebih dahulu; sesi draft dihapus bersama skornya (konfirmasi UI). */
  async savePanel(applicant_id, examiner_ids) {
    const me = requireSuperadmin();
    const ap = (await NeonDB.query(
      "SELECT id, role FROM " + DB_SCHEMA + ".users WHERE id = $1 AND role = 'peserta'",
      [applicant_id]));
    if (!ap.rows.length) throw new Error('Pelamar tidak ditemukan / bukan akun peserta.');
    const ids = [...new Set((examiner_ids || []).filter(Boolean))];
    if (ids.length > 3) throw new Error('Maksimal 3 pewawancara per pelamar.');
    for (const ex of ids) {
      const r = (await NeonDB.query('SELECT role FROM ' + DB_SCHEMA + '.users WHERE id = $1', [ex]));
      if (!r.rows.length || r.rows[0].role !== 'pewawancara') {
        throw new Error('Salah satu akun pewawancara tidak valid.');
      }
    }
    const existing = (await NeonDB.query(
      'SELECT examiner_id FROM ' + DB_SCHEMA + '.interviewer_panel WHERE applicant_id = $1',
      [applicant_id])).rows.map(r => r.examiner_id);
    const added = ids.filter(x => !existing.includes(x));
    const removed = existing.filter(x => !ids.includes(x));

    for (const ex of removed) {
      const s = (await NeonDB.query(
        'SELECT status FROM ' + DB_SCHEMA + '.interview_sessions ' +
        'WHERE applicant_id = $1 AND examiner_id = $2', [applicant_id, ex]));
      if (s.rows.length && s.rows[0].status === 'final') {
        const nm = (await NeonDB.query('SELECT name FROM ' + DB_SCHEMA + '.users WHERE id = $1', [ex]));
        throw new Error('Penilaian ' + (nm.rows[0] ? nm.rows[0].name : ex) +
          ' sudah FINAL — buka kembali lewat menu Rekapitulasi sebelum menghapus dari panel.');
      }
    }
    // Hapus anggota yang dicabut beserta sesi draft & skornya (final sudah
    // ditolak di atas); hapus skor dulu, lalu sesi (jaga kebersihan relasi).
    if (removed.length) {
      await NeonDB.query(
        'DELETE FROM ' + DB_SCHEMA + '.interview_scores WHERE applicant_id = $1 ' +
        'AND examiner_id = ANY($2::text[])', [applicant_id, removed]);
      await NeonDB.query(
        'DELETE FROM ' + DB_SCHEMA + '.interview_sessions WHERE applicant_id = $1 ' +
        'AND examiner_id = ANY($2::text[])', [applicant_id, removed]);
      await NeonDB.query(
        'DELETE FROM ' + DB_SCHEMA + '.interviewer_panel WHERE applicant_id = $1 ' +
        'AND examiner_id = ANY($2::text[])', [applicant_id, removed]);
    }
    // Tambah anggota baru (trigger max-3 menjaga batas di level database)
    if (added.length) {
      const params = [];
      const tuples = added.map(x => {
        params.push(uid(), applicant_id, x, me.id);
        const b = params.length;
        return '($' + (b - 3) + ',$' + (b - 2) + ',$' + (b - 1) + ',$' + b + ')';
      });
      await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.interviewer_panel ' +
        '(id, applicant_id, examiner_id, assigned_by) VALUES ' + tuples.join(', '),
        params);
    }
    auditLog('panel_save', 'interviewer_panel', applicant_id,
      { added: added, removed: removed, anggota: ids });
    return { added: added.length, removed: removed.length, anggota: ids };
  },

  /* ====================== PENILAIAN INDEPENDEN (Pewawancara) ======================
     Setiap pewawancara hanya dapat membaca/mengubah penilaian miliknya.
     Pembatasan diterapkan DI DALAM SQL: examiner_id selalu = sesi aktif,
     wajib anggota panel, dan wajib penugasan unit aktif. */

  /* Daftar pelamar yang ditugaskan kepada pewawancara ini + status sesinya
     sendiri (tanpa data pewawancara lain). */
  async listMyPenilaian() {
    const u = requirePewawancara();
    const res = await NeonDB.query(
      'SELECT us.id, us.name, us.username, us.photo, aua.unit_id, un.name AS unit_name, ' +
      'ap.profesi, ap.nama_formasi, ap.kode_formasi, ip.created_at AS panel_since, ' +
      's.id AS session_id, s.status AS my_status, s.total_score AS my_total, ' +
      's.updated_at AS my_updated, s.finalized_at AS my_finalized_at ' +
      'FROM ' + DB_SCHEMA + '.interviewer_panel ip ' +
      'JOIN ' + DB_SCHEMA + '.users us ON us.id = ip.applicant_id ' +
      'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_profiles ap ON ap.applicant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.interview_sessions s ' +
      'ON s.applicant_id = ip.applicant_id AND s.examiner_id = $1 ' +
      "WHERE ip.examiner_id = $1 AND us.role = 'peserta' " +
      'AND aua.unit_id IN (SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
      "WHERE examiner_id = $1 AND status = 'aktif') " +
      'ORDER BY un.name, us.name', [u.id]);
    const rows = res.rows.map(r => ({
      id: r.id, name: r.name, username: r.username, photo: r.photo || null,
      unit_id: r.unit_id, unit_name: r.unit_name || null,
      profesi: r.profesi || '', nama_formasi: r.nama_formasi || '', kode_formasi: r.kode_formasi || '',
      panel_since: r.panel_since || null,
      session_id: r.session_id || null,
      my_status: r.my_status || 'belum_mulai',   // belum_mulai | draft | final
      my_total: (r.my_total == null || r.my_total === '') ? null : Number(r.my_total),
      my_updated: r.my_updated || null, my_finalized_at: r.my_finalized_at || null,
    }));
    auditLog('examiner_view_penilaian', 'interviewer_panel', null, { jumlah: rows.length });
    return rows;
  },

  /* Validasi kunci akses pewawancara atas satu pelamar untuk PENILAIAN:
     wajib anggota panel + wajib penugasan unit aktif. */
  async _assertCanScore(applicantId) {
    const u = requirePewawancara();
    const ok = (await NeonDB.query(
      'SELECT 1 FROM ' + DB_SCHEMA + '.interviewer_panel ip ' +
      'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = ip.applicant_id ' +
      'WHERE ip.applicant_id = $1 AND ip.examiner_id = $2 ' +
      'AND aua.unit_id IN (SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
      "WHERE examiner_id = $2 AND status = 'aktif') LIMIT 1",
      [applicantId, u.id]));
    if (!ok.rows.length) {
      throw new Error('Akses ditolak: Anda bukan pewawancara pelamar ini / penugasan unit tidak aktif.');
    }
    return u;
  },

  /* Konteks form penilaian milik pewawancara aktif untuk satu pelamar:
     pertanyaan aktif per kategori sesuai profesi pelamar + sesi + skor sendiri.
     Tidak menyertakan data penilaian pewawancara lain. */
  async getScoringData(applicant_id) {
    const u = await this._assertCanScore(applicant_id);
    const ap = (await NeonDB.query(
      'SELECT us.id, us.name, us.username, us.photo, aua.unit_id, un.name AS unit_name, ' +
      'ap.profesi, ap.nama_formasi, ap.kode_formasi, ap.gelar ' +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_profiles ap ON ap.applicant_id = us.id ' +
      'WHERE us.id = $1 LIMIT 1', [applicant_id]));
    if (!ap.rows.length) throw new Error('Pelamar tidak ditemukan.');
    const a = ap.rows[0];
    const profesi = String(a.profesi || '').trim().toLowerCase();

    const qs = (await NeonDB.query(
      'SELECT q.*, c.name AS category_name, c.display_order AS cat_order, c.is_active AS cat_active ' +
      'FROM ' + DB_SCHEMA + '.questions q ' +
      'JOIN ' + DB_SCHEMA + '.question_categories c ON c.id = q.category_id ' +
      'WHERE q.is_active AND c.is_active ' +
      'ORDER BY c.display_order, q.display_order, q.code, q.id'));
    // Pertanyaan khusus profesi hanya untuk profesi yang sesuai; '{}' = semua.
    const questions = qs.rows
      .map(mapQuestion)
      .filter(q => !q.target_professions.length ||
        q.target_professions.some(t => String(t).trim().toLowerCase() === profesi));

    const sess = (await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.interview_sessions WHERE applicant_id = $1 AND examiner_id = $2',
      [applicant_id, u.id]));
    const sc = (await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.interview_scores WHERE applicant_id = $1 AND examiner_id = $2 ' +
      'ORDER BY updated_at', [applicant_id, u.id]));
    return {
      applicant: {
        id: a.id, name: a.name, username: a.username, photo: a.photo || null,
        gelar: a.gelar || '', unit_id: a.unit_id, unit_name: a.unit_name || null,
        profesi: a.profesi || '', nama_formasi: a.nama_formasi || '', kode_formasi: a.kode_formasi || '',
      },
      questions: questions,
      session: sess.rows[0] ? mapSession(sess.rows[0]) : null,
      scores: sc.rows.map(mapScore),
    };
  },

  /* Simpan sementara (draft): upsert sesi + skor milik pewawancara aktif.
     UNIQUE(applicant_id, examiner_id, question_id) menjamin refresh/login
     ulang tidak menghasilkan duplikasi. Sesi final tidak boleh diubah. */
  async saveScoreDraft(applicant_id, entries, notes, recommendation) {
    const u = await this._assertCanScore(applicant_id);
    const cur = (await NeonDB.query(
      'SELECT status FROM ' + DB_SCHEMA + '.interview_sessions WHERE applicant_id = $1 AND examiner_id = $2',
      [applicant_id, u.id]));
    if (cur.rows.length && cur.rows[0].status === 'final') {
      throw new Error('Penilaian sudah difinalisasi dan terkunci. Minta Superadmin membuka kembali bila perlu koreksi.');
    }
    const rec = (recommendation === 'lulus' || recommendation === 'tidak_lulus') ? recommendation : null;
    const cleanNotes = String(notes || '').trim().slice(0, 2000);

    // Validasi nilai terhadap pertanyaan yang AKTIF pada konteks pelamar ini
    // (pertanyaan nonaktif tidak menerima nilai baru — di server, bukan UI).
    const ctx = await this.getScoringData(applicant_id);
    const qMap = {};
    ctx.questions.forEach(q => { qMap[q.id] = q; });
    const list = (entries || []).filter(e => e && qMap[e.question_id]);
    for (const e of list) {
      const q = qMap[e.question_id];
      const n = Number(e.score);
      if (!Number.isFinite(n) || n < q.min_score || n > q.max_score) {
        throw new Error('Nilai untuk "' + q.text.slice(0, 60) + '..." harus ' +
          q.min_score + '–' + q.max_score + '.');
      }
    }

    // Upsert sesi (tetap draft)
    const sessUp = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.interview_sessions ' +
      '(id, applicant_id, examiner_id, status, notes, recommendation) ' +
      "VALUES ($1,$2,$3,'draft',$4,$5) " +
      'ON CONFLICT (applicant_id, examiner_id) DO UPDATE SET ' +
      'notes = EXCLUDED.notes, recommendation = EXCLUDED.recommendation, updated_at = NOW() ' +
      'RETURNING id',
      [uid(), applicant_id, u.id, cleanNotes, rec]);
    const sessionId = sessUp.rows[0].id;

    // Upsert skor (multi-baris, ON CONFLICT per pertanyaan)
    if (list.length) {
      const params = [];
      const tuples = list.map(e => {
        params.push(uid(), sessionId, applicant_id, u.id, e.question_id, Number(e.score),
          String(e.note || '').trim().slice(0, 500));
        const b = params.length;
        return '($' + (b - 6) + ',$' + (b - 5) + ',$' + (b - 4) + ',$' + (b - 3) +
          ',$' + (b - 2) + ',$' + (b - 1) + ',$' + b + ')';
      });
      await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.interview_scores ' +
        '(id, session_id, applicant_id, examiner_id, question_id, score, note) VALUES ' + tuples.join(', ') +
        ' ON CONFLICT (applicant_id, examiner_id, question_id) DO UPDATE SET ' +
        'session_id = EXCLUDED.session_id, score = EXCLUDED.score, note = EXCLUDED.note, updated_at = NOW()',
        params);
    }
    auditLog('score_draft', 'interview_sessions', applicant_id,
      { examiner_id: u.id, jumlah_nilai: list.length });

    const after = await this.getScoringData(applicant_id);
    return { session: after.session, scores: after.scores };
  },

  /* Finalisasi: kunci penilaian pewawancara untuk pelamar ini. Minimal satu
     pertanyaan wajib bernilai; total dihitung dari (nilai × bobot) pertanyaan
     yang dinilai / jumlah bobotnya — sehingga pewawancara dapat memakai set
     soal terpandu (inti) maupun set lengkap. Semua yang pernah dinilai tetap
     terekam; UI mendorong kelengkapan sebelum finalisasi. */
  async finalizeSession(applicant_id, notes, recommendation) {
    const u = await this._assertCanScore(applicant_id);
    const ctx = await this.getScoringData(applicant_id);
    if (ctx.session && ctx.session.status === 'final') {
      throw new Error('Penilaian sudah difinalisasi.');
    }
    if (!ctx.questions.length) {
      throw new Error('Belum ada pertanyaan aktif untuk pelamar ini. Hubungi Superadmin.');
    }
    const scoreMap = {};
    ctx.scores.forEach(s => { scoreMap[s.question_id] = s.score; });
    const scored = ctx.questions.filter(q => scoreMap[q.id] !== undefined && scoreMap[q.id] !== null);
    if (!scored.length) {
      throw new Error('Belum ada satu pun pertanyaan yang diberi nilai.');
    }
    const rec = (recommendation === 'lulus' || recommendation === 'tidak_lulus')
      ? recommendation : null;
    if (!rec) throw new Error('Pilih rekomendasi akhir (Lulus / Tidak Lulus) sebelum finalisasi.');

    // Nilai akhir pewawancara = Σ(nilai × bobot pertanyaan bernilai) / Σ(bobotnya)
    let wsum = 0, wsx = 0;
    scored.forEach(q => {
      const w = (q.weight > 0 ? Number(q.weight) : 0) || 1;
      wsum += w;
      wsx += Number(scoreMap[q.id]) * w;
    });
    const total = Math.round((wsx / wsum) * 100) / 100;

    await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.interview_sessions ' +
      "(id, applicant_id, examiner_id, status, notes, recommendation, total_score, weight_sum, finalized_at) " +
      "VALUES ($1,$2,$3,'final',$4,$5,$6,$7,NOW()) " +
      'ON CONFLICT (applicant_id, examiner_id) DO UPDATE SET ' +
      'status = $8, notes = EXCLUDED.notes, recommendation = EXCLUDED.recommendation, ' +
      'total_score = EXCLUDED.total_score, weight_sum = EXCLUDED.weight_sum, ' +
      'finalized_at = NOW(), updated_at = NOW()',
      [uid(), applicant_id, u.id, String(notes || '').trim().slice(0, 2000),
       rec, total, wsum, 'final']);
    auditLog('session_finalize', 'interview_sessions', applicant_id,
      { examiner_id: u.id, total: total, rekomendasi: rec });

    await this._syncLegacyResult(applicant_id);
    const after = await this.getScoringData(applicant_id);
    return { session: after.session, total: total };
  },

  /* Sinkronisasi hasil akhir ke tabel `results` yang sudah ada (alur lama:
     halaman Hasil Wawancara peserta, Data Peserta, status pelaksanaan).
     Baris hasil baru ditetapkan HANYA setelah seluruh anggota panel final.
     Tidak ada penilaian lama yang dihapus — hasil lama yang ditimpa dicatat
     di audit_log. */
  async _syncLegacyResult(applicant_id) {
    const panel = (await NeonDB.query(
      'SELECT count(*)::int AS n FROM ' + DB_SCHEMA + '.interviewer_panel WHERE applicant_id = $1',
      [applicant_id])).rows[0].n;
    const finals = (await NeonDB.query(
      'SELECT s.examiner_id, s.total_score, s.notes, s.recommendation, us.name AS examiner_name ' +
      'FROM ' + DB_SCHEMA + '.interview_sessions s ' +
      'JOIN ' + DB_SCHEMA + '.users us ON us.id = s.examiner_id ' +
      "WHERE s.applicant_id = $1 AND s.status = 'final' ORDER BY s.finalized_at",
      [applicant_id])).rows;
    const prev = (await NeonDB.query(
      'SELECT id, total, status FROM ' + DB_SCHEMA + '.results WHERE participant_id = $1',
      [applicant_id])).rows[0] || null;

    if (panel === 3 && finals.length === 3) {
      // Nilai per pertanyaan = rata-rata ketiga pewawancara (jangan nol-kan)
      const avg = (await NeonDB.query(
        'SELECT question_id, ROUND(avg(score)::numeric, 2)::float8 AS v ' +
        'FROM ' + DB_SCHEMA + '.interview_scores WHERE applicant_id = $1 ' +
        'AND examiner_id = ANY($2::text[]) GROUP BY question_id',
        [applicant_id, finals.map(f => f.examiner_id)])).rows;
      const scores = {};
      avg.forEach(r => { scores[r.question_id] = Number(r.v); });
      const total3 = finals.reduce((a, b) => a + Number(b.total_score), 0);
      const meanTotal = Math.round((total3 / 3) * 100) / 100;
      const notes = finals.map((f, i) =>
        'Pewawancara ' + (i + 1) + ' (' + f.examiner_name + '): ' + (f.notes || '-')).join('\n');
      const nLulus = finals.filter(f => f.recommendation === 'lulus').length;
      const nTidak = finals.filter(f => f.recommendation === 'tidak_lulus').length;
      const status = nLulus >= 2 ? 'lulus' : (nTidak >= 2 ? 'tidak_lulus' : 'menunggu');
      await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.results ' +
        '(id, participant_id, interviewer_id, scores, total, notes, status, created_at, updated_at) ' +
        "VALUES ($1,$2,NULL,$3::jsonb,$4,$5,$6,NOW(),NOW()) " +
        'ON CONFLICT (participant_id) DO UPDATE SET interviewer_id = NULL, ' +
        'scores = EXCLUDED.scores, total = EXCLUDED.total, notes = EXCLUDED.notes, ' +
        'status = EXCLUDED.status, updated_at = NOW()',
        ['ir-' + applicant_id, applicant_id, JSON.stringify(scores), meanTotal,
         notes.slice(0, 4000), status]);
      auditLog('result_sync', 'results', (prev ? prev.id : 'ir-' + applicant_id),
        { applicant_id: applicant_id, total_baru: meanTotal, status_baru: status,
          total_sebelum: prev ? prev.total : null, status_sebelum: prev ? prev.status : null });
      return status;
    }
    // Belum lengkap → tandai hasil lama (bila ada) kembali menunggu,
    // tanpa menghapus nilainya.
    if (prev && prev.id === 'ir-' + applicant_id) {
      await NeonDB.query(
        "UPDATE " + DB_SCHEMA + ".results SET status = 'menunggu', updated_at = NOW() " +
        'WHERE id = $1', [prev.id]);
      auditLog('result_sync', 'results', prev.id,
        { applicant_id: applicant_id, catatan: 'penilaian dibuka kembali / belum lengkap' });
    }
    return null;
  },

  /* Buka kembali penilaian final (khusus Superadmin, wajib alasan).
     Skor pewawancara dipertahankan sebagai draft agar dapat dikoreksi. */
  async reopenSession(applicant_id, examiner_id, reason) {
    const me = requireSuperadmin();
    const r = String(reason || '').trim();
    if (r.length < 5) throw new Error('Alasan pembukaan wajib diisi (minimal 5 karakter) untuk jejak audit.');
    const res = await NeonDB.query(
      "UPDATE " + DB_SCHEMA + ".interview_sessions SET status = 'draft', finalized_at = NULL, " +
      'reopened_by = $3, reopened_at = NOW(), reopen_reason = $4, reopen_count = reopen_count + 1, ' +
      'updated_at = NOW() WHERE applicant_id = $1 AND examiner_id = $2 AND status = $5 ' +
      'RETURNING id, examiner_id',
      [applicant_id, examiner_id, me.id, r.slice(0, 500), 'final']);
    if (!res.rows.length) {
      throw new Error('Sesi penilaian tidak ditemukan / belum difinalisasi.');
    }
    const nm = (await NeonDB.query('SELECT name FROM ' + DB_SCHEMA + '.users WHERE id = $1', [examiner_id]));
    auditLog('session_reopen', 'interview_sessions', res.rows[0].id,
      { applicant_id: applicant_id, examiner_id: examiner_id,
        examiner_name: nm.rows[0] ? nm.rows[0].name : examiner_id, alasan: r.slice(0, 200) });
    await this._syncLegacyResult(applicant_id);
    return true;
  },

  /* Detail lengkap satu pelamar untuk modal Rekapitulasi & cetak PDF
     (khusus Superadmin): nilai ketiga pewawancara per kategori. */
  async getRekapDetail(applicant_id) {
    requireSuperadmin();
    const rekap = (await this.listRekap()).find(r => r.applicant_id === applicant_id);
    if (!rekap) throw new Error('Pelamar tidak ditemukan.');
    const sessions = (await NeonDB.query(
      'SELECT s.*, us.name AS examiner_name, us.username AS examiner_username ' +
      'FROM ' + DB_SCHEMA + '.interview_sessions s ' +
      'JOIN ' + DB_SCHEMA + '.users us ON us.id = s.examiner_id ' +
      'WHERE s.applicant_id = $1', [applicant_id])).rows.map(mapSession);
    const scores = (await NeonDB.query(
      'SELECT is2.* FROM ' + DB_SCHEMA + '.interview_scores is2 WHERE is2.applicant_id = $1',
      [applicant_id])).rows.map(mapScore);
    const cats = await this.listCategories();
    const qs = (await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.questions WHERE is_active ORDER BY display_order, id')).rows
      .map(mapQuestion);
    return { rekap: rekap, sessions: sessions, scores: scores, categories: cats, questions: qs };
  },

  /* Statistik dashboard Superadmin (penilaian multi-pewawancara). */
  async listInterviewStats() {
    requireSuperadmin();
    const r = (await NeonDB.query(
      'SELECT ' +
      '(SELECT count(DISTINCT ip.applicant_id)::int FROM ' + DB_SCHEMA + '.interviewer_panel ip ' +
      "JOIN " + DB_SCHEMA + ".users u ON u.id = ip.applicant_id WHERE u.role = 'peserta') AS n_dijadwalkan, " +
      '(SELECT count(DISTINCT s.applicant_id)::int FROM ' + DB_SCHEMA + '.interviewer_panel ip ' +
      'JOIN ' + DB_SCHEMA + '.interview_sessions s ON s.applicant_id = ip.applicant_id ' +
      "AND s.examiner_id = ip.examiner_id WHERE s.status = 'final') AS n_final_sessions, " +
      '(SELECT count(*)::int FROM ' + DB_SCHEMA + '.users WHERE role = $1) AS n_pewawancara, ' +
      '(SELECT count(DISTINCT examiner_id)::int FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
      "WHERE status = 'aktif') AS n_pewawancara_aktif",
      ['pewawancara'])).rows[0];
    const rekap = await this.listRekap();
    const withPanel = rekap.filter(x => x.n_panel > 0);
    return {
      n_dijadwalkan: Number(r.n_dijadwalkan),
      n_lengkap: withPanel.filter(x => x.complete).length,
      n_belum_lengkap: withPanel.filter(x => !x.complete).length,
      n_pewawancara_aktif: Number(r.n_pewawancara_aktif),
      n_pewawancara: Number(r.n_pewawancara),
      n_total_sessions: withPanel.reduce((a, b) => a + b.n_panel, 0),
      n_final_sessions: Number(r.n_final_sessions),
    };
  },

  /* ====================== UNIT FORMASI ====================== */

  async listUnits() {
    requireActor();
    const res = await NeonDB.query('SELECT * FROM ' + DB_SCHEMA + '.units ORDER BY name');
    return res.rows.map(mapUnit);
  },

  async createUnit(name) {
    requireSuperadmin();
    const clean = String(name || '').trim();
    if (clean.length < 3) throw new Error('Nama unit formasi minimal 3 karakter.');
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.units (id, name) VALUES ($1,$2) ' +
      'ON CONFLICT (name) DO NOTHING RETURNING *', [uid(), clean]);
    if (!res.rows.length) throw new Error('Unit formasi "' + clean + '" sudah terdaftar (tidak diduplikasi).');
    auditLog('unit_create', 'units', res.rows[0].id, { name: clean });
    return mapUnit(res.rows[0]);
  },

  /* ====================== PENUGASAN PEWAWANCARA (Superadmin) ====================== */

  async listExaminerAssignments() {
    requireSuperadmin();
    const res = await NeonDB.query(
      'SELECT eua.*, us.name AS examiner_name, us.username AS examiner_username, ' +
      'us.photo AS examiner_photo, un.name AS unit_name ' +
      'FROM ' + DB_SCHEMA + '.examiner_unit_assignments eua ' +
      'JOIN ' + DB_SCHEMA + '.users us ON us.id = eua.examiner_id ' +
      'JOIN ' + DB_SCHEMA + '.units un ON un.id = eua.unit_id ' +
      'ORDER BY un.name, us.name');
    return res.rows.map(mapExaminerAssignment);
  },

  async saveExaminerAssignment({ examiner_id, unit_id, status }) {
    requireSuperadmin();
    const ex = await NeonDB.query(
      'SELECT role FROM ' + DB_SCHEMA + '.users WHERE id = $1', [examiner_id]);
    if (!ex.rows.length || ex.rows[0].role !== 'pewawancara') {
      throw new Error('Akun pewawancara tidak ditemukan / bukan pewawancara.');
    }
    const un = await NeonDB.query(
      'SELECT id FROM ' + DB_SCHEMA + '.units WHERE id = $1', [unit_id]);
    if (!un.rows.length) throw new Error('Unit formasi tidak ditemukan.');
    const st = status === 'nonaktif' ? 'nonaktif' : 'aktif';
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.examiner_unit_assignments (id, examiner_id, unit_id, status) ' +
      'VALUES ($1,$2,$3,$4) ' +
      'ON CONFLICT (examiner_id, unit_id) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW() ' +
      'RETURNING *', [uid(), examiner_id, unit_id, st]);
    const row = mapExaminerAssignment(res.rows[0]);
    auditLog('examiner_assign', 'examiner_unit_assignments', row.id,
      { examiner_id, unit_id, status: st });
    return row;
  },

  async setExaminerAssignmentStatus(id, status) {
    requireSuperadmin();
    const st = status === 'nonaktif' ? 'nonaktif' : 'aktif';
    const res = await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.examiner_unit_assignments SET status = $2, updated_at = NOW() ' +
      'WHERE id = $1 RETURNING *', [id, st]);
    if (!res.rows.length) throw new Error('Penugasan tidak ditemukan.');
    const row = mapExaminerAssignment(res.rows[0]);
    auditLog('examiner_status', 'examiner_unit_assignments', id,
      { examiner_id: row.examiner_id, unit_id: row.unit_id, status: st });
    return row;
  },

  async deleteExaminerAssignment(id) {
    requireSuperadmin();
    const res = await NeonDB.query(
      'DELETE FROM ' + DB_SCHEMA + '.examiner_unit_assignments WHERE id = $1 RETURNING *', [id]);
    if (!res.rows.length) throw new Error('Penugasan tidak ditemukan.');
    const row = mapExaminerAssignment(res.rows[0]);
    auditLog('examiner_revoke', 'examiner_unit_assignments', id,
      { examiner_id: row.examiner_id, unit_id: row.unit_id });
    return row;
  },

  /* ====================== DISTRIBUSI PELAMAR (Superadmin) ====================== */

  /* Seluruh pelamar + unit penempatannya + status pelaksanaan wawancara */
  async listApplicantAssignments() {
    requireSuperadmin();
    const res = await NeonDB.query(
      'SELECT us.id AS applicant_id, us.name AS applicant_name, us.username AS applicant_username, ' +
      'us.photo AS applicant_photo, us.email AS applicant_email, us.biodata_completed, ' +
      'aua.id AS assignment_row_id, aua.unit_id, aua.assigned_by, ' +
      'aua.created_at AS assigned_at, aua.updated_at AS assigned_updated, ' +
      'un.name AS unit_name, ' +
      'a.id AS a_id, a.scheduled_at, COALESCE(jsonb_array_length(a.question_ids), 0) AS n_soal, ' +
      'r.total AS result_total, r.status AS result_status, ' +
      "CASE WHEN r.id IS NOT NULL THEN 'sudah' WHEN a.id IS NOT NULL THEN 'sedang' ELSE 'belum' END AS w_status " +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.assignments a ON a.participant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.results r ON r.participant_id = us.id ' +
      "WHERE us.role = 'peserta' ORDER BY us.name");
    return res.rows.map(mapApplicantAssignment);
  },

  /* Penempatan individual maupun massal (satu query, upsert per pelamar) */
  async assignApplicants(applicantIds, unitId) {
    const me = requireSuperadmin();
    const ids = (applicantIds || []).filter(Boolean);
    if (!ids.length) throw new Error('Pilih minimal satu pelamar.');
    const un = await NeonDB.query(
      'SELECT id, name FROM ' + DB_SCHEMA + '.units WHERE id = $1', [unitId]);
    if (!un.rows.length) throw new Error('Unit formasi tidak ditemukan.');
    const chk = await NeonDB.query(
      "SELECT count(*)::int AS n FROM " + DB_SCHEMA + ".users " +
      "WHERE role = 'peserta' AND id = ANY($1::text[])", [ids]);
    if (chk.rows[0].n !== ids.length) {
      throw new Error('Ada pelamar yang tidak valid / bukan akun peserta.');
    }
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.applicant_unit_assignments ' +
      '(id, applicant_id, unit_id, assigned_by) ' +
      'SELECT gen_random_uuid()::text, t.aid, $2, $3 FROM unnest($1::text[]) AS t(aid) ' +
      'ON CONFLICT (applicant_id) DO UPDATE SET unit_id = EXCLUDED.unit_id, ' +
      'assigned_by = EXCLUDED.assigned_by, updated_at = NOW() ' +
      'RETURNING applicant_id, unit_id', [ids, unitId, me.id]);
    auditLog('applicant_move', 'applicant_unit_assignments', null,
      { jumlah: res.rows.length, unit_id: unitId, unit_name: un.rows[0].name, applicant_ids: ids });
    return { count: res.rows.length, unit: mapUnit(un.rows[0]) };
  },

  async removeApplicantAssignment(applicantId) {
    requireSuperadmin();
    const res = await NeonDB.query(
      'DELETE FROM ' + DB_SCHEMA + '.applicant_unit_assignments WHERE applicant_id = $1 ' +
      'RETURNING id, unit_id', [applicantId]);
    auditLog('applicant_unassign', 'applicant_unit_assignments', null,
      { applicant_id: applicantId, unit_sebelumnya: res.rows[0] ? res.rows[0].unit_id : null });
    return true;
  },

  /* ====================== AKSES PEWAWANCARA (pembatasan di SQL) ====================== */

  /* Unit formasi dengan penugasan AKTIF milik pewawancara yang sedang login */
  async listMyUnits() {
    const u = requireActor();
    if (u.role === 'superadmin') return this.listUnits();
    if (u.role !== 'pewawancara') throw new Error('Akses ditolak.');
    const res = await NeonDB.query(
      'SELECT un.id, un.name FROM ' + DB_SCHEMA + '.units un ' +
      'JOIN ' + DB_SCHEMA + '.examiner_unit_assignments eua ON eua.unit_id = un.id ' +
      "WHERE eua.examiner_id = $1 AND eua.status = 'aktif' AND un.is_active " +
      'ORDER BY un.name', [u.id]);
    return res.rows.map(r => ({ id: r.id, name: r.name }));
  },

  /* Pelamar yang BERHAK diakses pewawancara yang sedang login — filter unit
     (jika diberikan) juga divalidasi agar tidak bisa menarik unit lain. */
  async listMyApplicants(unitFilter) {
    const u = requirePewawancara();
    const params = [u.id];
    let filterSql = '';
    if (unitFilter) {
      const ok = await NeonDB.query(
        "SELECT 1 FROM " + DB_SCHEMA + ".examiner_unit_assignments " +
        "WHERE examiner_id = $1 AND unit_id = $2 AND status = 'aktif' LIMIT 1",
        [u.id, unitFilter]);
      if (!ok.rows.length) throw new Error('Akses ditolak: unit tersebut bukan penugasan Anda.');
      params.push(unitFilter);
      filterSql = ' AND aua.unit_id = $2';
    }
    const res = await NeonDB.query(
      'SELECT us.id, us.name, us.username, us.photo, us.email, us.phone, us.address, us.education, ' +
      'us.biodata_completed, aua.unit_id, un.name AS unit_name, ' +
      'a.id AS assignment_id, a.scheduled_at, COALESCE(jsonb_array_length(a.question_ids), 0) AS n_soal, ' +
      'r.total AS result_total, r.status AS result_status, ' +
      "CASE WHEN r.id IS NOT NULL THEN 'sudah' WHEN a.id IS NOT NULL THEN 'sedang' ELSE 'belum' END AS w_status " +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.assignments a ON a.participant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.results r ON r.participant_id = us.id ' +
      "WHERE us.role = 'peserta' AND aua.unit_id IN " +
      '(SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
      "WHERE examiner_id = $1 AND status = 'aktif')" + filterSql +
      ' ORDER BY un.name, us.name', params);
    const rows = res.rows.map(mapMyApplicant);
    auditLog('examiner_view_applicants', 'applicant_unit_assignments', null,
      { jumlah: rows.length, unit_filter: unitFilter || 'semua' });
    return rows;
  },

  /* ====================== PROFIL PELAMAR ======================
     Menu Profil Pelamar: Superadmin mengelola (CRUD), Pewawancara hanya
     melihat. Pembatasan akses diterapkan DI LAPISAN DATA (SQL), bukan hanya di
     tampilan: pewawancara hanya menerima profil pelamar pada unit formasi
     penugasan aktifnya; peserta ditolak seluruhnya. Unit penempatan selalu
     dibaca dari applicant_unit_assignments (tidak ada salinan di profil). */

  /* SELECT profil + JOIN identitas akun pelamar + unit penempatan.
     superadmin  → seluruh profil (termasuk pelamar belum ditempatkan)
     pewawancara → hanya profil pada unit penugasan aktifnya (filter di SQL)
     peserta     → ditolak */
  async listApplicantProfiles() {
    const u = requireActor();
    const params = [];
    let whereSql = '';
    if (u.role === 'pewawancara') {
      params.push(u.id);
      whereSql = 'WHERE aua.unit_id IN ' +
        '(SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
        "WHERE examiner_id = $1 AND status = 'aktif') ";
    } else if (u.role !== 'superadmin') {
      throw new Error('Akses ditolak: Profil Pelamar hanya untuk Superadmin dan Pewawancara.');
    }
    const res = await NeonDB.query(
      'SELECT p.*, us.name AS applicant_name, us.username AS applicant_username, ' +
      'us.email AS applicant_email, us.photo AS account_photo, us.biodata_completed, ' +
      'aua.unit_id, un.name AS unit_name ' +
      'FROM ' + DB_SCHEMA + '.applicant_profiles p ' +
      'JOIN ' + DB_SCHEMA + '.users us ON us.id = p.applicant_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = p.applicant_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      whereSql + 'ORDER BY us.name', params);
    const rows = res.rows.map(mapApplicantProfile);
    if (u.role === 'pewawancara') {
      auditLog('examiner_view_profiles', 'applicant_profiles', null, { jumlah: rows.length });
    }
    return rows;
  },

  /* Satu profil (kunci: applicant_id = identitas pelamar pada modul wawancara).
     Akses pewawancara divalidasi per permintaan lewat assertExaminerCanAccess
     (unit penugasan aktif × penempatan pelamar). */
  async getApplicantProfile(applicantId) {
    const u = requireActor();
    if (u.role === 'pewawancara') {
      await assertExaminerCanAccess(applicantId);
    } else if (u.role !== 'superadmin') {
      throw new Error('Akses ditolak: Profil Pelamar hanya untuk Superadmin dan Pewawancara.');
    }
    const res = await NeonDB.query(
      'SELECT p.*, us.name AS applicant_name, us.username AS applicant_username, ' +
      'us.email AS applicant_email, us.photo AS account_photo, us.biodata_completed, ' +
      'aua.unit_id, un.name AS unit_name ' +
      'FROM ' + DB_SCHEMA + '.applicant_profiles p ' +
      'JOIN ' + DB_SCHEMA + '.users us ON us.id = p.applicant_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = p.applicant_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'WHERE p.applicant_id = $1 LIMIT 1', [applicantId]);
    return res.rows[0] ? mapApplicantProfile(res.rows[0]) : null;
  },

  /* Simpan profil (tambah & perbarui) — hanya Superadmin. Upsert per pelamar
     (ON CONFLICT (applicant_id) DO UPDATE) → satu pelamar satu profil, tidak
     ada duplikasi data. Akun yang dihubungkan wajib role 'peserta'. */
  async saveApplicantProfile(patch) {
    const me = requireSuperadmin();
    const applicantId = patch && patch.applicant_id;
    const ap = await NeonDB.query(
      'SELECT id, role FROM ' + DB_SCHEMA + '.users WHERE id = $1', [applicantId]);
    if (!ap.rows.length || ap.rows[0].role !== 'peserta') {
      throw new Error('Akun pelamar tidak ditemukan / bukan akun peserta.');
    }
    const existed = await NeonDB.query(
      'SELECT id FROM ' + DB_SCHEMA + '.applicant_profiles WHERE applicant_id = $1 LIMIT 1',
      [applicantId]);
    const isUpdate = existed.rows.length > 0;

    // Foto: terima hanya data URL gambar (hasil kompresi/crop di browser).
    const photoVal = (typeof patch.photo === 'string' && /^data:image\//.test(patch.photo))
      ? patch.photo : null;

    // Whitelist kolom profil + batas panjang (applicant_id/created_by/created_at
    // tidak ikut ditimpa pada pembaruan).
    const COLS = [
      ['full_name', 150], ['gelar', 100], ['nik', 20], ['tempat_lahir', 100],
      ['tanggal_lahir', 10], ['jenis_kelamin', 20], ['agama', 30], ['status_perkawinan', 30],
      ['alamat', 500], ['no_hp', 30], ['email', 150],
      ['pendidikan_terakhir', 30], ['institusi', 150], ['program_studi', 120],
      ['tahun_lulus', 4], ['ipk', 6],
      ['jenis_tenaga', 40], ['profesi', 150], ['nomor_str', 60], ['str_berlaku', 60],
      ['pengalaman_kerja', 2000], ['pelatihan_sertifikasi', 2000], ['kompetensi', 2000],
      ['no_registrasi', 60], ['kode_formasi', 60], ['nama_formasi', 150], ['info_tambahan', 2000],
    ];
    const clean = (v, max) => {
      if (v === undefined || v === null) return '';
      return String(v).trim().slice(0, max || 300);
    };
    const params = [uid(), applicantId, photoVal];
    const phIns = ['$3'];
    COLS.forEach(([col, max]) => {
      params.push(clean(patch[col], max));
      phIns.push('$' + params.length);
    });
    params.push(me.id); // created_by (hanya diisi saat insert baru)
    // photo ikut di-update: UI selalu mengirim nilai eksplisit (data URL foto
    // baru, foto lama yang dipertahankan, atau null saat foto dihapus).
    const sets = COLS.map(([col]) => col + ' = EXCLUDED.' + col).join(', ') +
      ', photo = EXCLUDED.photo';
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.applicant_profiles ' +
      '(id, applicant_id, photo, ' + COLS.map(([col]) => col).join(', ') + ', created_by) ' +
      'VALUES ($1, $2, ' + phIns.join(', ') + ', $' + params.length + ') ' +
      'ON CONFLICT (applicant_id) DO UPDATE SET ' + sets +
      ', updated_at = NOW() RETURNING *', params);
    const row = mapApplicantProfile(res.rows[0]);
    auditLog(isUpdate ? 'profile_update' : 'profile_create', 'applicant_profiles', row.id,
      { applicant_id: applicantId, nama: row.full_name });
    return row;
  },

  /* Hapus profil — hanya Superadmin. Yang terhapus hanya baris profil; akun
     pelamar, penugasan soal, dan hasil wawancara tetap utuh. */
  async deleteApplicantProfile(applicantId) {
    requireSuperadmin();
    const res = await NeonDB.query(
      'DELETE FROM ' + DB_SCHEMA + '.applicant_profiles WHERE applicant_id = $1 ' +
      'RETURNING id, full_name', [applicantId]);
    if (!res.rows.length) throw new Error('Profil pelamar tidak ditemukan.');
    auditLog('profile_delete', 'applicant_profiles', res.rows[0].id,
      { applicant_id: applicantId, nama: res.rows[0].full_name });
    return true;
  },

  /* Log aktivitas terbaru (Superadmin) */
  async listAuditLog(limit) {
    requireSuperadmin();
    const n = Math.max(1, Math.min(Number(limit) || 30, 100));
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.audit_log ORDER BY created_at DESC LIMIT $1', [n]);
    return res.rows.map(mapAudit);
  },
};

/* ==== BAGIAN 2 ==== */

/* ============================== SESI & AUTENTIKASI ============================== */

const state = { user: null, view: null };

function getSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY));
    return s && s.user_id ? s : null;
  } catch (e) {
    return null;
  }
}

function setSession(user, token) {
  // Token acak dari sesi server-side (tabel sessions) — bukan data yang bisa
  // dipalsukan; localStorage hanya menyimpan token, bukan identitas.
  localStorage.setItem(SESSION_KEY, JSON.stringify({
    user_id: user.id,
    role: user.role,
    token: token,
    login_at: nowISO(),
  }));
}

function clearSession() {
  const s = getSession();
  if (s && s.token) {
    API.revokeSession(s.token).catch(() => { /* best-effort */ });
  }
  localStorage.removeItem(SESSION_KEY);
}

async function restoreSession() {
  const s = getSession();
  if (!s || !s.token) return null;
  try {
    // Validasi token ke database (sesi server-side)
    return await API.sessionUser(s.token);
  } catch (e) {
    return null; // token tidak valid / kedaluwarsa → login ulang
  }
}

/* ============================== KOMPONEN BERSAMA ============================== */

function avatarHTML(user, size = 40) {
  const ini = esc(initials(user && user.name));
  const src = user && user.photo
    ? '<img src="' + user.photo + '" alt="Foto ' + ini + '" onerror="this.remove()">'
    : '';
  return '<span class="avatar" style="width:' + size + 'px;height:' + size + 'px" title="' + esc(user ? user.name : '') + '">' +
    '<span class="avatar-fallback" style="font-size:' + Math.max(10, Math.round(size * 0.38)) + 'px">' + ini + '</span>' + src + '</span>';
}

function pageHead(title, rightHTML) {
  return '<div class="page-head"><div><h1 class="page-title">' + esc(title) + '</h1></div>' +
    (rightHTML ? '<div class="page-actions">' + rightHTML + '</div>' : '') + '</div>';
}

function emptyState(iconName, title, desc) {
  return '<div class="empty"><div class="empty-ic">' + icon(iconName, 26) + '</div>' +
    '<h3>' + esc(title) + '</h3><p>' + esc(desc) + '</p></div>';
}

function statCard(ic, colorCls, val, lbl) {
  return '<div class="stat"><div class="stat-ic ' + colorCls + '">' + icon(ic) + '</div>' +
    '<div class="stat-body"><div class="stat-val">' + val + '</div>' +
    '<div class="stat-lbl">' + esc(lbl) + '</div></div></div>';
}

function statusBadge(status) {
  const map = {
    lulus: ['badge-green', 'Lulus'],
    tidak_lulus: ['badge-red', 'Tidak Lulus'],
    menunggu: ['badge-orange', 'Menunggu Penilaian'],
  };
  const m = map[status] || ['badge-gray', 'Belum Ada'];
  return '<span class="badge ' + m[0] + '">' + m[1] + '</span>';
}

function roleBadge(role) {
  const map = { superadmin: 'badge-navy', pewawancara: 'badge-orange', peserta: 'badge-blue' };
  return '<span class="badge ' + (map[role] || 'badge-gray') + '">' + esc(ROLE_LABEL[role] || role) + '</span>';
}

/* ============================== NAVIGASI / ROUTER ============================== */

const NAV = {
  peserta: [
    { id: 'dashboard',  label: 'Dashboard',        icon: 'dashboard', title: 'Dashboard Peserta' },
    { id: 'biodata',    label: 'Biodata',          icon: 'user',      title: 'Biodata' },
    { id: 'pertanyaan', label: 'Daftar Pertanyaan', icon: 'list',      title: 'Daftar Pertanyaan' },
    { id: 'hasil',      label: 'Hasil Wawancara',  icon: 'chart',     title: 'Hasil Tes Wawancara' },
  ],
  pewawancara: [
    { id: 'dashboard', label: 'Dashboard',         icon: 'dashboard', title: 'Dashboard Pewawancara' },
    { id: 'peserta',   label: 'Peserta Tes',       icon: 'users',     title: 'Peserta Tes' },
    { id: 'profil',    label: 'Profil Pelamar',    icon: 'idcard',    title: 'Profil Pelamar' },
    { id: 'master',    label: 'Daftar Pertanyaan', icon: 'list',      title: 'Daftar Pertanyaan (Master)' },
    { id: 'penilaian', label: 'Penilaian Wawancara', icon: 'clipboard', title: 'Penilaian Wawancara' },
  ],
  superadmin: [
    { id: 'dashboard',    label: 'Dashboard',              icon: 'dashboard',  title: 'Dashboard Superadmin' },
    { id: 'users',        label: 'Kelola Pengguna',        icon: 'users',      title: 'Kelola Pengguna' },
    { id: 'questions',    label: 'Kelola Pertanyaan',      icon: 'list',       title: 'Kelola Kategori & Pertanyaan' },
    { id: 'examiners',    label: 'Pengaturan Pewawancara', icon: 'unit',       title: 'Pengaturan Pewawancara & Unit Formasi' },
    { id: 'distribusi',   label: 'Distribusi Pelamar',     icon: 'distribusi', title: 'Distribusi Pelamar per Unit Formasi' },
    { id: 'panel',        label: 'Panel Wawancara',        icon: 'idcard',     title: 'Panel Pewawancara per Pelamar' },
    { id: 'profil',       label: 'Profil Pelamar',         icon: 'idcard',     title: 'Profil Pelamar' },
    { id: 'participants', label: 'Data Peserta',           icon: 'user',       title: 'Data Peserta' },
    { id: 'results',      label: 'Hasil Wawancara',        icon: 'clipboard',  title: 'Hasil Wawancara' },
    { id: 'rekap',        label: 'Rekapitulasi',           icon: 'chart',      title: 'Rekapitulasi Penilaian Wawancara' },
    { id: 'export',       label: 'Ekspor Data',            icon: 'download',   title: 'Ekspor Data' },
  ],
};

/* ---------- Chip status koneksi Neon di topbar ---------- */

function connChipHTML() {
  const map = {
    ok: ['conn-ok', 'Neon', 'Terhubung ke database Neon'],
    connecting: ['conn-wait', 'Neon…', 'Menyambungkan ke database Neon'],
    error: ['conn-err', 'Neon ✕', 'Koneksi database Neon gagal'],
    disconnected: ['conn-wait', 'Neon?', 'Database belum terhubung'],
  };
  const m = map[NeonDB.state] || map.disconnected;
  return '<span id="conn-chip" class="conn-chip ' + m[0] + '" title="' + esc(m[2]) + '">' +
    '<span class="conn-dot"></span>' + m[1] + '</span>';
}

let __connChipWired = false;
function wireConnChip() {
  if (__connChipWired) return;
  __connChipWired = true;
  NeonDB.onStateChange(() => {
    const chip = $('#conn-chip');
    if (!chip) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = connChipHTML();
    chip.replaceWith(tmp.firstChild);
  });
}

function buildShell() {
  const user = state.user;
  $('#topbar').innerHTML =
    '<div class="brand"><span class="brand-logo" data-logo></span><span class="brand-name">TEST-INT</span></div>' +
    '<div class="topbar-right">' +
      connChipHTML() +
      '<div class="user-chip">' + avatarHTML(user, 38) +
        '<div class="user-chip-txt"><span class="uc-name">' + esc(user.name) + '</span>' +
        '<span class="uc-role">' + esc(ROLE_LABEL[user.role]) + '</span></div></div>' +
      '<button type="button" class="btn-logout" id="btn-logout">' + icon('logout', 16) + '<span>Keluar</span></button>' +
    '</div>';
  $$('[data-logo]').forEach(el => { el.innerHTML = logoSVG(); });
  $('#btn-logout').addEventListener('click', logout);
  buildSidebar();
}

function buildSidebar() {
  const items = NAV[state.user.role] || [];
  $('#sidebar').innerHTML = items.map(it =>
    '<button type="button" class="nav-item" data-view="' + it.id + '">' +
    icon(it.icon, 18) + '<span>' + esc(it.label) + '</span></button>').join('');
  $$('#sidebar .nav-item').forEach(btn =>
    btn.addEventListener('click', () => navigate(btn.dataset.view)));
  markActiveNav();
}

function markActiveNav() {
  $$('#sidebar .nav-item').forEach(btn =>
    btn.classList.toggle('active', btn.dataset.view === state.view));
}

function navigate(view) {
  state.view = view;
  markActiveNav();
  renderView();
}

async function renderView() {
  gwCleanup(); // hentikan sesi terpandu aktif (timer autosave) saat pindah halaman
  const c = $('#content');
  const r = state.user ? state.user.role : null;
  const v = state.view;
  const item = (NAV[r] || []).find(x => x.id === v);

  if (r === 'peserta') {
    if (v === 'dashboard')  return pesertaDashboard(c, item.title);
    if (v === 'biodata')    return pesertaBiodata(c, item.title);
    if (v === 'pertanyaan') return pesertaQuestions(c, item.title);
    if (v === 'hasil')      return pesertaHasil(c, item.title);
  } else if (r === 'pewawancara') {
    if (v === 'dashboard') return pcDashboard(c, item.title);
    if (v === 'peserta')   return pcPeserta(c, item.title);
    if (v === 'profil')    return profilView(c, item.title);
    if (v === 'master')    return pcMaster(c, item.title);
    if (v === 'penilaian') return pcPenilaian(c, item.title);
  } else if (r === 'superadmin') {
    if (v === 'dashboard')    return adminDashboard(c, item.title);
    if (v === 'users')        return adminUsers(c, item.title);
    if (v === 'questions')    return adminQuestions(c, item.title);
    if (v === 'examiners')    return adminExaminers(c, item.title);
    if (v === 'distribusi')   return adminDistribusi(c, item.title);
    if (v === 'panel')        return adminPanel(c, item.title);
    if (v === 'profil')       return profilView(c, item.title);
    if (v === 'participants') return adminPeserta(c, item.title);
    if (v === 'results')      return adminResults(c, item.title);
    if (v === 'rekap')        return adminRekap(c, item.title);
    if (v === 'export')       return adminExport(c, item.title);
  }
  c.innerHTML = pageHead(item ? item.title : '') +
    emptyState('dashboard', 'Halaman tidak ditemukan', 'Silakan pilih menu pada panel navigasi.');
}

/* ============================== ALUR LOGIN / LOGOUT ============================== */

function enterApp(user) {
  state.user = user;
  state.view = 'dashboard';
  // Batalikan timer splash → login agar tidak menimpa dashboard yang baru masuk
  if (typeof __splashTimer !== 'undefined' && __splashTimer) {
    clearTimeout(__splashTimer);
    __splashTimer = null;
  }
  hide($('#splash'));
  hide($('#view-login'));
  buildShell();
  show($('#view-app'));
  navigate('dashboard');
}

function showLogin() {
  hide($('#splash'));
  hide($('#view-app'));
  $('#login-form').reset();
  hide($('#login-error'));
  show($('#view-login'));
}

function logout() {
  clearSession();
  state.user = null;
  hide($('#view-app'));
  $('#content').innerHTML = '';
  $('#sidebar').innerHTML = '';
  $('#topbar').innerHTML = '';
  showLogin();
}

function showLoginError(msg) {
  const box = $('#login-error');
  box.textContent = msg;
  show(box);
}

function bindLoginForm() {
  $('#toggle-pw').addEventListener('click', () => {
    const inp = $('#login-password');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  // Klik akun demo → isi otomatis form login
  $$('.demo-item').forEach(btn => btn.addEventListener('click', () => {
    $('#login-username').value = btn.dataset.u;
    $('#login-password').value = btn.dataset.p;
    hide($('#login-error'));
  }));

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    hide($('#login-error'));
    const username = $('#login-username').value.trim();
    const password = $('#login-password').value;

    // Validasi form login
    if (!username || !password) return showLoginError('Username dan password wajib diisi.');
    if (username.length < 3)    return showLoginError('Username minimal 3 karakter.');
    if (password.length < 6)    return showLoginError('Password minimal 6 karakter.');

    try {
      const auth = await API.authenticate(username, password);
      setSession(auth.user, auth.token);
      enterApp(auth.user);
    } catch (err) {
      showLoginError(err.message || 'Gagal masuk. Coba lagi.');
    }
  });
}

/* ============================== VIEW PESERTA ============================== */

async function pesertaDashboard(c, title) {
  const me = state.user;
  const assignments = await API.listAssignments();
  const results = await API.listResults();
  const myAsg = assignments.find(a => a.participant_id === me.id);
  const myRes = results.find(r => r.participant_id === me.id);
  const nSoal = myAsg ? myAsg.question_ids.length : 0;

  c.innerHTML = pageHead(title, '') +
    '<div class="grid-stats">' +
      '<div class="stat"><div class="stat-ic si-blue">' + icon('user') + '</div>' +
        '<div class="stat-body"><div class="stat-val">' + (me.biodata_completed ? 'Lengkap' : 'Belum') + '</div>' +
        '<div class="stat-lbl">Status Biodata</div></div></div>' +
      '<div class="stat"><div class="stat-ic si-navy">' + icon('list') + '</div>' +
        '<div class="stat-body"><div class="stat-val">' + nSoal + '</div>' +
        '<div class="stat-lbl">Pertanyaan Ditugaskan</div></div></div>' +
      '<div class="stat"><div class="stat-ic si-orange">' + icon('chart') + '</div>' +
        '<div class="stat-body"><div class="stat-val">' + (myRes ? esc(STATUS_LABEL[myRes.status]) : 'Belum Ada') + '</div>' +
        '<div class="stat-lbl">Status Hasil</div></div></div>' +
      '<div class="stat"><div class="stat-ic si-green">' + icon('clipboard') + '</div>' +
        '<div class="stat-body"><div class="stat-val">' + (myRes && myRes.total != null ? myRes.total : '-') + '</div>' +
        '<div class="stat-lbl">Nilai Akhir</div></div></div>' +
    '</div>' +
    '<div class="card"><h2 class="card-title">Panduan Peserta</h2>' +
    '<ol class="steps">' +
      '<li>Lengkapi <b>Biodata</b> beserta unggahan <b>foto profil</b> (wajib).</li>' +
      '<li>Cek menu <b>Daftar Pertanyaan</b> — pertanyaan tampil setelah pewawancara menetapkannya untuk Anda.</li>' +
      '<li>Ikuti sesi wawancara sesuai daftar pertanyaan yang ditetapkan.</li>' +
      '<li>Pantau <b>Hasil Wawancara</b> untuk melihat nilai per pertanyaan, catatan, dan status kelulusan.</li>' +
    '</ol></div>';
}

let pendingPhoto = null; // foto baru yang dipilih peserta (belum disimpan)

async function pesertaBiodata(c, title) {
  const me = state.user;
  pendingPhoto = null;
  const eduOpts = ['SMA/SMK', 'D3', 'S1', 'S2', 'S3', 'Lainnya'];

  c.innerHTML = pageHead(title) +
    '<div class="card form-card"><h2 class="card-title">Formulir Biodata</h2>' +
    '<p class="muted small">Lengkapi data berikut. Kolom bertanda <span class="req">*</span> wajib diisi.</p>' +
    '<form id="bio-form" novalidate>' +
      '<div class="photo-block">' +
        '<div class="photo-preview" id="photo-preview">' + avatarHTML(me, 110) + '</div>' +
        '<div class="photo-side">' +
          '<p class="photo-title">Foto Profil <span class="req">*</span></p>' +
          '<label class="btn btn-outline btn-sm photo-btn">' + icon('camera', 16) + ' Pilih Foto' +
            '<input type="file" id="bio-photo" accept="image/*">' +
          '</label>' +
          '<p class="hint">Format JPG/PNG, maksimal 2 MB. Foto otomatis dikompresi.</p>' +
          '<p class="err" id="err-photo"></p>' +
        '</div>' +
      '</div>' +
      '<div class="form-grid">' +
        '<div class="field"><label for="bio-name">Nama Lengkap <span class="req">*</span></label>' +
          '<input id="bio-name" type="text" value="' + esc(me.name || '') + '" placeholder="Nama lengkap sesuai identitas"><p class="err" id="err-name"></p></div>' +
        '<div class="field"><label for="bio-email">Email <span class="req">*</span></label>' +
          '<input id="bio-email" type="email" value="' + esc(me.email || '') + '" placeholder="nama@email.com"><p class="err" id="err-email"></p></div>' +
        '<div class="field"><label for="bio-phone">No. Telepon / WhatsApp <span class="req">*</span></label>' +
          '<input id="bio-phone" type="tel" value="' + esc(me.phone || '') + '" placeholder="08xxxxxxxxxx"><p class="err" id="err-phone"></p></div>' +
        '<div class="field"><label for="bio-edu">Pendidikan Terakhir <span class="req">*</span></label>' +
          '<select id="bio-edu"><option value="">— Pilih —</option>' +
          eduOpts.map(o => '<option' + (me.education === o ? ' selected' : '') + '>' + o + '</option>').join('') +
          '</select><p class="err" id="err-edu"></p></div>' +
        '<div class="field field-full"><label for="bio-address">Alamat <span class="req">*</span></label>' +
          '<textarea id="bio-address" rows="2" placeholder="Alamat tempat tinggal">' + esc(me.address || '') + '</textarea><p class="err" id="err-address"></p></div>' +
      '</div>' +
      '<div class="form-foot"><button type="submit" class="btn btn-primary">' + icon('check', 16) + ' Simpan Biodata</button></div>' +
    '</form></div>';

  $('#bio-photo').addEventListener('change', onPhotoPicked);
  $('#bio-form').addEventListener('submit', onBioSubmit);
}

async function onPhotoPicked(e) {
  const input = e.target;
  const errEl = $('#err-photo');
  errEl.textContent = '';
  const file = input.files && input.files[0];
  if (!file) return;
  if (!file.type || !file.type.startsWith('image/')) {
    errEl.textContent = 'File harus berupa gambar (JPG/PNG).';
    input.value = '';
    return;
  }
  if (file.size > PHOTO_MAX) {
    errEl.textContent = 'Ukuran file maksimal 2 MB.';
    input.value = '';
    return;
  }
  try {
    pendingPhoto = await compressImage(file);
    $('#photo-preview').innerHTML =
      '<span class="avatar" style="width:110px;height:110px">' +
      '<span class="avatar-fallback" style="font-size:42px">' + esc(initials(state.user.name)) + '</span>' +
      '<img src="' + pendingPhoto + '" alt="Pratinjau foto profil"></span>';
    toast('Foto siap disimpan. Klik "Simpan Biodata" untuk menyimpan.', 'info');
  } catch (err) {
    errEl.textContent = 'Gagal membaca gambar. Coba file lain.';
  }
}

// Baca file → kompres via canvas (sisi maks PHOTO_DIM) → dataURL JPEG
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const maxSide = Math.max(img.width, img.height);
        const scale = maxSide > PHOTO_DIM ? PHOTO_DIM / maxSide : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function onBioSubmit(e) {
  e.preventDefault();
  const data = {
    name: $('#bio-name').value.trim(),
    email: $('#bio-email').value.trim(),
    phone: $('#bio-phone').value.trim(),
    address: $('#bio-address').value.trim(),
    education: $('#bio-edu').value,
  };
  const photo = pendingPhoto || state.user.photo;

  // Validasi form biodata
  const errs = {
    name: !data.name ? 'Nama wajib diisi.' :
          (data.name.length < 3 ? 'Nama minimal 3 karakter.' : ''),
    email: !data.email ? 'Email wajib diisi.' :
           (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email) ? 'Format email tidak valid.' : ''),
    phone: !data.phone ? 'No. telepon wajib diisi.' :
           ((data.phone.match(/\d/g) || []).length < 8 ? 'No. telepon minimal 8 digit angka.' : ''),
    address: !data.address ? 'Alamat wajib diisi.' :
             (data.address.length < 10 ? 'Alamat minimal 10 karakter.' : ''),
    education: !data.education ? 'Pendidikan wajib dipilih.' : '',
    photo: !photo ? 'Foto profil wajib diunggah.' : '',
  };
  let ok = true;
  Object.entries(errs).forEach(([k, msg]) => {
    const el = $('#err-' + k);
    if (el) el.textContent = msg;
    if (msg) ok = false;
  });
  if (!ok) {
    toast('Periksa kembali isian yang ditandai merah.', 'error');
    return;
  }

  const updated = await API.updateUser(state.user.id, Object.assign({}, data, {
    photo: photo,
    biodata_completed: true,
  }));
  state.user = updated;
  buildShell(); // perbarui nama di topbar
  toast('Biodata berhasil disimpan.', 'success');
  renderView();
}

async function pesertaQuestions(c, title) {
  const me = state.user;
  const [assignments, questions] = await Promise.all([
    API.listAssignments(), API.listQuestions(),
  ]);
  const myAsg = assignments.find(a => a.participant_id === me.id);
  const assigned = myAsg
    ? myAsg.question_ids.map(qid => questions.find(q => q.id === qid)).filter(Boolean)
    : [];

  if (!assigned.length) {
    c.innerHTML = pageHead(title) + emptyState('list', 'Belum ada pertanyaan',
      'Pertanyaan akan tampil di sini setelah pewawancara menetapkan daftar pertanyaan untuk Anda.');
    return;
  }

  const interviewer = myAsg ? await API.getUserName(myAsg.interviewer_id) : null;
  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<div class="card-row"><h2 class="card-title">Daftar Pertanyaan Wawancara</h2>' +
      '<span class="badge badge-blue">' + assigned.length + ' pertanyaan</span></div>' +
      '<p class="muted small">Ditetapkan oleh ' + (interviewer ? esc(interviewer.name) : 'pewawancara') +
      ' · ' + fmtDate(myAsg.updated_at) + '</p>' +
      '<ol class="q-list">' +
      assigned.map(q =>
        '<li class="q-item"><span class="chip">' + esc(q.category) + '</span>' +
        '<p class="q-text">' + esc(q.text) + '</p></li>').join('') +
      '</ol>' +
      '<p class="hint">Catatan: hanya pertanyaan yang dicentang oleh pewawancara yang tampil di halaman ini.</p>' +
    '</div>';
}

async function pesertaHasil(c, title) {
  const me = state.user;
  const [assignments, results, questions] = await Promise.all([
    API.listAssignments(), API.listResults(), API.listQuestions(),
  ]);
  const myAsg = assignments.find(a => a.participant_id === me.id);
  const res = results.find(r => r.participant_id === me.id);

  if (!res) {
    c.innerHTML = pageHead(title) + emptyState('chart', 'Hasil belum tersedia',
      'Hasil tes akan tampil di sini setelah pewawancara melakukan penilaian.');
    return;
  }

  // Hasil gabungan panel (id 'ir-…') tidak memiliki satu pewawancara tunggal
  const isPanel = String(res.id || '').startsWith('ir-');
  const interviewer = !isPanel ? await API.getUserName(res.interviewer_id) : null;
  const ids = (myAsg && myAsg.question_ids.length) ? myAsg.question_ids : Object.keys(res.scores || {});
  const rows = ids.map((qid, i) => {
    const q = questions.find(x => x.id === qid);
    const v = res.scores ? res.scores[qid] : undefined;
    return '<tr><td>' + (i + 1) + '</td><td>' +
      (q ? esc(q.text) : '<i class="muted">(pertanyaan sudah dihapus)</i>') +
      '</td><td class="td-num">' + (typeof v === 'number' ? v : '-') + '</td></tr>';
  }).join('');

  c.innerHTML = pageHead(title) +
    (res.status === 'menunggu'
      ? '<div class="banner banner-orange">' + icon('clock', 16) +
        ' Penilaian masih dalam proses. Nilai dapat berubah hingga status final ditetapkan pewawancara.</div>'
      : '') +
    '<div class="card result-summary">' +
      '<div class="rs-main">' +
        '<div><span class="rs-num">' + (res.total != null ? res.total : '-') + '</span>' +
        '<span class="rs-cap">Total Nilai (rata-rata, skala 0–100)</span></div>' +
        '<div class="rs-status">' + statusBadge(res.status) + '</div>' +
      '</div>' +
      '<div class="rs-meta">' +
        '<p><span>Pewawancara:</span> ' + (isPanel
          ? 'Panel pewawancara — hasil gabungan 3 pewawancara independen'
          : (interviewer ? esc(interviewer.name) : '-')) + '</p>' +
        '<p><span>Terakhir diperbarui:</span> ' + fmtDate(res.updated_at) + '</p>' +
      '</div>' +
    '</div>' +
    '<div class="card"><h2 class="card-title">Nilai per Pertanyaan</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th style="width:48px">No</th><th>Pertanyaan</th><th class="th-num" style="width:110px">Nilai</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="3" class="muted">Belum ada nilai.</td></tr>') + '</tbody>' +
      '</table></div>' +
    '</div>' +
    '<div class="card"><h2 class="card-title">Catatan Pewawancara</h2>' +
      '<p class="small">' + (res.notes ? esc(res.notes) : '<i class="muted">Belum ada catatan.</i>') + '</p>' +
    '</div>';
}

/* ==== BAGIAN 3 ==== */

/* ============================== VIEW PEWAWANCARA ============================== */

/* Badge status pelaksanaan wawancara: belum | sedang | sudah */
function wStatusBadge(ws) {
  const map = {
    belum: ['badge-gray', 'Belum Diwawancarai'],
    sedang: ['badge-orange', 'Sedang Diwawancarai'],
    sudah: ['badge-green', 'Sudah Diwawancarai'],
  };
  const m = map[ws] || map.belum;
  return '<span class="badge ' + m[0] + '">' + m[1] + '</span>';
}

/* ISO → nilai untuk <input type="datetime-local"> (zona waktu lokal) */
function fmtLocalDT(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

async function pcDashboard(c, title) {
  const me = state.user;
  const [units, applicants, myPenilaian] = await Promise.all([
    API.listMyUnits(), API.listMyApplicants(), API.listMyPenilaian(),
  ]);
  const belum = applicants.filter(a => a.w_status === 'belum').length;
  const sedang = applicants.filter(a => a.w_status === 'sedang').length;
  const sudah = applicants.filter(a => a.w_status === 'sudah').length;
  const lulus = applicants.filter(a => a.result_status === 'lulus').length;
  const tidak = applicants.filter(a => a.result_status === 'tidak_lulus').length;
  const menunggu = applicants.filter(a =>
    a.w_status !== 'belum' && (a.result_status == null || a.result_status === 'menunggu')).length;
  const avgAll = avgOf(applicants.map(a => a.result_total).filter(v => v != null));
  const pFinal = myPenilaian.filter(p => p.my_status === 'final').length;
  const pDraft = myPenilaian.filter(p => p.my_status === 'draft').length;
  const pBelum = myPenilaian.filter(p => p.my_status === 'belum_mulai').length;

  const penRows = myPenilaian.map(p =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 32) + '<div>' +
        '<div class="cu-name">' + esc(p.name) + '</div>' +
        '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td><span class="chip">' + esc(p.unit_name || '—') + '</span></td>' +
      '<td>' + myStatusBadge(p.my_status) + '</td>' +
      '<td class="td-num">' + (p.my_total != null ? p.my_total : '—') + '</td>' +
      '<td><button type="button" class="btn btn-outline btn-sm" data-open-nilai="' + p.id + '">' +
        (p.my_status === 'final' ? 'Lihat' : 'Nilai') + '</button></td>' +
    '</tr>').join('');

  const rows = applicants.map(p =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 36) + '<div><div class="cu-name">' + esc(p.name) + '</div>' +
      '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td><span class="chip">' + esc(p.unit_name) + '</span></td>' +
      '<td>' + wStatusBadge(p.w_status) + '</td>' +
      '<td>' + (p.result_status ? statusBadge(p.result_status) : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (p.result_total != null ? p.result_total : '—') + '</td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title) +
    '<div class="card"><div class="card-row"><h2 class="card-title">' + esc(me.name) + '</h2>' +
      '<div class="unit-tags">' +
      (units.length
        ? units.map(u => '<span class="badge badge-navy">' + icon('unit', 13) + ' ' + esc(u.name) + '</span>').join('')
        : '<span class="badge badge-orange">Belum ada penugasan unit aktif</span>') +
      '</div></div>' +
      '<p class="muted small">Unit formasi di atas ditetapkan oleh Superadmin. Anda hanya dapat mengakses pelamar ' +
      'pada unit tersebut; perubahan penugasan oleh Superadmin langsung berlaku.</p>' +
    '</div>' +
    '<div class="grid-stats">' +
      statCard('users', 'si-blue', applicants.length, 'Total Pelamar Akses') +
      statCard('clock', 'si-navy', belum, 'Belum Diwawancarai') +
      statCard('clipboard', 'si-orange', sedang, 'Sedang Diwawancarai') +
      statCard('check', 'si-green', sudah, 'Sudah Diwawancarai') +
    '</div>' +
    '<div class="grid-stats">' +
      statCard('check', 'si-green', lulus, 'Hasil: Lulus') +
      statCard('clock', 'si-orange', menunggu, 'Hasil: Menunggu Penilaian') +
      statCard('x', 'si-red', tidak, 'Hasil: Tidak Lulus') +
      statCard('chart', 'si-navy', avgAll != null ? avgAll : '-', 'Rata-rata Nilai') +
    '</div>' +
    '<div class="card"><div class="card-row"><h2 class="card-title">Penilaian Wawancara Anda</h2>' +
      '<span class="badge badge-navy">' + myPenilaian.length + ' pelamar ditugaskan</span></div>' +
      '<div class="grid-stats">' +
        statCard('clock', 'si-gray', pBelum, 'Belum Dinilai') +
        statCard('clipboard', 'si-orange', pDraft, 'Draft') +
        statCard('check', 'si-green', pFinal, 'Final') +
        statCard('users', 'si-navy', myPenilaian.length, 'Total Penugasan') +
      '</div>' +
      (penRows
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Pelamar</th><th>Unit</th><th>Status Penilaian Anda</th><th class="th-num">Nilai Akhir Anda</th><th style="width:110px">Aksi</th></tr></thead>' +
          '<tbody>' + penRows + '</tbody></table></div>'
        : '<p class="muted small">Anda belum ditugaskan sebagai anggota panel pewawancara untuk pelamar mana pun. ' +
          'Penugasan ditetapkan Superadmin melalui menu Panel Wawancara.</p>') +
      '<p class="muted small">Penilaian Anda bersifat <b>independen dan rahasia</b> — nilai, catatan, dan rekomendasi ' +
      'pewawancara lain tidak dapat Anda lihat, dan mereka tidak dapat melihat milik Anda.</p>' +
    '</div>' +
    '<div class="card"><h2 class="card-title">Ringkasan Pelamar Unit Anda</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Pelamar</th><th>Unit Formasi</th><th>Pelaksanaan</th><th>Status Hasil</th><th class="th-num">Nilai</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="5" class="muted">Belum ada pelamar pada unit Anda.</td></tr>') + '</tbody>' +
      '</table></div></div>';

  $$('button[data-open-nilai]', c).forEach(b =>
    b.addEventListener('click', () => openScoreForm(b.dataset.openNilai)));
}

async function pcPeserta(c, title) {
  const [units, applicants] = await Promise.all([
    API.listMyUnits(), API.listMyApplicants(),
  ]);

  if (!units.length) {
    c.innerHTML = pageHead(title) + emptyState('unit', 'Belum ada penugasan unit',
      'Anda belum ditugaskan pada unit formasi mana pun. Hubungi Superadmin agar penugasan ditetapkan melalui menu "Pengaturan Pewawancara".');
    return;
  }

  const unitFilter = ($('#pc-unit-filter') ? $('#pc-unit-filter').value : 'all');
  const filtered = applicants.filter(a => unitFilter === 'all' || a.unit_id === unitFilter);

  const rows = filtered.map(p =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 36) + '<div><div class="cu-name">' + esc(p.name) + '</div>' +
      '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td>' + (p.biodata_completed
        ? '<span class="badge badge-green">Lengkap</span>'
        : '<span class="badge badge-orange">Belum</span>') + '</td>' +
      '<td><span class="chip">' + esc(p.unit_name) + '</span></td>' +
      '<td>' + wStatusBadge(p.w_status) + '</td>' +
      '<td>' + (p.n_soal ? p.n_soal + ' soal' : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (p.scheduled_at ? fmtDate(p.scheduled_at) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (p.result_status ? statusBadge(p.result_status) : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (p.result_total != null ? p.result_total : '—') + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-primary btn-sm" data-guided="' + p.id + '">' +
          icon('clipboard', 14) + ' Wawancara Terpandu</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-detail="' + p.id + '">' + icon('eye', 14) + ' Detail</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-manage="' + p.id + '">' + icon('edit', 14) + ' Kelola Soal</button>' +
      '</div></td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<h2 class="card-title">Daftar Pelamar Unit Formasi</h2>' +
      '<p class="muted small">Hanya pelamar pada unit formasi dengan penugasan aktif dari Superadmin yang tampil di sini. ' +
      'Klik <b>Kelola Soal</b> untuk memilih daftar pertanyaan yang diujikan beserta jadwal; klik <b>Detail</b> untuk melihat biodata dan hasil.</p>' +
      (units.length > 1
        ? '<div class="toolbar">' +
          '<select id="pc-unit-filter" class="input select-filter">' +
          '<option value="all">Semua Unit (' + units.length + ' unit)</option>' +
          units.map(u => '<option value="' + u.id + '"' + (unitFilter === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') +
          '</select>' +
          '<span class="badge badge-navy">' + filtered.length + ' pelamar</span>' +
          '</div>'
        : '') +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Pelamar</th><th>Biodata</th><th>Unit Formasi</th><th>Pelaksanaan</th><th>Soal</th><th>Jadwal</th><th>Status Hasil</th><th class="th-num">Nilai</th><th style="width:230px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('users', 'Tidak ada pelamar pada filter ini',
          'Belum ada pelamar yang ditempatkan Superadmin pada unit terpilih.')) +
    '</div>';

  if (units.length > 1) {
    $('#pc-unit-filter').addEventListener('change', () => renderView());
  }
  $$('button[data-detail]', c).forEach(btn =>
    btn.addEventListener('click', () => openApplicantDetail(btn.dataset.detail)));
  $$('button[data-manage]', c).forEach(btn =>
    btn.addEventListener('click', () => openAssignmentModal(btn.dataset.manage)));
  $$('button[data-guided]', c).forEach(btn =>
    btn.addEventListener('click', () => openGuidedInterview(btn.dataset.guided)));
}

/* Detail pelamar (akses divalidasi di lapisan data) */
async function openApplicantDetail(pid) {
  let p;
  try {
    p = await API.getApplicant(pid);
  } catch (err) {
    toast(err.message || 'Akses ditolak.', 'error');
    return;
  }
  if (!p) return;
  const [assignments, results, questions] = await Promise.all([
    API.listAssignments(), API.listResults(), API.listQuestions(),
  ]);
  const asg = assignments.find(a => a.participant_id === pid);
  const res = results.find(r => r.participant_id === pid);
  const soal = asg ? asg.question_ids.map(qid => questions.find(q => q.id === qid)).filter(Boolean) : [];

  const soalRows = soal.map((q, i) => {
    const v = res && res.scores ? res.scores[q.id] : undefined;
    return '<li class="q-item"><span class="chip">' + esc(q.category) + '</span>' +
      '<p class="q-text">' + esc(q.text) + '</p>' +
      (typeof v === 'number' ? '<span class="badge badge-blue">' + v + '</span>' : '') +
      '</li>';
  }).join('');
  const w = asg && asg.question_ids.length ? (res ? 'sudah' : 'sedang') : 'belum';

  openModal({
    title: 'Detail Pelamar',
    wide: true,
    body:
      '<div class="card-row">' + avatarHTML(p, 60) +
        '<div><div class="cu-name">' + esc(p.name) + '</div>' +
        '<div class="cu-sub">@' + esc(p.username) + '</div></div></div>' +
      '<div class="detail-meta">' +
        '<p><span>Email:</span> ' + (p.email ? esc(p.email) : '—') + '</p>' +
        '<p><span>Telepon:</span> ' + (p.phone ? esc(p.phone) : '—') + '</p>' +
        '<p><span>Pendidikan:</span> ' + (p.education ? esc(p.education) : '—') + '</p>' +
        '<p><span>Alamat:</span> ' + (p.address ? esc(p.address) : '—') + '</p>' +
        '<p><span>Biodata:</span> ' + (p.biodata_completed
          ? '<span class="badge badge-green">Lengkap</span>'
          : '<span class="badge badge-orange">Belum Lengkap</span>') + '</p>' +
        '<p><span>Status Pelaksanaan:</span> ' + wStatusBadge(w) + '</p>' +
        '<p><span>Jadwal:</span> ' + (asg && asg.scheduled_at ? fmtDate(asg.scheduled_at) : '—') + '</p>' +
        (res
          ? '<p><span>Hasil:</span> ' + statusBadge(res.status) +
            ' · Total <b>' + (res.total != null ? res.total : '—') + '</b></p>' +
            '<p><span>Catatan:</span> ' + (res.notes ? esc(res.notes) : '—') + '</p>'
          : '<p><span>Hasil:</span> <span class="badge badge-gray">Belum dinilai</span></p>') +
      '</div>' +
      '<div style="margin-top:14px"><h4 class="card-title">Pertanyaan Diujikan (' + soal.length + ')</h4>' +
      '<ol class="q-list">' + (soalRows || '<p class="muted">Belum ada pertanyaan ditugaskan.</p>') + '</ol></div>',
    footer: '<button type="button" class="btn btn-primary" data-close>Tutup</button>',
  });
}

async function openAssignmentModal(pid) {
  let p, questions, assignments;
  try {
    // Akses divalidasi di lapisan data — pelamar di luar unit aktif → ditolak
    p = await API.getApplicant(pid);
    questions = await API.listQuestions();
    assignments = await API.listAssignments();
  } catch (err) {
    toast(err.message || 'Akses ditolak.', 'error');
    return;
  }
  if (!p) return;
  const asg = assignments.find(a => a.participant_id === pid);
  const checked = new Set(asg ? asg.question_ids : []);

  const items = questions.map(q =>
    '<label class="check-item">' +
      '<input type="checkbox" data-qid="' + q.id + '"' + (checked.has(q.id) ? ' checked' : '') + '>' +
      '<span class="chip">' + esc(q.category) + '</span>' +
      '<span class="ci-text">' + esc(q.text) + '</span>' +
    '</label>').join('');

  openModal({
    title: 'Kelola Pertanyaan — ' + p.name,
    wide: true,
    body: '<p class="muted small">Peserta: <b>' + esc(p.name) + '</b> (@' + esc(p.username) + '). ' +
          'Centang pertanyaan yang akan diujikan, atur jadwal bila perlu, lalu simpan.</p>' +
          '<div class="field"><label for="asg-jadwal">Jadwal Wawancara (opsional)</label>' +
          '<input type="datetime-local" id="asg-jadwal" value="' + fmtLocalDT(asg ? asg.scheduled_at : null) + '"></div>' +
          '<div class="check-list" id="asg-list">' +
          (items || '<p class="muted">Master daftar pertanyaan masih kosong. Minta Superadmin menambahkan pertanyaan.</p>') +
          '</div>',
    footer: '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
            '<button type="button" class="btn btn-primary" id="asg-save">' + icon('check', 16) + ' Simpan Penugasan</button>',
  });

  $('#asg-save').addEventListener('click', async () => {
    const qids = $$('#asg-list input:checked').map(i => i.dataset.qid);
    if (!qids.length) {
      toast('Pilih minimal satu pertanyaan.', 'error');
      return;
    }
    const jadwalEl = $('#asg-jadwal');
    const scheduled_at = jadwalEl && jadwalEl.value ? new Date(jadwalEl.value).toISOString() : null;
    try {
      await API.saveAssignment({
        participant_id: pid,
        interviewer_id: state.user.id,
        question_ids: qids,
        scheduled_at: scheduled_at,
      });
    } catch (err) {
      toast(err.message || 'Gagal menyimpan penugasan.', 'error');
      return;
    }
    closeModal();
    toast('Penugasan tersimpan: ' + qids.length + ' pertanyaan ditetapkan.', 'success');
    renderView();
  });
}

async function pcMaster(c, title) {
  const questions = await API.listQuestions();
  const rows = questions.map((q, i) =>
    '<tr><td>' + (i + 1) + '</td><td>' + esc(q.text) + '</td>' +
    '<td><span class="chip">' + esc(q.category) + '</span></td>' +
    '<td>' + fmtDate(q.created_at) + '</td></tr>').join('');

  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<h2 class="card-title">Master Daftar Pertanyaan</h2>' +
      '<p class="muted small">Master pertanyaan dikelola oleh Superadmin. Gunakan menu <b>Peserta Tes</b> ' +
      'untuk memilih pertanyaan yang diujikan kepada setiap peserta.</p>' +
      (questions.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th style="width:48px">No</th><th>Pertanyaan</th><th style="width:150px">Kategori</th><th style="width:150px">Ditambahkan</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('list', 'Belum ada pertanyaan', 'Superadmin belum menambahkan pertanyaan pada master list.')) +
    '</div>';
}

/* ============================== PENILAIAN WAWANCARA INDEPENDEN ==============================
   Setiap pewawancara menilai PELAMAR YANG DITUGASKAN KE PADANYA secara mandiri.
   Data pewawancara lain (nilai, catatan, rekomendasi, total) tidak pernah diambil
   dari database — API.getScoringData hanya mengembalikan sesi & skor milik sendiri. */

/* Badge status penilaian milik pewawancara sendiri */
function myStatusBadge(st) {
  const map = {
    belum_mulai: ['badge-gray', 'Belum Dinilai'],
    draft: ['badge-orange', 'Draft (Simpan Sementara)'],
    final: ['badge-green', 'Final — Terkunci'],
  };
  const m = map[st] || map.belum_mulai;
  return '<span class="badge ' + m[0] + '">' + m[1] + '</span>';
}

/* Nilai sementara (bobot × jawaban) untuk pratinjau langsung di form */
function iwWeightedAvg(entries) {
  // entries: [{ score, weight }] — hanya yang bernilai angka
  let wsum = 0, vsx = 0, n = 0;
  entries.forEach(e => {
    if (typeof e.score !== 'number' || Number.isNaN(e.score)) return;
    const w = (e.weight > 0 ? Number(e.weight) : 0) || 1;
    wsum += w; vsx += e.score * w; n++;
  });
  if (!n) return null;
  return { value: Math.round((vsx / wsum) * 100) / 100, filled: n };
}

async function pcPenilaian(c, title) {
  const mine = await API.listMyPenilaian();

  if (!mine.length) {
    c.innerHTML = pageHead(title) + emptyState('clipboard', 'Belum ada penugasan penilaian',
      'Superadmin menetapkan maksimal 3 pewawancara per pelamar melalui menu "Panel Wawancara". ' +
      'Setelah Anda ditugaskan, pelamar akan muncul di sini dan Anda dapat menilai secara mandiri.');
    return;
  }

  const rows = mine.map(p =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 36) + '<div>' +
        '<div class="cu-name">' + esc(p.name) + '</div>' +
        '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td><span class="chip">' + esc(p.unit_name || '—') + '</span></td>' +
      '<td>' + (p.profesi ? '<span class="badge badge-blue">' + esc(p.profesi) + '</span>' : '<span class="muted">—</span>') +
        (p.nama_formasi ? '<div class="cu-sub">' + esc(p.nama_formasi) + '</div>' : '') + '</td>' +
      '<td>' + myStatusBadge(p.my_status) + '</td>' +
      '<td class="td-num">' + (p.my_total != null ? p.my_total : '—') + '</td>' +
      '<td>' + (p.my_updated ? fmtDate(p.my_updated) : '<span class="muted">—</span>') + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-primary btn-sm" data-nilai="' + p.id + '">' +
          icon('edit', 14) + ' ' + (p.my_status === 'final' ? 'Lihat Penilaian' : (p.my_status === 'draft' ? 'Lanjutkan' : 'Mulai Menilai')) + '</button>' +
        (p.my_status !== 'final'
          ? '<button type="button" class="btn btn-outline btn-sm" data-guided="' + p.id + '">' +
            icon('clipboard', 14) + ' Terpandu</button>'
          : '') +
      '</div></td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title) +
    '<div class="banner banner-blue">' + icon('check', 16) +
      ' Penilaian Anda <b>independen dan rahasia</b>: nilai, catatan, dan rekomendasi pewawancara lain tidak tampil di halaman ini. ' +
      'Gunakan <b>Simpan Sementara</b> untuk melanjutkan nanti, dan <b>Finalisasi</b> untuk mengunci nilai akhir Anda.</div>' +
    '<div class="card">' +
      '<h2 class="card-title">Pelamar yang Anda Nilai</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Pelamar</th><th>Unit Formasi</th><th>Profesi / Formasi</th><th>Status Penilaian Anda</th>' +
      '<th class="th-num">Nilai Akhir Anda</th><th>Terakhir Disimpan</th><th style="width:190px">Aksi</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
    '</div>';

  $$('button[data-nilai]', c).forEach(btn =>
    btn.addEventListener('click', () => openScoreForm(btn.dataset.nilai)));
  $$('button[data-guided]', c).forEach(btn =>
    btn.addEventListener('click', () => openGuidedInterview(btn.dataset.guided)));
}

/* Form penilaian per pelamar (dikelompokkan per kategori, nilai + catatan) */
async function openScoreForm(pid) {
  let data;
  try {
    data = await API.getScoringData(pid);
  } catch (err) {
    toast(err.message || 'Akses ditolak.', 'error');
    return;
  }
  const a = data.applicant;
  const s = data.session;
  const isFinal = !!(s && s.status === 'final');
  window.__iwApplicantId = pid; // untuk autosave
  const scoreMap = {};
  data.scores.forEach(sc => { scoreMap[sc.question_id] = sc; });

  // Kelompokkan pertanyaan per kategori
  const byCat = [];
  data.questions.forEach(q => {
    let g = byCat.find(x => x.catId === q.category_id);
    if (!g) { g = { catId: q.category_id, name: q.category_name || q.category, questions: [] }; byCat.push(g); }
    g.questions.push(q);
  });

  const catBlocks = byCat.map((g, gi) => {
    const qRows = g.questions.map((q, qi) => {
      const sc = scoreMap[q.id];
      const val = sc && typeof sc.score === 'number' ? sc.score : '';
      const note = sc ? (sc.note || '') : '';
      return '<div class="iw-row" data-qid="' + q.id + '">' +
        '<div class="iw-main">' +
          '<div class="iw-no">' + (gi + 1) + '.' + (qi + 1) + '</div>' +
          '<div class="iw-text">' +
            '<p class="q-text">' + esc(q.text) + '</p>' +
            (q.description ? '<p class="iw-ind">' + esc(q.description) + '</p>' : '') +
            '<div class="iw-meta">' +
              (q.code ? '<span class="chip">' + esc(q.code) + '</span>' : '') +
              '<span class="badge badge-navy">Bobot ' + (q.weight || 1) + '</span>' +
              '<span class="badge badge-gray">Skor ' + q.min_score + '–' + q.max_score + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="iw-inputs">' +
            '<input type="number" class="input iw-score" min="' + q.min_score + '" max="' + q.max_score + '" ' +
              'inputmode="numeric" placeholder="' + q.min_score + '–' + q.max_score + '" data-score="' + q.id + '" ' +
              'value="' + (val === '' ? '' : val) + '"' + (isFinal ? ' disabled' : '') + '>' +
            '<input type="text" class="input iw-note" placeholder="Catatan penilaian (opsional)" data-note="' + q.id + '" ' +
              'value="' + esc(note) + '"' + (isFinal ? ' disabled' : '') + ' maxlength="500">' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
    return '<div class="card iw-cat" data-cat="' + g.catId + '">' +
      '<div class="card-row"><h3 class="iw-cat-title">' + esc(g.name) + '</h3>' +
        '<div class="iw-cat-sum"><span class="small muted">Terisi <b data-fill="' + g.catId + '">0/' + g.questions.length + '</b></span>' +
        '<span class="badge badge-blue">Nilai kategori: <b data-sub="' + g.catId + '">—</b></span></div></div>' +
      qRows + '</div>';
  }).join('');

  const rec = s ? (s.recommendation || '') : '';
  const recSel =
    '<option value=""' + (!rec ? ' selected' : '') + '>— Pilih rekomendasi —</option>' +
    '<option value="lulus"' + (rec === 'lulus' ? ' selected' : '') + '>Lulus</option>' +
    '<option value="tidak_lulus"' + (rec === 'tidak_lulus' ? ' selected' : '') + '>Tidak Lulus</option>';

  $('#content').innerHTML = pageHead('Penilaian Wawancara — ' + a.name,
      '<button type="button" class="btn btn-ghost btn-sm" id="iw-back">' + icon('x', 14) + ' Kembali ke Daftar</button>') +
    (isFinal
      ? '<div class="banner banner-green">' + icon('check', 16) +
        ' Penilaian Anda untuk pelamar ini telah <b>DIFINALISASI dan TERKUNCI</b>' +
        (s.finalized_at ? ' pada ' + fmtDate(s.finalized_at) : '') +
        '. Perubahan hanya dapat dilakukan bila Superadmin membuka kembali penilaian Anda.</div>'
      : '<div class="banner banner-blue">' + icon('clock', 16) +
        ' Nilai belum final — Anda dapat <b>Simpan Sementara</b> kapan saja dan melanjutkannya kembali.</div>') +
    '<div class="card"><div class="card-row">' +
      '<div class="cell-user">' + avatarHTML(a, 48) + '<div>' +
        '<div class="cu-name">' + esc(a.name) + (a.gelar ? ', ' + esc(a.gelar) : '') + '</div>' +
        '<div class="cu-sub">@' + esc(a.username) + ' · ' + esc(a.unit_name || '-') + '</div></div></div>' +
      '<div class="text-right">' +
        (a.profesi ? '<span class="badge badge-blue">' + esc(a.profesi) + '</span> ' : '') +
        (a.nama_formasi ? '<span class="badge badge-navy">' + esc(a.nama_formasi) + '</span> ' : '') +
        myStatusBadge(isFinal ? 'final' : (s ? 'draft' : 'belum_mulai')) +
        '<div class="small muted" style="margin-top:4px">' +
        (s && s.updated_at ? 'Terakhir disimpan ' + fmtDate(s.updated_at) : 'Belum pernah disimpan') + '</div>' +
      '</div>' +
    '</div>' +
    '<p class="muted small">Total nilai akhir Anda dihitung otomatis: Σ(nilai pertanyaan × bobot) ÷ Σ(bobot). ' +
    'Jika seluruh bobot sama, hasilnya sama dengan rata-rata nilai seluruh pertanyaan.</p></div>' +
    '<div id="iw-area">' + catBlocks + '</div>' +
    '<div class="card iw-summary">' +
      '<div class="card-row">' +
        '<h2 class="card-title">Ringkasan Penilaian Anda</h2>' +
        '<div class="iw-total">Nilai akhir (pratinjau): <b id="iw-total">' +
          (isFinal && s.total_score != null ? s.total_score : '—') + '</b>' +
          '<span class="small muted"> dari ' + data.questions.length + ' pertanyaan</span></div>' +
      '</div>' +
      '<div class="form-grid">' +
        '<div class="field field-full"><label for="iw-notes">Catatan / Rekomendasi Umum</label>' +
          '<textarea id="iw-notes" rows="3" maxlength="2000" placeholder="Kesimpulan wawancara, kelebihan, kekurangan, rekomendasi Anda..." ' +
          (isFinal ? ' disabled' : '') + '>' + esc(s ? (s.notes || '') : '') + '</textarea></div>' +
        '<div class="field"><label for="iw-rec">Rekomendasi Akhir ' + (isFinal ? '' : '<span class="req">*</span>') + '</label>' +
          '<select id="iw-rec"' + (isFinal ? ' disabled' : '') + '>' + recSel + '</select>' +
          '<p class="hint">Rekomendasi dipakai bersama pewawancara lain untuk status akhir pelamar; ' +
          'isinya tidak terlihat oleh pewawancara lain.</p></div>' +
      '</div>' +
      (isFinal
        ? '<div class="form-foot"><button type="button" class="btn btn-outline" id="iw-back2">Kembali ke Daftar</button></div>'
        : '<div class="form-foot">' +
          '<button type="button" class="btn btn-outline" id="iw-save-draft">' + icon('clock', 15) + ' Simpan Sementara</button>' +
          '<button type="button" class="btn btn-success" id="iw-finalize">' + icon('check', 15) + ' Finalisasi Penilaian</button>' +
          '</div>') +
    '</div>';

  const gather = () => {
    const entries = [];
    $$('#iw-area .iw-row').forEach(row => {
      const qid = row.dataset.qid;
      const scoreEl = row.querySelector('input[data-score="' + qid + '"]');
      const noteEl = row.querySelector('input[data-note="' + qid + '"]');
      const v = scoreEl && scoreEl.value.trim() !== '' ? Number(scoreEl.value) : null;
      entries.push({ question_id: qid, score: v, note: noteEl ? noteEl.value.trim() : '' });
    });
    return entries;
  };

  const refreshPreview = () => {
    // Subtotal per kategori + total keseluruhan (pratinjau langsung)
    let allEntries = [];
    byCat.forEach(g => {
      const entries = [];
      g.questions.forEach(q => {
        const el = $('input[data-score="' + q.id + '"]');
        const v = el && el.value.trim() !== '' && !Number.isNaN(Number(el.value)) ? Number(el.value) : null;
        entries.push({ score: v, weight: q.weight || 1 });
        const fillEl = $('[data-fill="' + g.catId + '"]');
        if (fillEl) fillEl.textContent = entries.filter(x => x.score !== null).length + '/' + g.questions.length;
      });
      const sub = iwWeightedAvg(entries);
      const subEl = $('[data-sub="' + g.catId + '"]');
      if (subEl) subEl.textContent = sub ? String(sub.value) : '—';
      allEntries = allEntries.concat(entries);
    });
    const tot = iwWeightedAvg(allEntries);
    const totEl = $('#iw-total');
    if (totEl && !isFinal) totEl.textContent = tot ? String(tot.value) : '—';
  };
  $$('#iw-area input[data-score]').forEach(el => el.addEventListener('input', refreshPreview));
  refreshPreview();

  const doSave = async (finalize) => {
    const entries = gather();
    const filled = entries.filter(e => e.score !== null && !Number.isNaN(e.score));
    if (!finalize && !filled.length && !$('#iw-notes').value.trim()) {
      toast('Isi minimal satu nilai atau catatan sebelum menyimpan.', 'error');
      return;
    }
    if (finalize) {
      const notFilled = entries.length - filled.length;
      if (notFilled > 0) {
        toast('Finalisasi menuntut SEMUA pertanyaan bernilai. Masih ada ' + notFilled + ' yang kosong.', 'error');
        return;
      }
      if (!$('#iw-rec').value) { toast('Pilih rekomendasi akhir terlebih dahulu.', 'error'); return; }
    }
    const btn = finalize ? $('#iw-finalize') : $('#iw-save-draft');
    btn.disabled = true;
    try {
      if (finalize) {
        await API.finalizeSession(pid, $('#iw-notes').value.trim(), $('#iw-rec').value);
        toast('Penilaian DIFINALISASI dan terkunci. Nilai akhir Anda: ' + $('#iw-total').textContent, 'success');
      } else {
        await API.saveScoreDraft(pid, entries, $('#iw-notes').value.trim(), $('#iw-rec').value);
        toast('Simpan sementara berhasil (' + filled.length + ' nilai).', 'success');
      }
      openScoreForm(pid);
    } catch (err) {
      toast(err.message || 'Gagal menyimpan penilaian.', 'error');
      btn.disabled = false;
    }
  };

  if (!isFinal) {
    $('#iw-save-draft').addEventListener('click', () => doSave(false));
    $('#iw-finalize').addEventListener('click', () => confirmDialog({
      title: 'Finalisasi Penilaian',
      message: 'Finalisasi akan <b>MENGUNCI</b> seluruh nilai, catatan, dan rekomendasi Anda untuk pelamar ini. ' +
        'Setelah final, hanya Superadmin yang dapat membuka kembali (dengan alasan). Lanjutkan?',
      okLabel: 'Ya, Finalisasi',
      onOk: () => doSave(true),
    }));
  }
  $('#iw-back').addEventListener('click', () => { window.__iwApplicantId = null; renderView(); });
  if ($('#iw-back2')) $('#iw-back2').addEventListener('click', () => { window.__iwApplicantId = null; renderView(); });
}

/* Autosave ringan: form penilaian aktif disimpan sementara otomatis tiap 40
   detik bila ada perubahan — mencegah nilai hilang saat refresh/tertutup. */
setInterval(() => {
  const notes = $('#iw-notes');
  if (!notes || notes.disabled || document.hidden) return;
  const form = $('#iw-area');
  if (!form) return;
  const entries = [];
  $$('#iw-area .iw-row').forEach(row => {
    const qid = row.dataset.qid;
    const scoreEl = row.querySelector('input[data-score="' + qid + '"]');
    const noteEl = row.querySelector('input[data-note="' + qid + '"]');
    entries.push({
      question_id: qid,
      score: scoreEl && scoreEl.value.trim() !== '' ? Number(scoreEl.value) : null,
      note: noteEl ? noteEl.value.trim() : '',
    });
  });
  if (!entries.some(e => e.score !== null)) return;
  const sig = JSON.stringify([entries, notes.value]);
  if (window.__iwLastSig === sig) return;
  window.__iwLastSig = sig;
  API.saveScoreFormAutosave(entries, notes.value).catch(() => {});
}, 40000);

/* Wrapper autosave — upsert senyap tanpa toast */
API.saveScoreFormAutosave = function (entries, notes) {
  const pid = window.__iwApplicantId;
  if (!pid) return Promise.resolve();
  return API.saveScoreDraft(pid, entries, notes, $('#iw-rec') ? $('#iw-rec').value : null);
};

/* ============================== MODE WAWANCARA TERPANDU ==============================
   Alur mudah menilai langsung dari menu Peserta Tes (dan Penilaian Wawancara):
   1) PILIH SOAL   — preset "Set Inti" (1 soal terbaik tiap kategori + soal
                     profesi) atau "Semua Soal Aktif", bebas centang sendiri.
   2) SESI TERPANDU— satu pertanyaan per layar dengan indikator jawaban; cukup
                     pilih 1 dari 5 opsi rubrik, nilai ditetapkan otomatis,
                     tersimpan otomatis (upsert) beberapa detik setelah dipilih.
   3) RINGKASAN    — subtotal per kategori, nilai akhir (pratinjau), rekomendasi
                     disarankan otomatis, lalu Simpan Sementara / Finalisasi.
   Penyimpanan memakai API.saveScoreDraft & API.finalizeSession yang sama dengan
   form penilaian klasik → tabel, validasi, dan anti-duplikasi identik. */

const GW_STAGES = [
  { name: 'Tahap 1 · Pembukaan: Integritas & Loyalitas', cats: ['kat-01', 'kat-02'] },
  { name: 'Tahap 2 · Motivasi, Komunikasi & Bahasa', cats: ['kat-03', 'kat-04', 'kat-05'] },
  { name: 'Tahap 3 · Kompetensi Profesi & Wawasan', cats: ['kat-06', 'kat-07'] },
  { name: 'Tahap 4 · Pemecahan Masalah & Kerja Tim', cats: ['kat-08', 'kat-09', 'kat-10'] },
  { name: 'Tahap 5 · Disiplin, Pelayanan & Kepemimpinan', cats: ['kat-11', 'kat-12', 'kat-13'] },
  { name: 'Tahap 6 · Kesiapan Penempatan & Etika Profesi', cats: ['kat-14', 'kat-15'] },
];

let GW = null; // state sesi terpandu aktif

function gwCleanup() {
  if (!GW) return;
  if (GW.saveTimer) clearTimeout(GW.saveTimer);
  if (GW.advTimer) clearTimeout(GW.advTimer);
  GW = null;
}

/* Set inti: pertanyaan pertama (urut display_order) tiap kategori + soal
   khusus profesi pelamar. Mengalir 15-16 soal untuk sesi 30-45 menit. */
function gwCoreSet(questions, profesi) {
  const prof = String(profesi || '').trim().toLowerCase();
  const core = [];
  ['kat-01','kat-02','kat-03','kat-04','kat-05','kat-06','kat-07','kat-08',
   'kat-09','kat-10','kat-11','kat-12','kat-13','kat-14','kat-15'].forEach(cid => {
    const pool = questions.filter(q => q.category_id === cid);
    if (!pool.length) return;
    if (cid === 'kat-06') {
      const sp = pool.filter(q => q.target_professions.some(t =>
        String(t).trim().toLowerCase() === prof));
      if (sp.length) core.push(sp[0]);
    }
    core.push(pool[0]);
  });
  return core;
}

async function openGuidedInterview(pid) {
  let data;
  try {
    data = await API.getScoringData(pid);
  } catch (err) {
    toast(err.message || 'Akses ditolak.', 'error');
    return;
  }
  gwCleanup();
  const answers = {};           // qid → { score, note }
  (data.scores || []).forEach(sc => {
    answers[sc.question_id] = { score: Number(sc.score), note: sc.note || '' };
  });
  const answeredQids = Object.keys(answers);
  const core = gwCoreSet(data.questions, data.applicant.profesi);
  const coreIds = core.map(q => q.id);
  // Pra-pilih: set inti ∪ soal yang pernah dinilai (tidak ada kerja hilang)
  const selected = new Set([...coreIds, ...answeredQids.filter(id =>
    data.questions.some(q => q.id === id))]);
  const catById = {};
  data.questions.forEach(q => { catById[q.id] = q.category_id; });
  GW = {
    pid, data, answers, selected, step: 'pilih', idx: 0,
    notes: (data.session && data.session.notes) || '',
    rec: (data.session && data.session.recommendation) || '',
    saveTimer: null, advTimer: null, lastSaved: null, saving: false,
    order: [], catById,
  };
  gwRender();
}

/* Simpan (draft) seluruh nilai yang ada — dipanggil debounce & saat pindah langkah */
function gwFlushSave(showStatus) {
  if (!GW || !GW.pid) return Promise.resolve();
  const entries = Object.keys(GW.answers).map(qid => ({
    question_id: qid, score: GW.answers[qid].score, note: GW.answers[qid].note || '',
  }));
  if (!entries.length && !GW.notes.trim()) return Promise.resolve();
  GW.saving = true;
  gwSaveStatus('saving');
  return API.saveScoreDraft(GW.pid, entries, GW.notes.trim(), GW.rec || null)
    .then(() => {
      GW.saving = false;
      GW.lastSaved = new Date();
      if (showStatus) gwSaveStatus('ok');
      gwSetDirty(false);
    })
    .catch(err => {
      GW.saving = false;
      if (showStatus) gwSaveStatus('error');
      toast('Gagal menyimpan: ' + (err.message || 'kesalahan database') +
        '. Nilai tetap ada di layar; coba simpan lagi.', 'error');
    });
}

function gwQueueSave() {
  if (!GW) return;
  gwSetDirty(true);
  if (GW.saveTimer) clearTimeout(GW.saveTimer);
  GW.saveTimer = setTimeout(() => gwFlushSave(true), 1200);
}

function gwSetDirty(v) {
  if (!GW) return;
  GW.dirty = v;
  const b = $('#gw-save-draft');
  if (b) { b.disabled = false; b.innerHTML = icon('clock', 15) + (v ? ' Menyimpan…' : ' Simpan Sementara'); }
}

function gwSaveStatus(kind) {
  const el = $('#gw-save-status');
  if (!el) return;
  if (kind === 'saving') el.innerHTML = '<span class="gw-dot gw-dot-wait"></span> Menyimpan…';
  else if (kind === 'ok') el.innerHTML = '<span class="gw-dot gw-dot-ok"></span> Tersimpan ' +
    GW.lastSaved.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  else if (kind === 'error') el.innerHTML = '<span class="gw-dot gw-dot-err"></span> Gagal — ulangi';
}

function gwStageOf(q) {
  return GW_STAGES.find(s => s.cats.includes(q.category_id)) || GW_STAGES[0];
}

/* ---------- LANGKAH 1: PILIH SOAL ---------- */
function gwRenderPilih() {
  const a = GW.data.applicant;
  const qs = GW.data.questions;
  const isFinal = !!(GW.data.session && GW.data.session.status === 'final');
  if (isFinal) { GW.step = 'ringkas'; return gwRenderRingkas(); }

  const coreIds = new Set(gwCoreSet(qs, a.profesi).map(q => q.id));
  const answered = new Set(Object.keys(GW.answers));
  const stageCards = GW_STAGES.map(s => {
    const rows = qs.filter(q => s.cats.includes(q.category_id)).map(q =>
      '<label class="gw-pick-row">' +
        '<input type="checkbox" data-gwpick="' + q.id + '"' + (GW.selected.has(q.id) ? ' checked' : '') + '>' +
        '<span class="gw-pick-txt"><span class="gw-pick-cat">' + esc(q.category_name || q.category) + '</span>' +
        esc(q.text) + '</span>' +
        (q.target_professions.length ? '<span class="badge badge-blue">' + esc(q.target_professions[0]) + '</span>' : '') +
        (answered.has(q.id) ? '<span class="badge badge-green">sudah ada nilai</span>' : '') +
        (coreIds.has(q.id) ? '<span class="badge badge-navy">inti</span>' : '') +
      '</label>').join('');
    const n = qs.filter(q => s.cats.includes(q.category_id) && GW.selected.has(q.id)).length;
    return '<div class="card gw-stage-card"><div class="card-row"><h3 class="gw-stage-name">' +
      esc(s.name) + '</h3><span class="badge badge-navy" data-stagecount="' + s.cats.join() + '">' +
      n + ' soal dipilih</span></div>' + rows + '</div>';
  }).join('');

  $('#content').innerHTML = pageHead('Wawancara Terpandu',
    '<button type="button" class="btn btn-outline btn-sm" id="gw-back">' + icon('x', 14) + ' Kembali</button>') +
    '<div class="banner banner-blue gw-banner-left">' + icon('clipboard', 16) +
      ' Tiga langkah mudah: <b>1) Pilih soal</b> yang Anda tanyakan → <b>2) pilih satu opsi jawaban</b> per soal ' +
      '(nilai otomatis, tersimpan otomatis) → <b>3) ringkasan & finalisasi</b>. Penilaian Anda tetap ' +
      '<b>independen dan rahasia</b>.</div>' +
    '<div class="card gw-preset-card">' +
      '<h2 class="card-title">1 · Pilih Soal untuk ' + esc(a.name) + '</h2>' +
      '<p class="muted small">Soal aktif sesuai profesi pelamar: <b>' + qs.length + '</b>. ' +
      'Gunakan preset atau centang sendiri; urutan sesi sudah disusun mengalir dari pembukaan ke penutup.</p>' +
      '<div class="gw-preset-row">' +
        '<button type="button" class="btn btn-primary btn-sm" id="gw-preset-core">' + icon('check', 14) +
          ' Set Inti (' + coreIds.size + ' soal) — Direkomendasikan</button>' +
        '<button type="button" class="btn btn-outline btn-sm" id="gw-preset-all">' + icon('list', 14) +
          ' Semua Soal Aktif (' + qs.length + ')</button>' +
        '<span class="badge badge-orange" id="gw-pick-count"></span>' +
      '</div>' +
    '</div>' + stageCards +
    '<div class="card gw-preset-card"><div class="form-foot gw-foot">' +
      '<button type="button" class="btn btn-outline" id="gw-back2">Kembali ke Daftar</button>' +
      '<button type="button" class="btn btn-success" id="gw-start">' + icon('clipboard', 16) +
      ' Mulai Sesi Terpandu</button></div></div>';

  $('#gw-back').addEventListener('click', gwLeave);
  $('#gw-back2').addEventListener('click', gwLeave);
  const refreshCount = () => {
    GW.selected = new Set($$('input[data-gwpick]').filter(i => i.checked).map(i => i.dataset.gwpick));
    const n = GW.selected.size;
    $('#gw-pick-count').textContent = n + ' soal dipilih';
    $$('[data-stagecount]').forEach(el => {
      const cats = el.dataset.stagecount.split(',');
      const cnt = qs.filter(q => cats.includes(q.category_id) && GW.selected.has(q.id)).length;
      el.textContent = cnt + ' soal dipilih';
    });
    $('#gw-start').disabled = n === 0;
  };
  $$('input[data-gwpick]').forEach(i => i.addEventListener('change', refreshCount));
  $('#gw-preset-core').addEventListener('click', () => {
    $$('input[data-gwpick]').forEach(i => { i.checked = coreIds.has(i.dataset.gwpick); });
    refreshCount();
    toast('Set inti dipilih: ' + coreIds.size + ' soal mengalir dari pembukaan sampai penutup.', 'info');
  });
  $('#gw-preset-all').addEventListener('click', () => {
    $$('input[data-gwpick]').forEach(i => { i.checked = true; });
    refreshCount();
  });
  refreshCount();
  $('#gw-start').addEventListener('click', () => {
    if (!GW.selected.size) { toast('Pilih minimal satu soal.', 'error'); return; }
    // Urutan sesi = urutan tahapan → urutan kategori → urutan soal (mengalir)
    GW.order = qs.filter(q => GW.selected.has(q.id)).map(q => q.id);
    GW.idx = 0;
    GW.step = 'isi';
    gwFlushSave(false);
    gwRender();
  });
}

function gwLeave() {
  const p = GW ? gwFlushSave(true) : Promise.resolve();
  gwCleanup();
  p.finally ? p.finally(() => renderView()) : renderView();
}

/* ---------- LANGKAH 2: SESI TERPANDU (satu soal per layar) ---------- */
function gwRenderIsi() {
  const qs = GW.data.questions;
  const q = qs.find(x => x.id === GW.order[GW.idx]);
  if (!q) { GW.step = 'ringkas'; return gwRenderRingkas(); }
  const stage = gwStageOf(q);
  const opts = (q.rubric_options && q.rubric_options.length === GW_BANDS.length)
    ? q.rubric_options : gwRubricFor(q);
  const ans = GW.answers[q.id];
  const answeredN = GW.order.filter(id => GW.answers[id] && GW.answers[id].score != null).length;
  const pct = Math.round(answeredN / GW.order.length * 100);
  const dots = GW.order.map((id, i) => {
    const done = GW.answers[id] && GW.answers[id].score != null;
    return '<button type="button" class="gw-dot-btn' + (i === GW.idx ? ' cur' : (done ? ' done' : '')) +
      '" data-gwdot="' + i + '" title="Soal ' + (i + 1) + '">' + (i + 1) + '</button>';
  }).join('');

  $('#content').innerHTML = pageHead('Wawancara Terpandu — ' + GW.data.applicant.name,
    '<button type="button" class="btn btn-outline btn-sm" id="gw-back">' + icon('x', 14) + ' Akhiri Sesi</button>') +
    '<div class="card gw-run-card">' +
      '<div class="gw-run-top">' +
        '<span class="chip">' + esc(stage.name) + '</span>' +
        '<span class="gw-prog-label">Soal <b>' + (GW.idx + 1) + '</b> dari ' + GW.order.length +
          ' · terjawab <b>' + answeredN + '</b></span>' +
        '<span class="gw-savestatus" id="gw-save-status">' + (GW.dirty ? '<span class="gw-dot gw-dot-wait"></span> Menyimpan…' : '') + '</span>' +
      '</div>' +
      '<div class="gw-progress"><span style="width:' + pct + '%"></span></div>' +
      '<div class="gw-dots">' + dots + '</div>' +
      '<div class="gw-qblock">' +
        '<p class="gw-qtext">' + esc(q.text) + '</p>' +
        (q.description ? '<p class="gw-qind">' + icon('list', 14) + ' ' + esc(q.description) + '</p>' : '') +
      '</div>' +
      '<p class="gw-choose">Pilih satu opsi yang paling sesuai — nilai langsung ditetapkan sistem:</p>' +
      '<div class="gw-opts">' + opts.map((o, i) =>
        '<button type="button" class="gw-opt' + (ans && ans.score === o.score ? ' sel' : '') +
        '" data-gwopt="' + i + '">' +
          '<span class="gw-opt-head"><span class="gw-opt-label">' + esc(o.label) + '</span>' +
          '<span class="gw-opt-score">' + o.score + '</span></span>' +
          '<span class="gw-opt-desc">' + esc(o.desc) + '</span>' +
        '</button>').join('') + '</div>' +
      '<div class="field field-full gw-note-field"><label for="gw-note">Catatan jawaban pelamar (opsional)</label>' +
        '<input id="gw-note" type="text" maxlength="500" value="' + esc(ans ? (ans.note || '') : '') +
        '" placeholder="Poin penting jawaban pelamar…"></div>' +
      '<div class="form-foot gw-foot">' +
        '<button type="button" class="btn btn-outline" id="gw-prev"' + (GW.idx === 0 ? ' disabled' : '') + '>‹ Sebelumnya</button>' +
        '<button type="button" class="btn btn-outline" id="gw-skip">Lewati dulu</button>' +
        (GW.idx === GW.order.length - 1
          ? '<button type="button" class="btn btn-success" id="gw-tosum">' + icon('chart', 15) + ' Ringkasan & Finalisasi</button>'
          : '<button type="button" class="btn btn-primary" id="gw-next">Berikutnya ›</button>') +
      '</div>' +
    '</div>';

  $('#gw-back').addEventListener('click', gwLeave);
  const go = (i) => {
    GW.idx = Math.max(0, Math.min(GW.order.length - 1, i));
    gwFlushSave(false);
    gwRender();
  };
  $('#gw-prev').addEventListener('click', () => go(GW.idx - 1));
  const noteEl = $('#gw-note');
  noteEl.addEventListener('input', () => {
    const a = GW.answers[q.id] || { score: null, note: '' };
    a.note = noteEl.value;
    GW.answers[q.id] = a;
    gwQueueSave();
  });
  $$('.gw-opt').forEach(btn => btn.addEventListener('click', () => {
    const o = opts[Number(btn.dataset.gwopt)];
    GW.answers[q.id] = { score: o.score, note: noteEl.value };
    gwQueueSave();
    toast('Nilai ' + o.score + ' (' + o.label + ') tercatat — otomatis tersimpan.', 'success');
    if (GW.advTimer) clearTimeout(GW.advTimer);
    if (GW.idx < GW.order.length - 1) {
      GW.advTimer = setTimeout(() => go(GW.idx + 1), 450);
      const nextBtn = $('#gw-next');
      if (nextBtn) nextBtn.classList.add('btn-loading');
    } else {
      GW.step = 'ringkas';
      gwRender();
    }
  }));
  $$('.gw-dot-btn').forEach(d => d.addEventListener('click', () => go(Number(d.dataset.gwdot))));
  const skip = $('#gw-skip');
  if (skip) skip.addEventListener('click', () => {
    if (GW.idx < GW.order.length - 1) go(GW.idx + 1);
    else { GW.step = 'ringkas'; gwRender(); }
  });
  const tosum = $('#gw-tosum');
  if (tosum) tosum.addEventListener('click', () => { GW.step = 'ringkas'; gwFlushSave(false); gwRender(); });
  const nextBtn = $('#gw-next');
  if (nextBtn) nextBtn.addEventListener('click', () => go(GW.idx + 1));
}

/* ---------- LANGKAH 3: RINGKASAN & FINALISASI ---------- */
function gwRenderRingkas() {
  const qs = GW.data.questions;
  const isFinal = !!(GW.data.session && GW.data.session.status === 'final');
  const cats = [];
  qs.forEach(q => {
    if (!GW.selected.has(q.id) && !GW.answers[q.id]) return;
    let g = cats.find(x => x.id === q.category_id);
    if (!g) { g = { id: q.category_id, name: q.category_name || q.category, items: [] }; cats.push(g); }
    g.items.push(q);
  });
  const allEntries = [];
  const catRows = cats.map(g => {
    const entries = g.items.map(q => ({ score: GW.answers[q.id] ? GW.answers[q.id].score : null, weight: q.weight }));
    entries.forEach(e => { if (e.score != null) allEntries.push(e); });
    const sub = iwWeightedAvg(entries);
    const fill = entries.filter(e => e.score != null).length;
    return '<div class="gw-sum-row"><span class="gw-sum-cat">' + esc(g.name) + '</span>' +
      '<span class="muted small">' + fill + '/' + g.items.length + ' soal</span>' +
      '<b class="gw-sum-val">' + (sub ? sub.value : '—') + '</b></div>';
  }).join('');

  const tot = iwWeightedAvg(allEntries);
  const totVal = tot ? tot.value : null;
  const selectedUnanswered = GW.order.filter(id =>
    !(GW.answers[id] && GW.answers[id].score != null));
  const notSelected = qs.filter(q => !GW.selected.has(q.id));
  const sugRec = totVal == null ? '' : (totVal >= 75 ? 'lulus' : 'tidak_lulus');
  const recVal = GW.rec || sugRec;

  const missingBlock = selectedUnanswered.length
    ? '<div class="card gw-miss-card"><h3 class="card-title">Lengkapi Soal yang Belum Dinilai (' +
      selectedUnanswered.length + ')</h3><p class="muted small">Pilih opsi di bawah langsung dari halaman ini — ' +
      'nilai tersimpan otomatis.</p>' +
      selectedUnanswered.map(qid => {
        const q = qs.find(x => x.id === qid);
        const opts = (q.rubric_options && q.rubric_options.length === GW_BANDS.length)
          ? q.rubric_options : gwRubricFor(q);
        return '<div class="gw-miss-item"><p class="gw-miss-q">' + esc(q.text) + '</p>' +
          '<div class="gw-miss-opts">' + opts.map((o, i) =>
            '<button type="button" class="gw-miss-opt" data-gwmiss="' + qid + '|' + i + '">' +
            esc(o.label) + ' · ' + o.score + '</button>').join('') + '</div></div>';
      }).join('') + '</div>'
    : '';

  $('#content').innerHTML = pageHead('Ringkasan Penilaian — ' + GW.data.applicant.name,
    '<button type="button" class="btn btn-outline btn-sm" id="gw-back">' + icon('x', 14) + ' Kembali</button>') +
    (isFinal
      ? '<div class="banner banner-green">' + icon('check', 16) + ' Penilaian <b>DIFINALISASI dan TERKUNCI</b>' +
        (GW.data.session.finalized_at ? ' pada ' + fmtDate(GW.data.session.finalized_at) : '') +
        '. Koreksi hanya dapat dilakukan Superadmin dengan membuka kembali.</div>'
      : '') +
    '<div class="card">' +
      '<h2 class="card-title">3 · Ringkasan Penilaian</h2>' +
      '<div class="gw-sum-total"><span>Nilai akhir (bobot rata-rata soal bernilai)</span>' +
        '<b id="gw-total">' + (totVal != null ? totVal : '—') + '</b></div>' +
      catRows +
      ((notSelected.length && !isFinal)
        ? '<p class="muted small">Catatan: ' + notSelected.length + ' soal aktif tidak Anda pilih dan tidak ikut ' +
          'dihitung dalam nilai akhir Anda. Pastikan set soal Anda sama dengan pewawancara lain agar nilai ' +
          'dapat diperbandingkan (disarankan Set Inti).</p>'
        : '') +
      (isFinal ? '' : missingBlock) +
      (isFinal
        ? '<div class="detail-meta"><p><span>Rekomendasi Anda:</span> <b>' +
          (GW.data.session.recommendation === 'lulus' ? 'LULUS' : 'TIDAK LULUS') + '</b></p>' +
          '<p><span>Catatan umum:</span> ' + esc(GW.data.session.notes || '—') + '</p></div>'
        : '<div class="field field-full"><label for="gw-notes">Catatan / Rekomendasi Umum</label>' +
          '<textarea id="gw-notes" rows="3" maxlength="2000" ' +
          'placeholder="Kesimpulan wawancara, kelebihan, kekurangan…">' + esc(GW.notes) + '</textarea></div>' +
          '<div class="field"><label for="gw-rec">Rekomendasi Akhir <span class="req">*</span></label>' +
          '<select id="gw-rec">' +
            '<option value="">— Pilih —</option>' +
            '<option value="lulus"' + (recVal === 'lulus' ? ' selected' : '') + '>Lulus</option>' +
            '<option value="tidak_lulus"' + (recVal === 'tidak_lulus' ? ' selected' : '') + '>Tidak Lulus</option>' +
          '</select>' +
          (sugRec ? '<p class="hint">Saran sistem berdasarkan nilai akhir ≥ 75: <b>' +
            (sugRec === 'lulus' ? 'Lulus' : 'Tidak Lulus') + '</b>. Keputusan tetap milik Anda.</p>' : '') +
          '</div>' +
          '<div class="form-foot gw-foot">' +
            '<button type="button" class="btn btn-outline" id="gw-edit">' + icon('edit', 15) + ' Perbaiki Nilai</button>' +
            '<button type="button" class="btn btn-outline" id="gw-save-draft">' + icon('clock', 15) + ' Simpan Sementara</button>' +
            '<button type="button" class="btn btn-success" id="gw-finalize">' + icon('check', 15) + ' Finalisasi Penilaian</button>' +
          '</div>') +
    '</div>';

  $('#gw-back').addEventListener('click', gwLeave);
  if (isFinal) return;

  $('#gw-notes').addEventListener('input', e => { GW.notes = e.target.value; gwQueueSave(); });
  $('#gw-rec').addEventListener('change', e => { GW.rec = e.target.value; gwQueueSave(); });
  $$('.gw-miss-opt').forEach(btn => btn.addEventListener('click', () => {
    const parts = btn.dataset.gwmiss.split('|');
    const qid = parts[0];
    const q = qs.find(x => x.id === qid);
    const opts = (q.rubric_options && q.rubric_options.length === GW_BANDS.length)
      ? q.rubric_options : gwRubricFor(q);
    const o = opts[Number(parts[1])];
    GW.answers[qid] = { score: o.score, note: (GW.answers[qid] && GW.answers[qid].note) || '' };
    if (!GW.order.includes(qid)) GW.order.push(qid);
    gwQueueSave();
    toast('Nilai ' + o.score + ' (' + o.label + ') tercatat.', 'success');
    gwRenderRingkas();
  }));
  $('#gw-edit').addEventListener('click', () => { GW.step = 'pilih'; gwRender(); });
  $('#gw-save-draft').addEventListener('click', async () => {
    const btn = $('#gw-save-draft');
    btn.disabled = true;
    await gwFlushSave(false);
    toast('Simpan sementara berhasil (' + Object.keys(GW.answers).length + ' nilai). Lanjutkan kapan saja.', 'success');
    btn.disabled = false;
    gwSaveStatus('ok');
  });
  $('#gw-finalize').addEventListener('click', () => {
    const miss = GW.order.filter(id => !(GW.answers[id] && GW.answers[id].score != null));
    if (miss.length) {
      toast('Masih ada ' + miss.length + ' soal terpilih yang belum bernilai. Lengkapi dulu.', 'error');
      return;
    }
    if (!$('#gw-rec').value) { toast('Pilih rekomendasi akhir (Lulus / Tidak Lulus).', 'error'); return; }
    const extra = notSelected.length
      ? ' Perhatian: ' + notSelected.length + ' soal aktif tidak dinilai dan tidak ikut dalam nilai akhir Anda.'
      : '';
    confirmDialog({
      title: 'Finalisasi Penilaian',
      message: 'Finalisasi akan <b>MENGUNCI</b> nilai (' + allEntries.length + ' soal dinilai), catatan, dan ' +
        'rekomendasi Anda untuk pelamar ini. Setelah final, hanya Superadmin yang dapat membuka kembali.' + extra,
      okLabel: 'Ya, Finalisasi',
      onOk: async () => {
        try {
          await gwFlushSave(false);
          const res = await API.finalizeSession(GW.pid, GW.notes.trim(), $('#gw-rec').value);
          GW.data.session = res.session || { status: 'final', finalized_at: new Date().toISOString(), recommendation: $('#gw-rec').value, notes: GW.notes };
          toast('Penilaian DIFINALISASI dan terkunci. Nilai akhir Anda: ' + res.total, 'success');
          gwRenderRingkas();
        } catch (err) {
          toast(err.message || 'Gagal finalisasi.', 'error');
        }
      },
    });
  });
}

function gwRender() {
  if (!GW) return;
  if (GW.step === 'pilih') return gwRenderPilih();
  if (GW.step === 'isi') return gwRenderIsi();
  return gwRenderRingkas();
}

/* ==== BAGIAN 4 ==== */

/* ============================== VIEW SUPERADMIN ============================== */

async function adminDashboard(c, title) {
  const [users, questions, assignments, results, ivStats, rekap] = await Promise.all([
    API.listUsers(), API.listQuestions(), API.listAssignments(), API.listResults(),
    API.listInterviewStats(), API.listRekap(),
  ]);
  const nPeserta = users.filter(u => u.role === 'peserta').length;
  const nPewa = users.filter(u => u.role === 'pewawancara').length;
  const nAdmin = users.filter(u => u.role === 'superadmin').length;
  const lulus = results.filter(r => r.status === 'lulus').length;
  const final = results.filter(r => r.status !== 'menunggu').length;
  const passRate = final ? Math.round((lulus / final) * 100) + '%' : '-';

  const recent = results.slice().sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, 5);
  const rows = recent.map(r => {
    const p = users.find(u => u.id === r.participant_id);
    const w = users.find(u => u.id === r.interviewer_id);
    return '<tr>' +
      '<td>' + (p ? esc(p.name) : '<i class="muted">terhapus</i>') + '</td>' +
      '<td>' + (w ? esc(w.name) : '<i class="muted">terhapus</i>') + '</td>' +
      '<td class="td-num">' + (r.total != null ? r.total : '—') + '</td>' +
      '<td>' + statusBadge(r.status) + '</td>' +
      '<td>' + fmtDate(r.updated_at) + '</td>' +
    '</tr>';
  }).join('');

  // Rekap penilaian multi-pewawancara (status pengisian tiap pelamar)
  const rkWithPanel = rekap.filter(r => r.n_panel > 0);
  const rkRows = rkWithPanel.slice(0, 6).map(r =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(r, 30) + '<div>' +
        '<div class="cu-name">' + esc(r.applicant_name) + '</div>' +
        '<div class="cu-sub">@' + esc(r.applicant_username) + '</div></div></div></td>' +
      '<td><span class="chip">' + esc(r.unit_name || '—') + '</span></td>' +
      '<td class="td-num">' + (r.panel[0] && r.panel[0].session_total != null ? r.panel[0].session_total : '—') + '</td>' +
      '<td class="td-num">' + (r.panel[1] && r.panel[1].session_total != null ? r.panel[1].session_total : '—') + '</td>' +
      '<td class="td-num">' + (r.panel[2] && r.panel[2].session_total != null ? r.panel[2].session_total : '—') + '</td>' +
      '<td class="td-num">' + (r.total != null ? '<b>' + r.total + '</b>' : '—') + '</td>' +
      '<td class="td-num">' + (r.average != null ? '<b>' + r.average + '</b>' : '—') + '</td>' +
      '<td>' + rkStatusBadge(r) + '</td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title,
      '<button type="button" class="btn btn-outline btn-sm" id="qa-export">' + icon('download', 15) + ' Ekspor Data</button>') +
    '<div class="grid-stats">' +
      statCard('user', 'si-blue', nPeserta, 'Peserta') +
      statCard('users', 'si-navy', nPewa, 'Pewawancara') +
      statCard('user', 'si-orange', nAdmin, 'Superadmin') +
      statCard('list', 'si-green', questions.length, 'Bank Pertanyaan') +
      statCard('clipboard', 'si-navy', results.length, 'Hasil Wawancara') +
      statCard('chart', 'si-orange', passRate, 'Tingkat Kelulusan') +
    '</div>' +
    '<div class="grid-stats">' +
      statCard('idcard', 'si-blue', ivStats.n_dijadwalkan, 'Pelamar Dijadwalkan') +
      statCard('check', 'si-green', ivStats.n_lengkap, '3 Penilaian Lengkap') +
      statCard('clock', 'si-orange', ivStats.n_belum_lengkap, 'Belum Lengkap') +
      statCard('users', 'si-navy', ivStats.n_pewawancara_aktif, 'Pewawancara Aktif') +
    '</div>' +
    '<div class="card"><div class="card-row"><h2 class="card-title">Status Pengisian &amp; Rekap Nilai Wawancara</h2>' +
      '<button type="button" class="btn btn-outline btn-sm" id="qa-rekap">' + icon('chart', 14) + ' Buka Rekapitulasi Lengkap</button></div>' +
      (rkRows
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Pelamar</th><th>Unit</th><th class="th-num">P1</th><th class="th-num">P2</th><th class="th-num">P3</th>' +
          '<th class="th-num">Total</th><th class="th-num">Rata-rata</th><th>Status</th></tr></thead>' +
          '<tbody>' + rkRows + '</tbody></table></div>'
        : '<p class="muted small">Belum ada pelamar yang ditugaskan panel pewawancara. ' +
          'Atur melalui menu <b>Panel Wawancara</b>.</p>') +
      '<p class="muted small">Total nilai = penjumlahan nilai akhir ketiga pewawancara; rata-rata = total ÷ 3. ' +
      'Status menjadi Lengkap hanya setelah ketiga pewawancara final.</p>' +
    '</div>' +
    '<div class="card"><h2 class="card-title">Hasil Wawancara Terbaru</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Peserta</th><th>Pewawancara</th><th class="th-num">Total Nilai</th><th>Status</th><th>Diperbarui</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="5" class="muted">Belum ada hasil wawancara.</td></tr>') + '</tbody>' +
      '</table></div></div>' +
    '<div class="card"><h2 class="card-title">Akses Cepat</h2>' +
      '<p class="muted small">Gunakan menu di panel kiri untuk mengelola akun pengguna, master kategori &amp; pertanyaan, ' +
      'panel pewawancara per pelamar, rekapitulasi penilaian (filter, ekspor Excel, cetak PDF), ' +
      'serta mengunduh data (JSON/CSV). Sebagai Superadmin, Anda memiliki akses penuh terhadap seluruh data.</p>' +
    '</div>';

  $('#qa-export').addEventListener('click', () => navigate('export'));
  $('#qa-rekap').addEventListener('click', () => navigate('rekap'));
}

/* ---------- Kelola Pengguna ---------- */

async function adminUsers(c, title) {
  const users = await API.listUsers();
  const q = ($('#user-search') ? $('#user-search').value.trim().toLowerCase() : '');
  const roleFilter = ($('#user-role') ? $('#user-role').value : 'all');

  const filtered = users
    .filter(u => roleFilter === 'all' || u.role === roleFilter)
    .filter(u => !q || u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const rows = filtered.map(u =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(u, 36) + '<div>' +
        '<div class="cu-name">' + esc(u.name) + '</div>' +
        '<div class="cu-sub">@' + esc(u.username) + '</div></div></div></td>' +
      '<td>' + roleBadge(u.role) + '</td>' +
      '<td>' + (u.email ? esc(u.email) : '<span class="muted">—</span>') + '</td>' +
      '<td><code>' + esc(u.password) + '</code></td>' +
      '<td>' + fmtDate(u.created_at) + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-edit="' + u.id + '">' + icon('edit', 14) + ' Edit</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-del="' + u.id + '">' + icon('trash', 14) + '</button>' +
      '</div></td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title,
      '<button type="button" class="btn btn-primary btn-sm" id="btn-add-user">' + icon('plus', 15) + ' Tambah Pengguna</button>') +
    '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="user-search" class="input search-input" placeholder="Cari nama atau username..." value="' + esc(q) + '">' +
        '</div>' +
        '<select id="user-role" class="input select-filter">' +
          '<option value="all"' + (roleFilter === 'all' ? ' selected' : '') + '>Semua Role</option>' +
          '<option value="peserta"' + (roleFilter === 'peserta' ? ' selected' : '') + '>Peserta</option>' +
          '<option value="pewawancara"' + (roleFilter === 'pewawancara' ? ' selected' : '') + '>Pewawancara</option>' +
          '<option value="superadmin"' + (roleFilter === 'superadmin' ? ' selected' : '') + '>Superadmin</option>' +
        '</select>' +
      '</div>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Pengguna</th><th>Role</th><th>Email</th><th>Password</th><th>Dibuat</th><th style="width:170px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('search', 'Tidak ada pengguna', 'Tidak ada pengguna yang cocok dengan pencarian / filter.')) +
    '</div>';

  $('#btn-add-user').addEventListener('click', () => openUserModal(null));
  $('#user-search').addEventListener('input', () => renderView());
  $('#user-role').addEventListener('change', () => renderView());
  $$('button[data-edit]', c).forEach(b =>
    b.addEventListener('click', () => openUserModal(b.dataset.edit)));
  $$('button[data-del]', c).forEach(b =>
    b.addEventListener('click', () => confirmDeleteUser(b.dataset.del)));
}

async function openUserModal(editId) {
  const users = await API.listUsers();
  const u = editId ? users.find(x => x.id === editId) : null;

  openModal({
    title: u ? 'Edit Pengguna' : 'Tambah Pengguna',
    body:
      '<div class="field"><label>Nama Lengkap <span class="req">*</span></label>' +
        '<input id="uf-name" type="text" value="' + (u ? esc(u.name) : '') + '" placeholder="Nama lengkap"><p class="err" id="uf-err-name"></p></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label>Username <span class="req">*</span></label>' +
          '<input id="uf-username" type="text" value="' + (u ? esc(u.username) : '') + '" placeholder="username unik"><p class="err" id="uf-err-username"></p></div>' +
        '<div class="field"><label>Role <span class="req">*</span></label>' +
          '<select id="uf-role">' +
            ['peserta', 'pewawancara', 'superadmin'].map(r =>
              '<option value="' + r + '"' + (u && u.role === r ? ' selected' : '') + '>' + ROLE_LABEL[r] + '</option>').join('') +
          '</select></div>' +
        '<div class="field"><label>Password ' + (u ? '<span class="muted">(kosongkan bila tidak diubah)</span>' : '<span class="req">*</span>') + '</label>' +
          '<input id="uf-password" type="text" placeholder="minimal 6 karakter"><p class="err" id="uf-err-password"></p></div>' +
        '<div class="field"><label>Email</label>' +
          '<input id="uf-email" type="email" value="' + (u ? esc(u.email || '') : '') + '" placeholder="opsional"></div>' +
      '</div>' +
      (u ? '<p class="hint">Untuk akun <b>peserta</b>, data biodata & foto diisi oleh peserta melalui dashboard-nya.</p>'
         : '<p class="hint">Akun yang dibuat langsung dapat dipakai login. Biodata peserta dilengkapi oleh peserta sendiri.</p>'),
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
      '<button type="button" class="btn btn-primary" id="uf-save">' + icon('check', 16) + ' Simpan</button>',
  });

  $('#uf-save').addEventListener('click', async () => {
    const name = $('#uf-name').value.trim();
    const username = $('#uf-username').value.trim();
    const password = $('#uf-password').value;
    const email = $('#uf-email').value.trim();

    let ok = true;
    const setErr = (id, msg) => {
      const el = $(id);
      if (el) el.textContent = msg;
      if (msg) ok = false;
    };
    setErr('#uf-err-name', !name ? 'Nama wajib diisi.' : (name.length < 3 ? 'Nama minimal 3 karakter.' : ''));
    setErr('#uf-err-username', !username ? 'Username wajib diisi.' : (username.length < 3 ? 'Username minimal 3 karakter.' : ''));
    setErr('#uf-err-password', !u && !password ? 'Password wajib diisi.' :
      (password && password.length < 6 ? 'Password minimal 6 karakter.' : ''));
    if (!ok) return;

    try {
      if (u) {
        const patch = { name, username, email };
        if (password) patch.password = password;
        await API.updateUser(u.id, patch);
        if (state.user && state.user.id === u.id) state.user = await API.getUser(u.id);
        toast('Data pengguna diperbarui.', 'success');
      } else {
        await API.createUser({
          name, username, password,
          role: $('#uf-role').value,
          email,
        });
        toast('Pengguna baru ditambahkan.', 'success');
      }
      closeModal();
      buildShell(); // sinkronkan nama topbar bila akun sendiri yang diedit
      renderView();
    } catch (err) {
      toast(err.message || 'Gagal menyimpan pengguna.', 'error');
    }
  });
}

async function confirmDeleteUser(id) {
  const [users, assignments, results] = await Promise.all([
    API.listUsers(), API.listAssignments(), API.listResults(),
  ]);
  const u = users.find(x => x.id === id);
  if (!u) return;
  if (state.user && state.user.id === id) {
    toast('Anda tidak dapat menghapus akun yang sedang digunakan.', 'error');
    return;
  }
  const superadmins = users.filter(x => x.role === 'superadmin');
  if (u.role === 'superadmin' && superadmins.length <= 1) {
    toast('Minimal harus ada satu akun Superadmin.', 'error');
    return;
  }
  const cascade = u.role === 'peserta' &&
    (assignments.some(a => a.participant_id === id) || results.some(r => r.participant_id === id));

  confirmDialog({
    title: 'Hapus Pengguna',
    message: 'Yakin menghapus akun <b>' + esc(u.name) + '</b> (@' + esc(u.username) + ')?' +
      (cascade ? '<br><br>Penugasan dan hasil wawancara milik peserta ini juga akan terhapus.' : ''),
    okLabel: 'Hapus',
    onOk: async () => {
      await API.deleteUser(id);
      toast('Pengguna dihapus.', 'success');
      renderView();
    },
  });
}

/* ---------- Kelola Pertanyaan ---------- */

/* ============================== KELOLA KATEGORI & PERTANYAAN ==============================
   Master data dinamis: Superadmin mengelola kategori wawancara dan pertanyaan
   per kategori (tambah/ubah/hapus/pindah/urutan/profesi/bobot/aktif-nonaktif,
   termasuk menambah beberapa pertanyaan sekaligus). */

const PROFESI_LIST = ['Dokter', 'Dokter Gigi', 'Perawat', 'Bidan', 'Apoteker',
  'Teknisi Elektromedis', 'Fisioterapis', 'Penata Anestesi', 'Radiografer',
  'Tenaga Kesehatan Lain'];

const profTargetLabel = (arr) =>
  (!arr || !arr.length) ? 'Semua Profesi' : arr.join(', ');

async function adminQuestions(c, title) {
  if (!window.__qTab) window.__qTab = 'kategori';
  const tab = window.__qTab;
  const [cats, questions] = await Promise.all([API.listCategories(), API.listQuestions()]);

  const tabBtn = (id, label, n) =>
    '<button type="button" class="btn ' + (tab === id ? 'btn-primary' : 'btn-outline') +
    ' btn-sm" data-qtab="' + id + '">' + label + ' <span class="badge ' +
    (tab === id ? 'badge-gray' : 'badge-navy') + '">' + n + '</span></button>';

  let body = '';
  if (tab === 'kategori') body = await adminQuestionsCats(cats);
  else body = await adminQuestionsList(cats, questions);

  c.innerHTML = pageHead(title,
      (tab === 'kategori'
        ? '<button type="button" class="btn btn-primary btn-sm" id="btn-add-cat">' + icon('plus', 15) + ' Tambah Kategori</button>'
        : '<div class="page-actions">' +
          '<button type="button" class="btn btn-outline btn-sm" id="btn-bulk-q">' + icon('list', 15) + ' Tambah Banyak</button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-add-q">' + icon('plus', 15) + ' Tambah Pertanyaan</button>' +
          '</div>')) +
    '<div class="toolbar" style="margin-bottom:14px">' +
      tabBtn('kategori', icon('unit', 14) + ' Kategori Pertanyaan', cats.length) +
      tabBtn('pertanyaan', icon('list', 14) + ' Pertanyaan', questions.length) +
    '</div>' + body;

  $$('button[data-qtab]', c).forEach(b =>
    b.addEventListener('click', () => { window.__qTab = b.dataset.qtab; renderView(); }));

  if (tab === 'kategori') {
    if ($('#btn-add-cat')) $('#btn-add-cat').addEventListener('click', () => openCategoryModal(null));
    $$('button[data-cedit]', c).forEach(b =>
      b.addEventListener('click', () => openCategoryModal(cats.find(x => x.id === b.dataset.cedit))));
    $$('button[data-ctoggle]', c).forEach(b =>
      b.addEventListener('click', async () => {
        const cat = cats.find(x => x.id === b.dataset.ctoggle);
        try {
          await API.setCategoryStatus(cat.id, !cat.is_active);
          toast('Kategori ' + (cat.is_active ? 'dinonaktifkan' : 'diaktifkan') + '.', 'success');
          renderView();
        } catch (err) { toast(err.message || 'Gagal.', 'error'); }
      }));
    $$('button[data-cdel]', c).forEach(b =>
      b.addEventListener('click', () => confirmDeleteCategory(cats.find(x => x.id === b.dataset.cdel))));
    $$('#cat-search', c).forEach(el => el.addEventListener('input', () => renderView()));
  } else {
    if ($('#btn-add-q')) $('#btn-add-q').addEventListener('click', () => openQuestionModalW(null));
    if ($('#btn-bulk-q')) $('#btn-bulk-q').addEventListener('click', () => openQuestionBulkModal());
    $$('button[data-qedit]', c).forEach(b =>
      b.addEventListener('click', () => openQuestionModalW(questions.find(x => x.id === b.dataset.qedit))));
    $$('button[data-qmove]', c).forEach(b =>
      b.addEventListener('click', () => openMoveQuestionModal(questions.find(x => x.id === b.dataset.qmove), cats)));
    $$('button[data-qup]', c).forEach(b =>
      b.addEventListener('click', () => reorderQuestionW(b.dataset.qup, 'up')));
    $$('button[data-qdown]', c).forEach(b =>
      b.addEventListener('click', () => reorderQuestionW(b.dataset.qdown, 'down')));
    $$('button[data-qtoggle]', c).forEach(b =>
      b.addEventListener('click', async () => {
        const q = questions.find(x => x.id === b.dataset.qtoggle);
        try {
          await API.saveQuestionWawancara({
            id: q.id, text: q.text, category_id: q.category_id || undefined,
            description: q.description, weight: q.weight, min_score: q.min_score,
            max_score: q.max_score, target_professions: q.target_professions,
            is_active: !q.is_active, display_order: q.display_order,
          });
          toast('Pertanyaan ' + (q.is_active ? 'dinonaktifkan — tidak muncul pada penilaian baru.' : 'diaktifkan.'), 'success');
          renderView();
        } catch (err) { toast(err.message || 'Gagal.', 'error'); }
      }));
    $$('button[data-qdel]', c).forEach(b =>
      b.addEventListener('click', () => confirmDeleteQuestionW(questions.find(x => x.id === b.dataset.qdel))));
    $$('#q-search, #q-cat-filter, #q-prof-filter', c).forEach(el => {
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => renderView());
    });
  }
}

/* ---------- Tab Kategori ---------- */
async function adminQuestionsCats(cats) {
  const q = ($('#cat-search') ? $('#cat-search').value.trim().toLowerCase() : '');
  const filtered = cats.filter(x => !q || x.name.toLowerCase().includes(q) || x.code.toLowerCase().includes(q));

  const rows = filtered.map(x =>
    '<tr>' +
      '<td><code>' + esc(x.code) + '</code></td>' +
      '<td><div class="cu-name">' + esc(x.name) + '</div>' +
        '<div class="cu-sub">' + esc(x.description || '—') + '</div></td>' +
      '<td class="td-num">' + (x.n_questions || 0) + '</td>' +
      '<td class="td-num">' + x.display_order + '</td>' +
      '<td>' + (x.is_active
        ? '<span class="badge badge-green">Aktif</span>'
        : '<span class="badge badge-gray">Nonaktif</span>') + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" title="Aktif/Nonaktif" data-ctoggle="' + x.id + '">' +
          (x.is_active ? icon('x', 13) : icon('check', 13)) + '</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-cedit="' + x.id + '">' + icon('edit', 13) + '</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-cdel="' + x.id + '">' + icon('trash', 13) + '</button>' +
      '</div></td>' +
    '</tr>').join('');

  return '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="cat-search" class="input search-input" placeholder="Cari kategori / kode..." value="' + esc(q) + '">' +
        '</div>' +
        '<span class="badge badge-navy">' + filtered.length + ' kategori</span>' +
      '</div>' +
      '<p class="muted small">Kategori aktif (beserta pertanyaannya) otomatis tampil pada form penilaian pewawancara. ' +
      'Kategori nonaktif disembunyikan dari penilaian baru tanpa menghapus datanya.</p>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th style="width:90px">Kode</th><th>Kategori &amp; Deskripsi</th><th class="th-num" style="width:110px">Pertanyaan</th>' +
          '<th class="th-num" style="width:90px">Urutan</th><th style="width:110px">Status</th><th style="width:150px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('list', 'Belum ada kategori', 'Tambahkan kategori pertanyaan wawancara terlebih dahulu.')) +
    '</div>';
}

/* ---------- Tab Pertanyaan ---------- */
async function adminQuestionsList(cats, questions) {
  const q = ($('#q-search') ? $('#q-search').value.trim().toLowerCase() : '');
  const catF = ($('#q-cat-filter') ? $('#q-cat-filter').value : 'all');
  const profF = ($('#q-prof-filter') ? $('#q-prof-filter').value : 'all');

  const filtered = questions.filter(x =>
    (catF === 'all' || x.category_id === catF || (catF === 'legacy' && !x.category_id)) &&
    (profF === 'all' ||
      (profF === 'semua' && (!x.target_professions.length)) ||
      (profF !== 'semua' && x.target_professions.includes(profF))) &&
    (!q || x.text.toLowerCase().includes(q) || (x.code || '').toLowerCase().includes(q)));

  const catOpts = cats.map(x =>
    '<option value="' + x.id + '"' + (catF === x.id ? ' selected' : '') + '>' + esc(x.code + ' — ' + x.name) + '</option>').join('');

  const rows = filtered.map((x, i) =>
    '<tr>' +
      '<td><code>' + esc(x.code || '—') + '</code>' +
        (!x.category_id ? '<div><span class="badge badge-gray" title="Pertanyaan lama tanpa kategori master">lama</span></div>' : '') + '</td>' +
      '<td><div class="cu-name">' + esc(x.text) + '</div>' +
        (x.description ? '<div class="cu-sub">' + esc(x.description) + '</div>' : '') + '</td>' +
      '<td><span class="chip">' + esc(x.category) + '</span></td>' +
      '<td>' + profTargetLabel(x.target_professions) + '</td>' +
      '<td class="td-num">' + (x.weight || 1) + '</td>' +
      '<td class="td-num">' + x.min_score + '–' + x.max_score + '</td>' +
      '<td>' + (x.is_active
        ? '<span class="badge badge-green">Aktif</span>'
        : '<span class="badge badge-gray">Nonaktif</span>') + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" title="Naik" data-qup="' + x.id + '">↑</button>' +
        '<button type="button" class="btn btn-outline btn-sm" title="Turun" data-qdown="' + x.id + '">↓</button>' +
        '<button type="button" class="btn btn-outline btn-sm" title="Pindah kategori" data-qmove="' + x.id + '">' + icon('distribusi', 13) + '</button>' +
        '<button type="button" class="btn btn-outline btn-sm" title="Aktif/Nonaktif" data-qtoggle="' + x.id + '">' +
          (x.is_active ? icon('x', 13) : icon('check', 13)) + '</button>' +
        '<button type="button" class="btn btn-outline btn-sm" title="Edit" data-qedit="' + x.id + '">' + icon('edit', 13) + '</button>' +
        '<button type="button" class="btn btn-danger btn-sm" title="Hapus" data-qdel="' + x.id + '">' + icon('trash', 13) + '</button>' +
      '</div></td>' +
    '</tr>').join('');

  return '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="q-search" class="input search-input" placeholder="Cari pertanyaan / kode..." value="' + esc(q) + '">' +
        '</div>' +
        '<select id="q-cat-filter" class="input select-filter">' +
          '<option value="all">Semua Kategori</option>' + catOpts +
          '<option value="legacy"' + (catF === 'legacy' ? ' selected' : '') + '>Tanpa Kategori (lama)</option>' +
        '</select>' +
        '<select id="q-prof-filter" class="input select-filter">' +
          '<option value="all">Semua Target Profesi</option>' +
          '<option value="semua"' + (profF === 'semua' ? ' selected' : '') + '>Untuk Semua Profesi</option>' +
          PROFESI_LIST.map(p => '<option value="' + esc(p) + '"' + (profF === p ? ' selected' : '') + '>' + esc(p) + '</option>').join('') +
        '</select>' +
        '<span class="badge badge-navy">' + filtered.length + ' pertanyaan</span>' +
      '</div>' +
      '<p class="muted small">Urutan (↑/↓) mengatur tampilan pertanyaan pada form penilaian. Pertanyaan ' +
      '<b>nonaktif</b> tidak muncul pada penilaian baru. Target profesi "Semua Profesi" berlaku untuk seluruh pelamar.</p>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th style="width:80px">Kode</th><th>Pertanyaan &amp; Indikator</th><th style="width:170px">Kategori</th>' +
          '<th style="width:160px">Target Profesi</th><th class="th-num" style="width:70px">Bobot</th>' +
          '<th class="th-num" style="width:90px">Skor</th><th style="width:100px">Status</th><th style="width:250px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('list', 'Tidak ada pertanyaan', 'Tidak ada pertanyaan yang cocok dengan pencarian / filter.')) +
    '</div>';
}

async function reorderQuestionW(id, direction) {
  try {
    await API.reorderQuestion(id, direction);
    renderView();
  } catch (err) { toast(err.message || 'Gagal mengubah urutan.', 'error'); }
}

/* ---------- Modal kategori ---------- */
function openCategoryModal(editCat) {
  openModal({
    title: editCat ? 'Edit Kategori — ' + editCat.code : 'Tambah Kategori Pertanyaan',
    body:
      '<div class="field"><label>Nama Kategori <span class="req">*</span></label>' +
        '<input id="cf-name" type="text" maxlength="150" value="' + (editCat ? esc(editCat.name) : '') + '" placeholder="mis. Integritas dan Kejujuran">' +
        '<p class="err" id="cf-err-name"></p></div>' +
      '<div class="field"><label>Deskripsi / Tujuan Penilaian</label>' +
        '<textarea id="cf-desc" rows="3" maxlength="500" placeholder="Aspek kompetensi yang dinilai pada kategori ini...">' +
        (editCat ? esc(editCat.description) : '') + '</textarea></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label>Urutan Tampilan</label>' +
          '<input id="cf-order" type="number" value="' + (editCat ? editCat.display_order : (Date.now() % 100)) + '"></div>' +
        '<div class="field"><label>Status</label>' +
          '<select id="cf-active">' +
            '<option value="true"' + (!editCat || editCat.is_active ? ' selected' : '') + '>Aktif</option>' +
            '<option value="false"' + (editCat && !editCat.is_active ? ' selected' : '') + '>Nonaktif</option>' +
          '</select></div>' +
      '</div>' +
      (editCat ? '<p class="hint">Kode kategori <code>' + esc(editCat.code) + '</code> tidak dapat diubah.</p>' : ''),
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
      '<button type="button" class="btn btn-primary" id="cf-save">' + icon('check', 16) + ' Simpan</button>',
  });

  $('#cf-save').addEventListener('click', async () => {
    const name = $('#cf-name').value.trim();
    if (name.length < 3) { $('#cf-err-name').textContent = 'Nama kategori minimal 3 karakter.'; return; }
    try {
      await API.saveCategory({
        id: editCat ? editCat.id : undefined,
        name: name,
        description: $('#cf-desc').value.trim(),
        display_order: Number($('#cf-order').value) || 0,
        is_active: $('#cf-active').value === 'true',
      });
      toast(editCat ? 'Kategori diperbarui.' : 'Kategori baru ditambahkan.', 'success');
      closeModal();
      renderView();
    } catch (err) {
      toast(err.message || 'Gagal menyimpan kategori.', 'error');
    }
  });
}

function confirmDeleteCategory(cat) {
  if (!cat) return;
  confirmDialog({
    title: 'Hapus Kategori',
    message: 'Yakin menghapus kategori <b>' + esc(cat.name) + '</b> (' + esc(cat.code) + ')?' +
      (cat.n_questions
        ? '<br><br>Kategori masih berisi <b>' + cat.n_questions + ' pertanyaan</b> — pindahkan atau hapus pertanyaannya terlebih dahulu.'
        : ''),
    okLabel: 'Hapus',
    onOk: async () => {
      try {
        await API.deleteCategory(cat.id);
        toast('Kategori dihapus.', 'success');
        renderView();
      } catch (err) { toast(err.message || 'Gagal menghapus kategori.', 'error'); }
    },
  });
}

/* ---------- Modal pertanyaan (tambah/ubah) ---------- */
function openQuestionModalW(q) {
  API.listCategories().then(catList => {
    const activeCats = catList.filter(x => x.is_active || (q && q.category_id === x.id));
    if (!activeCats.length) { toast('Tambahkan kategori terlebih dahulu.', 'error'); return; }
    const profChecks = PROFESI_LIST.map(p =>
      '<label class="check-inline"><input type="checkbox" data-prof="' + esc(p) + '"' +
      (q && q.target_professions.includes(p) ? ' checked' : '') + '> ' + esc(p) + '</label>').join('');

    openModal({
      title: q ? 'Edit Pertanyaan' + (q.code ? ' — ' + q.code : '') : 'Tambah Pertanyaan',
      wide: true,
      body:
        '<div class="field"><label>Kategori <span class="req">*</span></label>' +
          '<select id="qf-cat">' + activeCats.map(x =>
            '<option value="' + x.id + '"' + (q && q.category_id === x.id ? ' selected' : '') + '>' +
            esc(x.code + ' — ' + x.name) + '</option>').join('') + '</select></div>' +
        '<div class="field"><label>Isi Pertanyaan <span class="req">*</span></label>' +
          '<textarea id="qf-text" rows="3" placeholder="Tuliskan pertanyaan wawancara...">' + (q ? esc(q.text) : '') + '</textarea>' +
          '<p class="err" id="qf-err-text"></p></div>' +
        '<div class="field"><label>Deskripsi / Indikator Jawaban yang Diharapkan</label>' +
          '<textarea id="qf-desc" rows="2" maxlength="500" placeholder="Indikator jawaban baik, hal yang dicermati pewawancara...">' +
          (q ? esc(q.description) : '') + '</textarea></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label>Bobot Penilaian</label>' +
            '<input id="qf-weight" type="number" min="0" step="0.5" value="' + (q ? q.weight : 1) + '">' +
            '<p class="hint">Nilai akhir = Σ(nilai × bobot) ÷ Σ(bobot). Bobot sama pada semua pertanyaan = rata-rata.</p></div>' +
          '<div class="field"><label>Rentang Skor</label>' +
            '<div class="range-pair">' +
            '<input id="qf-min" type="number" value="' + (q ? q.min_score : 0) + '" placeholder="minimal">' +
            '<span class="muted">–</span>' +
            '<input id="qf-max" type="number" value="' + (q ? q.max_score : 100) + '" placeholder="maksimal">' +
            '</div></div>' +
          '<div class="field"><label>Urutan dalam Kategori</label>' +
            '<input id="qf-order" type="number" value="' + (q ? q.display_order : '') + '" placeholder="otomatis (akhir)"></div>' +
          '<div class="field"><label>Status</label>' +
            '<select id="qf-active">' +
              '<option value="true"' + (!q || q.is_active ? ' selected' : '') + '>Aktif</option>' +
              '<option value="false"' + (q && !q.is_active ? ' selected' : '') + '>Nonaktif</option>' +
            '</select></div>' +
        '</div>' +
        '<div class="field"><label>Target Profesi / Formasi</label>' +
          '<p class="hint">Kosongkan seluruh centang = pertanyaan untuk <b>semua profesi</b>. ' +
          'Centang profesi tertentu agar pertanyaan hanya tampil untuk pelamar profesi tersebut.</p>' +
          '<div class="check-wrap">' + profChecks + '</div></div>',
      footer:
        '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
        '<button type="button" class="btn btn-primary" id="qf-save">' + icon('check', 16) + ' Simpan</button>',
    });

    $('#qf-save').addEventListener('click', async () => {
      const text = $('#qf-text').value.trim();
      if (text.length < 5) { $('#qf-err-text').textContent = 'Isi pertanyaan minimal 5 karakter.'; return; }
      const profSel = $$('#modal-root .check-wrap input:checked').map(i => i.dataset.prof);
      try {
        await API.saveQuestionWawancara({
          id: q ? q.id : undefined,
          category_id: $('#qf-cat').value,
          text: text,
          description: $('#qf-desc').value.trim(),
          weight: Number($('#qf-weight').value) || 0,
          min_score: Number($('#qf-min').value) || 0,
          max_score: Number($('#qf-max').value) || 100,
          display_order: $('#qf-order').value.trim() === '' ? undefined : Number($('#qf-order').value),
          target_professions: profSel,
          is_active: $('#qf-active').value === 'true',
        });
        toast(q ? 'Pertanyaan diperbarui.' : 'Pertanyaan ditambahkan dan langsung tampil pada penilaian.', 'success');
        closeModal();
        renderView();
      } catch (err) {
        toast(err.message || 'Gagal menyimpan pertanyaan.', 'error');
      }
    });
  });
}

/* ---------- Modal pindah kategori ---------- */
function openMoveQuestionModal(q, cats) {
  if (!q) return;
  const opts = cats.filter(x => x.id !== q.category_id).map(x =>
    '<option value="' + x.id + '">' + esc(x.code + ' — ' + x.name) + '</option>').join('');
  openModal({
    title: 'Pindahkan Pertanyaan' + (q.code ? ' — ' + q.code : ''),
    body:
      '<p class="muted small">' + esc(q.text.slice(0, 140)) + '</p>' +
      '<div class="field"><label>Kategori Tujuan</label>' +
        '<select id="mv-cat">' + opts + '</select>' +
        '<p class="hint">Pertanyaan ditempatkan pada urutan terakhir kategori tujuan; atur ulang lewat tombol ↑/↓ bila perlu.</p></div>',
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
      '<button type="button" class="btn btn-primary" id="mv-save">' + icon('check', 16) + ' Pindahkan</button>',
  });
  $('#mv-save').addEventListener('click', async () => {
    try {
      await API.moveQuestionToCategory(q.id, $('#mv-cat').value);
      toast('Pertanyaan dipindahkan.', 'success');
      closeModal();
      renderView();
    } catch (err) { toast(err.message || 'Gagal memindahkan.', 'error'); }
  });
}

/* ---------- Modal tambah banyak pertanyaan ---------- */
function openQuestionBulkModal() {
  API.listCategories().then(catList => {
    const activeCats = catList.filter(x => x.is_active);
    if (!activeCats.length) { toast('Tambahkan kategori terlebih dahulu.', 'error'); return; }
    openModal({
      title: 'Tambah Beberapa Pertanyaan Sekaligus',
      wide: true,
      body:
        '<div class="field"><label>Kategori Tujuan <span class="req">*</span></label>' +
          '<select id="bk-cat">' + activeCats.map(x =>
            '<option value="' + x.id + '">' + esc(x.code + ' — ' + x.name) + '</option>').join('') + '</select></div>' +
        '<div class="field"><label>Daftar Pertanyaan <span class="req">*</span></label>' +
          '<textarea id="bk-text" rows="10" placeholder="Satu pertanyaan per baris. Setiap baris menjadi satu pertanyaan baru..."></textarea>' +
          '<p class="hint">Pertanyaan baru otomatis mendapat kode, bobot 1, rentang skor 0–100, target semua profesi, dan berstatus aktif.</p></div>',
      footer:
        '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
        '<button type="button" class="btn btn-primary" id="bk-save">' + icon('check', 16) + ' Tambahkan</button>',
    });
    $('#bk-save').addEventListener('click', async () => {
      const texts = $('#bk-text').value.split('\n').map(t => t.trim()).filter(Boolean);
      if (!texts.length) { toast('Tuliskan minimal satu pertanyaan.', 'error'); return; }
      try {
        const created = await API.addQuestionsBulk($('#bk-cat').value, texts);
        toast(created.length + ' pertanyaan ditambahkan.', 'success');
        closeModal();
        renderView();
      } catch (err) { toast(err.message || 'Gagal menambahkan pertanyaan.', 'error'); }
    });
  });
}

function confirmDeleteQuestionW(q) {
  if (!q) return;
  confirmDialog({
    title: 'Hapus Pertanyaan',
    message: 'Yakin menghapus pertanyaan <b>' + esc(q.text.slice(0, 120)) + '</b>?' +
      '<br><br>Nilai yang sudah diisi pewawancara untuk pertanyaan ini juga akan terhapus dari penilaian, ' +
      'dan total akan dihitung ulang saat pewawancara menyimpan/finalisasi berikutnya.',
    okLabel: 'Hapus',
    onOk: async () => {
      await API.deleteQuestion(q.id);
      toast('Pertanyaan dihapus.', 'success');
      renderView();
    },
  });
}


/* ============================== PENGATURAN PEWAWANCARA & UNIT FORMASI ============================== */

const AUDIT_LABEL = {
  unit_create: 'Menambah unit formasi',
  examiner_assign: 'Menetapkan penugasan pewawancara',
  examiner_status: 'Mengubah status penugasan',
  examiner_revoke: 'Mencabut penugasan pewawancara',
  applicant_move: 'Menempatkan / memindahkan pelamar',
  applicant_unassign: 'Melepas penempatan pelamar',
  assignment_save: 'Menyimpan penugasan soal',
  examiner_view_applicants: 'Mengakses daftar pelamar',
  result_save: 'Menyimpan hasil wawancara',
  user_create: 'Menambah pengguna',
  profile_create: 'Menambah profil pelamar',
  profile_update: 'Memperbarui profil pelamar',
  profile_delete: 'Menghapus profil pelamar',
  examiner_view_profiles: 'Mengakses profil pelamar',
  // Penilaian multi-pewawancara & master kategori/pertanyaan
  category_create: 'Menambah kategori pertanyaan',
  category_update: 'Memperbarui kategori pertanyaan',
  category_delete: 'Menghapus kategori pertanyaan',
  category_status: 'Mengubah status kategori',
  question_create: 'Menambah pertanyaan wawancara',
  question_save: 'Memperbarui pertanyaan wawancara',
  question_bulk: 'Menambah beberapa pertanyaan sekaligus',
  question_move: 'Memindahkan pertanyaan ke kategori lain',
  question_reorder: 'Mengatur urutan pertanyaan',
  panel_save: 'Menetapkan panel pewawancara pelamar',
  examiner_view_penilaian: 'Mengakses daftar penilaian sendiri',
  score_draft: 'Menyimpan penilaian sementara',
  session_finalize: 'Finalisasi penilaian wawancara',
  session_reopen: 'Membuka kembali penilaian final',
  result_sync: 'Menetapkan nilai akhir wawancara (rekap panel)',
};

async function adminExaminers(c, title) {
  // Reset keadaan edit bila pengguna datang dari menu lain
  if (window.__euaEditView !== 'examiners') window.__euaEdit = null;
  window.__euaEditView = 'examiners';

  const [units, users, euaList, logs] = await Promise.all([
    API.listUnits(), API.listUsers(), API.listExaminerAssignments(), API.listAuditLog(25),
  ]);
  const examiners = users.filter(u => u.role === 'pewawancara');
  const nAktif = euaList.filter(x => x.status === 'aktif').length;
  const edit = window.__euaEdit || null;
  const editRow = edit ? euaList.find(x => x.id === edit.id) : null;

  const exOpts = examiners.map(u =>
    '<option value="' + u.id + '"' + (edit && edit.examiner_id === u.id ? ' selected' : '') + '>' +
    esc(u.name) + ' (@' + esc(u.username) + ')</option>').join('');
  const unOpts = units.map(u =>
    '<option value="' + u.id + '"' + (edit && edit.unit_id === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('');

  // Tabel relasi unit → daftar pewawancara (satu baris per unit)
  const unitRows = units.map(un => {
    const chips = euaList.filter(x => x.unit_id === un.id).map(x =>
      '<span class="assign-chip' + (x.status === 'aktif' ? '' : ' off') + '">' +
        '<span class="dot"></span><span class="ac-name">' + esc(x.examiner_name) + '</span>' +
        '<span class="ac-status">' + (x.status === 'aktif' ? 'aktif' : 'nonaktif') + '</span>' +
        '<span class="ac-actions">' +
          '<button type="button" class="chip-btn" title="' + (x.status === 'aktif' ? 'Nonaktifkan' : 'Aktifkan') + '" data-eua-toggle="' + x.id + '">' + (x.status === 'aktif' ? icon('x', 12) : icon('check', 12)) + '</button>' +
          '<button type="button" class="chip-btn" title="Ubah penugasan" data-eua-edit="' + x.id + '">' + icon('edit', 12) + '</button>' +
          '<button type="button" class="chip-btn" title="Hapus penugasan" data-eua-del="' + x.id + '">' + icon('trash', 12) + '</button>' +
        '</span>' +
      '</span>').join('');
    const aktifUnit = euaList.filter(x => x.unit_id === un.id && x.status === 'aktif').length;
    return '<tr>' +
      '<td><div class="cu-name">' + esc(un.name) + '</div>' +
        '<div class="cu-sub">' + aktifUnit + ' pewawancara aktif</div></td>' +
      '<td>' + (chips || '<span class="muted small">Belum ada pewawancara ditugaskan</span>') + '</td>' +
    '</tr>';
  }).join('');

  const logRows = logs.map(l =>
    '<tr>' +
      '<td style="white-space:nowrap">' + fmtDate(l.created_at) + '</td>' +
      '<td>' + esc(l.actor_name) + '<div class="cu-sub">' + esc(ROLE_LABEL[l.actor_role] || l.actor_role || '-') + '</div></td>' +
      '<td>' + esc(AUDIT_LABEL[l.action] || l.action) + '</td>' +
      '<td class="small muted" style="max-width:260px;word-break:break-all">' + esc(JSON.stringify(l.details)).slice(0, 110) + '</td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title) +
    '<div class="grid-stats">' +
      statCard('unit', 'si-navy', units.length, 'Unit Formasi') +
      statCard('users', 'si-blue', examiners.length, 'Akun Pewawancara') +
      statCard('clipboard', 'si-green', nAktif, 'Penugasan Aktif') +
      statCard('unit', 'si-orange', euaList.length - nAktif, 'Penugasan Nonaktif') +
    '</div>' +
    (edit
      ? '<div class="banner banner-orange"><b>Mengubah penugasan:</b> ' + esc(editRow ? editRow.examiner_name : '?') +
        ' — ' + esc(editRow ? editRow.unit_name : '?') + '. Pilih pewawancara/unit baru lalu simpan; perubahan unit otomatis mencabut penugasan lama. ' +
        '<button type="button" class="btn btn-outline btn-sm" id="eua-cancel">Batal</button></div>'
      : '') +
    '<div class="card"><h2 class="card-title">Tambah / Ubah Penugasan Pewawancara</h2>' +
      '<p class="muted small">Satu unit formasi dapat memiliki lebih dari satu pewawancara, dan satu pewawancara dapat ' +
      'bertugas di lebih dari satu unit. Status <b>nonaktif</b> menahan akses pewawancara sementara tanpa menghapus penugasan.</p>' +
      '<div class="form-grid">' +
        '<div class="field"><label for="eua-examiner">Akun Pewawancara</label>' +
          '<select id="eua-examiner" class="input"><option value="">— Pilih pewawancara —</option>' + exOpts + '</select></div>' +
        '<div class="field"><label for="eua-unit">Unit Formasi</label>' +
          '<select id="eua-unit" class="input"><option value="">— Pilih unit —</option>' + unOpts + '</select></div>' +
        '<div class="field"><label for="eua-status">Status Penugasan</label>' +
          '<select id="eua-status" class="input">' +
          '<option value="aktif"' + (!edit || edit.status === 'aktif' ? ' selected' : '') + '>Aktif</option>' +
          '<option value="nonaktif"' + (edit && edit.status === 'nonaktif' ? ' selected' : '') + '>Nonaktif</option>' +
          '</select></div>' +
        '<div class="field"><label>&nbsp;</label><button type="button" class="btn btn-primary" id="eua-save">' + icon('check', 15) + ' Simpan Penugasan</button></div>' +
      '</div></div>' +
    '<div class="card"><h2 class="card-title">Relasi Unit Formasi × Pewawancara</h2>' +
      (unitRows
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th style="width:300px">Unit Formasi</th><th>Pewawancara yang Ditugaskan</th></tr></thead>' +
          '<tbody>' + unitRows + '</tbody></table></div>'
        : emptyState('unit', 'Belum ada unit formasi', 'Tambahkan unit formasi terlebih dahulu pada kartu di bawah.')) +
    '</div>' +
    '<div class="card"><h2 class="card-title">Tambah Unit Formasi</h2>' +
      '<p class="muted small">Nama unit harus unik — sistem menolak duplikasi otomatis. Unit yang sudah ada tidak dibuat ulang.</p>' +
      '<div class="toolbar">' +
        '<input id="new-unit-name" class="input search-input" placeholder="mis. RSUD Aji Muhammad Idris">' +
        '<button type="button" class="btn btn-primary btn-sm" id="unit-add">' + icon('plus', 14) + ' Tambah</button>' +
      '</div></div>' +
    '<div class="card"><h2 class="card-title">Log Aktivitas Terbaru</h2>' +
      '<p class="muted small">Audit seluruh aktivitas penting: perubahan penugasan, distribusi pelamar, akses daftar ' +
      'pelamar oleh pewawancara, penyimpanan hasil wawancara, dan lainnya.</p>' +
      (logRows
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Waktu</th><th>Pengguna</th><th>Aktivitas</th><th>Data</th></tr></thead>' +
          '<tbody>' + logRows + '</tbody></table></div>'
        : '<p class="muted small">Belum ada aktivitas tercatat.</p>') +
    '</div>';

  $('#eua-save').addEventListener('click', async () => {
    const examiner_id = $('#eua-examiner').value;
    const unit_id = $('#eua-unit').value;
    const status = $('#eua-status').value;
    if (!examiner_id || !unit_id) {
      toast('Pilih akun pewawancara dan unit formasi.', 'error');
      return;
    }
    try {
      const editing = window.__euaEdit;
      if (editing && (editing.examiner_id !== examiner_id || editing.unit_id !== unit_id)) {
        // Perubahan pasangan (pindah unit / ganti pewawancara) = cabut yang lama
        await API.deleteExaminerAssignment(editing.id);
      }
      await API.saveExaminerAssignment({ examiner_id, unit_id, status });
      window.__euaEdit = null;
      toast('Penugasan pewawancara tersimpan di database.', 'success');
      renderView();
    } catch (err) {
      toast(err.message || 'Gagal menyimpan penugasan.', 'error');
    }
  });

  if (edit) {
    $('#eua-cancel').addEventListener('click', () => {
      window.__euaEdit = null;
      renderView();
    });
  }

  $('#unit-add').addEventListener('click', async () => {
    const name = $('#new-unit-name').value.trim();
    if (!name) { toast('Tuliskan nama unit formasi.', 'error'); return; }
    try {
      await API.createUnit(name);
      toast('Unit formasi ditambahkan.', 'success');
      renderView();
    } catch (err) {
      toast(err.message || 'Gagal menambah unit.', 'error');
    }
  });

  $$('button[data-eua-toggle]', c).forEach(btn =>
    btn.addEventListener('click', () => {
      const row = euaList.find(x => x.id === btn.dataset.euaToggle);
      if (!row) return;
      const next = row.status === 'aktif' ? 'nonaktif' : 'aktif';
      API.setExaminerAssignmentStatus(row.id, next)
        .then(() => {
          toast('Penugasan ' + (next === 'aktif' ? 'diaktifkan' : 'dinonaktifkan') + '. Perubahan langsung berlaku.', 'success');
          renderView();
        })
        .catch(err => toast(err.message || 'Gagal mengubah status.', 'error'));
    }));

  $$('button[data-eua-edit]', c).forEach(btn =>
    btn.addEventListener('click', () => {
      const row = euaList.find(x => x.id === btn.dataset.euaEdit);
      if (!row) return;
      window.__euaEdit = { id: row.id, examiner_id: row.examiner_id, unit_id: row.unit_id, status: row.status };
      renderView();
    }));

  $$('button[data-eua-del]', c).forEach(btn =>
    btn.addEventListener('click', () => {
      const row = euaList.find(x => x.id === btn.dataset.euaDel);
      if (!row) return;
      confirmDialog({
        title: 'Hapus Penugasan',
        message: 'Cabut penugasan <b>' + esc(row.examiner_name) + '</b> dari unit <b>' + esc(row.unit_name) + '</b>? ' +
          'Pewawancara tidak akan lagi dapat mengakses pelamar unit tersebut.',
        okLabel: 'Cabut',
        onOk: async () => {
          try {
            await API.deleteExaminerAssignment(row.id);
            toast('Penugasan dicabut. Perubahan langsung berlaku.', 'success');
            renderView();
          } catch (err) { toast(err.message || 'Gagal mencabut penugasan.', 'error'); }
        },
      });
    }));
}

/* ============================== DISTRIBUSI PELAMAR PER UNIT FORMASI ============================== */

async function adminDistribusi(c, title) {
  if (window.__dSelView !== 'distribusi') window.__dSel = [];
  window.__dSelView = 'distribusi';

  const [units, rows] = await Promise.all([
    API.listUnits(), API.listApplicantAssignments(),
  ]);
  const unitFilter = ($('#d-unit-filter') ? $('#d-unit-filter').value : 'all');
  const placed = rows.filter(r => r.unit_id);
  const belum = rows.length - placed.length;
  const selSet = new Set(window.__dSel || []);

  const filtered = rows.filter(r => {
    if (unitFilter === 'none') return !r.unit_id;
    if (unitFilter === 'all') return true;
    return r.unit_id === unitFilter;
  });

  const trows = filtered.map(r => {
    const unitOpts = '<option value="">' + (r.unit_id ? '— lepas penempatan —' : '— belum ditempatkan —') + '</option>' +
      units.map(u => '<option value="' + u.id + '"' + (r.unit_id === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('');
    return '<tr>' +
      '<td><input type="checkbox" class="row-check" data-app="' + r.applicant_id + '"' + (selSet.has(r.applicant_id) ? ' checked' : '') + ' aria-label="Pilih pelamar"></td>' +
      '<td><div class="cell-user">' + avatarHTML(r, 34) + '<div><div class="cu-name">' + esc(r.applicant_name) + '</div>' +
        '<div class="cu-sub">@' + esc(r.applicant_username) + '</div></div></div></td>' +
      '<td>' + (r.unit_name ? '<span class="chip">' + esc(r.unit_name) + '</span>' : '<span class="badge badge-orange">Belum</span>') + '</td>' +
      '<td>' + wStatusBadge(r.w_status) + '</td>' +
      '<td>' + (r.scheduled_at ? fmtDate(r.scheduled_at) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (r.result_status ? statusBadge(r.result_status) : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (r.result_total != null ? r.result_total : '—') + '</td>' +
      '<td><select class="input select-filter sel-unit" data-app="' + r.applicant_id + '">' + unitOpts + '</select></td>' +
    '</tr>';
  }).join('');

  const unitCounts = units.map(u =>
    statCard('unit', 'si-navy', placed.filter(r => r.unit_id === u.id).length, u.name)).join('');

  c.innerHTML = pageHead(title) +
    '<div class="grid-stats">' +
      statCard('users', 'si-blue', rows.length, 'Total Pelamar') +
      statCard('unit', 'si-green', placed.length, 'Sudah Ditempatkan') +
      statCard('clock', 'si-orange', belum, 'Belum Ditempatkan') +
      statCard('unit', 'si-navy', units.length, 'Unit Formasi') +
    '</div>' +
    (units.length
      ? '<div class="grid-stats">' + unitCounts + '</div>'
      : '') +
    '<div class="card">' +
      '<h2 class="card-title">Distribusi Pelamar per Unit Formasi</h2>' +
      '<p class="muted small">Pilih unit pada kolom <b>Ubah Penempatan</b> untuk menetapkan / memindahkan pelamar secara individual, ' +
      'atau centang beberapa pelamar lalu gunakan <b>distribusi massal</b>. Penempatan tersimpan di database ' +
      '(tabel <code>applicant_unit_assignments</code>) dan langsung berlaku bagi akses pewawancara.</p>' +
      '<div class="toolbar">' +
        '<select id="d-unit-filter" class="input select-filter">' +
          '<option value="all">Semua Unit</option>' +
          '<option value="none"' + (unitFilter === 'none' ? ' selected' : '') + '>Belum Ditempatkan</option>' +
          units.map(u => '<option value="' + u.id + '"' + (unitFilter === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') +
        '</select>' +
        '<select id="d-bulk-unit" class="input select-filter">' +
          '<option value="">— Distribusi massal ke unit —</option>' +
          units.map(u => '<option value="' + u.id + '">' + esc(u.name) + '</option>').join('') +
        '</select>' +
        '<button type="button" class="btn btn-primary btn-sm" id="d-bulk-apply">' + icon('distribusi', 14) + ' Terapkan ke Terpilih</button>' +
        '<span class="badge badge-navy" id="d-sel-info">0 pelamar terpilih</span>' +
      '</div>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th style="width:36px"></th><th>Pelamar</th><th>Unit Saat Ini</th><th>Pelaksanaan</th><th>Jadwal</th><th>Status Hasil</th><th class="th-num">Nilai</th><th style="width:240px">Ubah Penempatan</th></tr></thead>' +
          '<tbody>' + trows + '</tbody></table></div>'
        : emptyState('users', 'Tidak ada pelamar pada filter ini', 'Ubah filter, atau tempatkan pelamar baru dari filter "Belum Ditempatkan".')) +
    '</div>';

  const syncBulk = () => {
    const ids = $$('.row-check:checked', c).map(ch => ch.dataset.app);
    window.__dSelView = 'distribusi';
    window.__dSel = ids;
    $('#d-sel-info').textContent = ids.length + ' pelamar terpilih';
    $('#d-bulk-apply').disabled = !ids.length;
  };
  $$('.row-check', c).forEach(ch => ch.addEventListener('change', syncBulk));
  syncBulk();

  $('#d-unit-filter').addEventListener('change', () => renderView());

  $('#d-bulk-apply').addEventListener('click', () => {
    const ids = $$('.row-check:checked', c).map(ch => ch.dataset.app);
    const unitId = $('#d-bulk-unit').value;
    if (!ids.length) { toast('Centang minimal satu pelamar.', 'error'); return; }
    if (!unitId) { toast('Pilih unit formasi tujuan.', 'error'); return; }
    const un = units.find(u => u.id === unitId);
    confirmDialog({
      title: 'Distribusi Massal',
      message: 'Tempatkan <b>' + ids.length + '</b> pelamar terpilih ke unit <b>' + esc(un ? un.name : '?') + '</b>? ' +
        'Pelamar yang sudah memiliki unit akan dipindahkan ke unit ini.',
      okLabel: 'Terapkan',
      onOk: async () => {
        try {
          const r = await API.assignApplicants(ids, unitId);
          window.__dSel = [];
          toast(r.count + ' pelamar ditempatkan di ' + r.unit.name + '.', 'success');
          renderView();
        } catch (err) { toast(err.message || 'Gagal mendistribusikan.', 'error'); }
      },
    });
  });

  $$('.sel-unit', c).forEach(sel => sel.addEventListener('change', () => {
    const id = sel.dataset.app;
    const val = sel.value;
    if (!val) {
      confirmDialog({
        title: 'Lepas Penempatan',
        message: 'Lepas penempatan pelamar ini? Pelamar menjadi "belum ditempatkan" dan tidak dapat diakses pewawancara mana pun.',
        okLabel: 'Lepas',
        onOk: async () => {
          try {
            await API.removeApplicantAssignment(id);
            toast('Penempatan dilepas.', 'success');
            renderView();
          } catch (err) { toast(err.message || 'Gagal.', 'error'); }
        },
      });
      return;
    }
    API.assignApplicants([id], val)
      .then(r => {
        toast('Pelamar ditempatkan di ' + r.unit.name + '.', 'success');
        renderView();
      })
      .catch(err => toast(err.message || 'Gagal menempatkan pelamar.', 'error'));
  }));
}

/* ============================== PROFIL PELAMAR ============================== */
/* Menu Profil Pelamar — hanya untuk Superadmin (kelola data) dan Pewawancara
   (read-only, dibatasi unit formasi penugasan aktif). Setiap profil terhubung
   ke akun pelamar (users.id) yang sama dengan modul wawancara, sehingga tidak
   ada daftar pelamar terpisah dan data profil selalu sinkron. Unit penempatan
   tidak disimpan di profil — selalu dibaca dari applicant_unit_assignments. */

// Pasfoto rasio 4×6 cm (2:3): saat unggah, foto dipotong otomatis dengan bias
// ke atas agar wajah tidak terpotong, lalu dikompresi (pola yang sama dengan
// foto profil akun — data URL tersimpan di database, bukan localStorage).
const JENIS_KELAMIN_OPTS = ['Laki-laki', 'Perempuan'];
const AGAMA_OPTS = ['Islam', 'Kristen Protestan', 'Katolik', 'Hindu', 'Buddha', 'Konghucu'];
const STATUS_KAWIN_OPTS = ['Belum Menikah', 'Menikah', 'Cerai Hidup', 'Cerai Mati'];
const PENDIDIKAN_OPTS = ['SMA/SMK', 'D3', 'D4', 'S1', 'S2', 'S3', 'Lainnya'];
const JENIS_TENAGA_OPTS = [
  'Tenaga Medis', 'Tenaga Kesehatan', 'Tenaga Teknis',
  'Tenaga Administrasi', 'Tenaga Pendukung', 'Lainnya',
];

/* Sumber foto kartu/profil: pasfoto unggahan Superadmin (utama); bila belum
   ada, gunakan foto biodata akun pelamar; bila keduanya kosong → placeholder. */
function profilePhotoSrc(p) {
  return (p && (p.photo || p.account_photo)) || null;
}

/* Elemen foto pasfoto rasio 2:3 — placeholder selalu berada di belakang gambar
   sehingga tampil jelas bila foto belum ada / gagal dimuat. */
function profilePhotoHTML(p, cls) {
  const src = profilePhotoSrc(p);
  const name = p ? (p.full_name || p.applicant_name || '') : '';
  return '<div class="' + cls + '">' +
    '<div class="prof-ph">' + icon('user', 34) + '<span>Belum ada foto</span></div>' +
    (src ? '<img src="' + esc(src) + '" alt="Foto ' + esc(name) + '" onerror="this.remove()">' : '') +
    '</div>';
}

/* YYYY-MM-DD → "12 Mei 2001" (di-parse manual agar aman dari offset zona waktu) */
function fmtDateOnly(v) {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  if (!m) return String(v);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* Baris "label: nilai" pada modal detail — nilai kosong tampil sebagai "—" */
function pmRow(label, valueHTML) {
  const empty = valueHTML === undefined || valueHTML === null || String(valueHTML).trim() === '';
  return '<div class="pm-row"><span class="k">' + esc(label) + '</span>' +
    '<span class="v">' + (empty ? '—' : valueHTML) + '</span></div>';
}

function pmSection(title, rowsHTML) {
  return '<div class="pm-sec"><h4 class="pm-sec-title">' + esc(title) + '</h4>' +
    '<div class="pm-grid">' + rowsHTML + '</div></div>';
}

/* Isi modal detail / pratinjau profil: foto besar rasio 4:6 + seluruh biodata
   dikelompokkan (A. Identitas, B. Pendidikan, C. Profesi, D. Pendaftaran). */
function profileDetailBody(p) {
  const nama = p.full_name || p.applicant_name || '(tanpa nama)';
  const namaGelar = p.gelar ? nama + ', ' + p.gelar : nama;
  const unitHTML = p.unit_name
    ? '<span class="chip">' + icon('unit', 12) + ' ' + esc(p.unit_name) + '</span>'
    : '<span class="badge badge-orange">Belum ditempatkan</span>';

  const bio = [
    pmRow('NIK', esc(p.nik)),
    pmRow('Tempat Lahir', esc(p.tempat_lahir)),
    pmRow('Tanggal Lahir', esc(fmtDateOnly(p.tanggal_lahir))),
    pmRow('Jenis Kelamin', esc(p.jenis_kelamin)),
    pmRow('Agama', esc(p.agama)),
    pmRow('Status Perkawinan', esc(p.status_perkawinan)),
    pmRow('Alamat Lengkap', esc(p.alamat)),
    pmRow('No. HP / WhatsApp', esc(p.no_hp)),
    pmRow('Email', esc(p.email)),
  ].join('');

  const edu = [
    pmRow('Pendidikan Terakhir', esc(p.pendidikan_terakhir)),
    pmRow('Nama Institusi', esc(p.institusi)),
    pmRow('Program Studi', esc(p.program_studi)),
    pmRow('Tahun Lulus', esc(p.tahun_lulus)),
    pmRow('IPK', esc(p.ipk)),
  ].join('');

  const prof = [
    pmRow('Jenis Tenaga', esc(p.jenis_tenaga)),
    pmRow('Profesi / Jabatan', esc(p.profesi)),
    pmRow('Nomor STR', esc(p.nomor_str)),
    pmRow('Masa Berlaku STR', esc(p.str_berlaku)),
    pmRow('Pengalaman Kerja', esc(p.pengalaman_kerja)),
    pmRow('Pelatihan & Sertifikasi', esc(p.pelatihan_sertifikasi)),
    pmRow('Kompetensi / Keahlian', esc(p.kompetensi)),
  ].join('');

  const daft = [
    pmRow('Nomor Registrasi', esc(p.no_registrasi)),
    pmRow('Kode Formasi', esc(p.kode_formasi)),
    pmRow('Formasi Dilamar', esc(p.nama_formasi)),
    pmRow('Unit Penempatan', p.unit_name ? esc(p.unit_name) : ''),
    pmRow('Akun Pelamar (terhubung)', '@' + esc(p.applicant_username || '')),
    pmRow('Informasi Tambahan', esc(p.info_tambahan)),
  ].join('');

  return '<div class="pd-grid">' +
      profilePhotoHTML(p, 'pd-photo') +
      '<div class="pd-info">' +
        '<div class="pd-name">' + esc(namaGelar) + '</div>' +
        '<div class="pd-sub">@' + esc(p.applicant_username || '') + ' ' + unitHTML + '</div>' +
        ((p.profesi || p.jenis_tenaga)
          ? '<div class="pd-role">' + esc([p.profesi, p.jenis_tenaga].filter(Boolean).join(' · ')) + '</div>'
          : '') +
        pmSection('A. Identitas dan Biodata', bio) +
        pmSection('B. Pendidikan', edu) +
        pmSection('C. Informasi Profesi', prof) +
        pmSection('D. Pendaftaran dan Penempatan', daft) +
      '</div>' +
    '</div>';
}

/* ============ Halaman daftar profil (kartu) — Superadmin & Pewawancara ============ */

async function profilView(c, title) {
  const me = state.user;
  const isAdmin = me.role === 'superadmin';
  const profiles = await API.listApplicantProfiles();

  // Kondisi pencarian/filter terakhir dipertahankan saat renderView dipicu ulang
  const wasTyping = document.activeElement && document.activeElement.id === 'pp-search';
  const qRaw = ($('#pp-search') ? $('#pp-search').value : '').trim();
  const q = qRaw.toLowerCase();
  const fProf = ($('#pp-f-prof') ? $('#pp-f-prof').value : 'all');
  const fForm = ($('#pp-f-formasi') ? $('#pp-f-formasi').value : 'all');
  const fUnit = ($('#pp-f-unit') ? $('#pp-f-unit').value : 'all');

  // Opsi filter dibangun dari data yang benar-benar ada (tanpa data dummy)
  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const profOpts = uniq(profiles.map(p => p.jenis_tenaga));
  const formOpts = uniq(profiles.map(p => p.nama_formasi));
  const unitPairs = [];
  profiles.forEach(p => {
    if (p.unit_id && !unitPairs.some(x => x.id === p.unit_id)) {
      unitPairs.push({ id: p.unit_id, name: p.unit_name || p.unit_id });
    }
  });
  unitPairs.sort((a, b) => a.name.localeCompare(b.name));

  // Pencarian: nama, NIK, profesi, kode formasi, unit penempatan (+ gelar,
  // jenis tenaga, formasi, username) — filter: profesi, formasi, unit.
  const filtered = profiles.filter(p => {
    if (fProf !== 'all' && p.jenis_tenaga !== fProf) return false;
    if (fForm !== 'all' && p.nama_formasi !== fForm) return false;
    if (fUnit !== 'all' && p.unit_id !== fUnit) return false;
    if (!q) return true;
    const hay = [p.full_name, p.gelar, p.nik, p.profesi, p.jenis_tenaga,
      p.kode_formasi, p.nama_formasi, p.unit_name, p.applicant_username]
      .filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });

  const cards = filtered.map(p => {
    const nama = p.full_name || p.applicant_name || '(tanpa nama)';
    const namaGelar = p.gelar ? nama + ', ' + p.gelar : nama;
    const profLine = [p.profesi, p.jenis_tenaga].filter(Boolean).join(' · ');
    return '<div class="prof-card" data-prof="' + esc(p.applicant_id) + '" role="button" tabindex="0" ' +
      'aria-label="Lihat profil ' + esc(nama) + '">' +
      profilePhotoHTML(p, 'prof-photo') +
      (isAdmin
        ? '<div class="prof-actions">' +
          '<button type="button" class="btn btn-outline btn-sm" data-pedit="' + esc(p.applicant_id) + '" title="Edit profil">' + icon('edit', 14) + '</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-pdel="' + esc(p.applicant_id) + '" title="Hapus profil">' + icon('trash', 14) + '</button>' +
          '</div>'
        : '') +
      '<div class="prof-body">' +
        '<div class="prof-name">' + esc(namaGelar) + '</div>' +
        '<div class="prof-role">' + (profLine ? esc(profLine) : 'Profesi belum diisi') + '</div>' +
        '<div class="prof-tags">' +
          (p.nama_formasi
            ? '<span class="chip">' + icon('clipboard', 12) + ' ' + esc(p.nama_formasi) + '</span>'
            : '<span class="badge badge-gray">Formasi belum diisi</span>') +
          (p.unit_name
            ? '<span class="chip">' + icon('unit', 12) + ' ' + esc(p.unit_name) + '</span>'
            : '<span class="badge badge-orange">Belum ditempatkan</span>') +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');

  const statsHTML = isAdmin
    ? statCard('users', 'si-blue', profiles.length, 'Total Profil Pelamar') +
      statCard('unit', 'si-navy', profiles.filter(p => p.unit_id).length, 'Terhubung Unit Penempatan') +
      statCard('user', 'si-orange', profiles.filter(p => !p.unit_id).length, 'Belum Ditempatkan')
    : statCard('users', 'si-blue', profiles.length, 'Profil pada Unit Penugasan Anda') +
      statCard('unit', 'si-navy', unitPairs.length, 'Unit Formasi Terisi');

  c.innerHTML = pageHead(title,
      (isAdmin ? '<button type="button" class="btn btn-primary btn-sm" id="pp-add">' + icon('plus', 15) + ' Tambah Profil</button>' : '')) +
    (isAdmin
      ? '<div class="card"><p class="muted small">Kelola biodata lengkap pelamar melalui menu ini. Setiap profil terhubung dengan akun pelamar ' +
        '(data pendaftaran) pada modul wawancara — satu pelamar satu profil tanpa duplikasi. Penempatan unit <b>tidak</b> diatur di sini, ' +
        'melainkan melalui menu <b>Distribusi Pelamar</b>; perubahan di sana otomatis ikut tampil pada profil.</p></div>'
      : '<div class="card"><p class="muted small">Anda melihat profil pelamar pada unit formasi penugasan Anda (read-only). Data profil ' +
        'dikelola oleh Superadmin; daftar ini otomatis mengikuti perubahan penugasan unit yang ditetapkan Superadmin.</p></div>') +
    '<div class="grid-stats">' + statsHTML + '</div>' +
    '<div class="card">' +
      '<div class="toolbar toolbar-col">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="pp-search" class="input search-input" placeholder="Cari nama, NIK, profesi, kode formasi, unit..." value="' + esc(qRaw) + '">' +
        '</div>' +
        '<select id="pp-f-prof" class="input select-filter" aria-label="Filter profesi">' +
          '<option value="all">Semua Profesi</option>' +
          profOpts.map(x => '<option value="' + esc(x) + '"' + (fProf === x ? ' selected' : '') + '>' + esc(x) + '</option>').join('') +
        '</select>' +
        '<select id="pp-f-formasi" class="input select-filter" aria-label="Filter formasi">' +
          '<option value="all">Semua Formasi</option>' +
          formOpts.map(x => '<option value="' + esc(x) + '"' + (fForm === x ? ' selected' : '') + '>' + esc(x) + '</option>').join('') +
        '</select>' +
        '<select id="pp-f-unit" class="input select-filter" aria-label="Filter unit penempatan">' +
          '<option value="all">Semua Unit</option>' +
          unitPairs.map(x => '<option value="' + esc(x.id) + '"' + (fUnit === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') +
        '</select>' +
        '<span class="badge badge-navy">' + filtered.length + ' profil</span>' +
      '</div>' +
      (filtered.length
        ? '<div class="grid-profiles">' + cards + '</div>'
        : (profiles.length
          ? emptyState('search', 'Tidak ada profil cocok', 'Tidak ada profil pelamar yang cocok dengan pencarian / filter saat ini.')
          : emptyState('users', 'Belum ada profil pelamar',
            isAdmin ? 'Klik "Tambah Profil" untuk membuat profil pelamar dan menghubungkannya dengan akun pelamar yang sudah ada.'
                    : 'Belum ada profil pelamar pada unit formasi penugasan Anda.'))) +
    '</div>';

  // Kembalikan fokus kotak pencarian bila render ulang dipicu saat mengetik
  if (wasTyping && $('#pp-search')) {
    const si = $('#pp-search');
    si.focus();
    try { si.setSelectionRange(si.value.length, si.value.length); } catch (e) { /* abaikan */ }
  }

  if (isAdmin) $('#pp-add').addEventListener('click', () => openProfileForm(null));
  $('#pp-search').addEventListener('input', () => renderView());
  $('#pp-f-prof').addEventListener('change', () => renderView());
  $('#pp-f-formasi').addEventListener('change', () => renderView());
  $('#pp-f-unit').addEventListener('change', () => renderView());

  $$('.prof-card', c).forEach(card => {
    card.addEventListener('click', () => openProfileDetail(card.dataset.prof));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProfileDetail(card.dataset.prof); }
    });
  });
  $$('button[data-pedit]', c).forEach(b =>
    b.addEventListener('click', (e) => { e.stopPropagation(); openProfileForm(b.dataset.pedit); }));
  $$('button[data-pdel]', c).forEach(b =>
    b.addEventListener('click', (e) => { e.stopPropagation(); confirmDeleteProfile(b.dataset.pdel); }));
}

/* Popup detail profil — akses divalidasi di lapisan data (API) per permintaan */
async function openProfileDetail(applicantId) {
  let p;
  try {
    p = await API.getApplicantProfile(applicantId);
  } catch (err) {
    toast(err.message || 'Akses ditolak.', 'error');
    return;
  }
  if (!p) { toast('Profil tidak ditemukan.', 'error'); return; }
  openModal({
    title: 'Profil Pelamar',
    wide: true,
    cls: 'profile-modal',
    body: profileDetailBody(p),
    footer: '<button type="button" class="btn btn-primary" data-close>Tutup</button>',
  });
}


/* ---- Unggah foto pasfoto: crop otomatis ke rasio 4×6 (2:3) + kompresi JPEG ----
   Crop memakai bias ke atas (25% dari ruang vertikal) agar wajah tidak terpotong;
   hasil ≤ 400×600 px (≈ 40–80 KB) → data URL → tersimpan di database. */
function cropProfilePhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Gambar tidak dapat dibaca.'));
      img.onload = () => {
        const RATIO = PPHOTO_W / PPHOTO_H; // 2:3
        const sw = img.width, sh = img.height;
        let cw, ch; // ukuran area crop pada sumber
        if (sw / sh > RATIO) { ch = sh; cw = Math.round(sh * RATIO); }
        else { cw = sw; ch = Math.round(sw / RATIO); }
        const sx = Math.round((sw - cw) / 2);
        const sy = Math.round((sh - ch) * 0.25);
        const scale = Math.min(1, PPHOTO_H / ch);
        const dw = Math.max(1, Math.round(cw * scale));
        const dh = Math.max(1, Math.round(ch * scale));
        const canvas = document.createElement('canvas');
        canvas.width = dw;
        canvas.height = dh;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, dw, dh);
        ctx.drawImage(img, sx, sy, cw, ch, 0, 0, dw, dh);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ---- Form tambah/edit profil pelamar (Superadmin) dengan pratinjau sebelum simpan ---- */

async function openProfileForm(editApplicantId) {
  const [profiles, users] = await Promise.all([
    API.listApplicantProfiles(), API.listUsers(),
  ]);
  const editing = editApplicantId ? profiles.find(x => x.applicant_id === editApplicantId) : null;
  if (editApplicantId && !editing) { toast('Profil tidak ditemukan.', 'error'); return; }

  // Kandidat profil: akun peserta yang BELUM memiliki profil (mencegah duplikat)
  const candidates = users.filter(u =>
    u.role === 'peserta' && !profiles.some(p => p.applicant_id === u.id));

  const st = {
    editing: editing || null,
    applicant_id: null,
    data: {
      full_name: '', gelar: '', nik: '', tempat_lahir: '', tanggal_lahir: '',
      jenis_kelamin: '', agama: '', status_perkawinan: '', alamat: '',
      no_hp: '', email: '', pendidikan_terakhir: '', institusi: '',
      program_studi: '', tahun_lulus: '', ipk: '', jenis_tenaga: '',
      profesi: '', nomor_str: '', str_berlaku: '', pengalaman_kerja: '',
      pelatihan_sertifikasi: '', kompetensi: '', no_registrasi: '',
      kode_formasi: '', nama_formasi: '', info_tambahan: '',
    },
    basePhoto: null,     // foto yang sudah tersimpan (profil, atau fallback foto akun)
    photoPicked: null,   // foto baru hasil crop (belum disimpan)
    photoRemoved: false, // foto lama dihapus
    mode: 'form',        // 'form' | 'preview'
  };
  if (editing) {
    ['full_name', 'gelar', 'nik', 'tempat_lahir', 'tanggal_lahir', 'jenis_kelamin',
     'agama', 'status_perkawinan', 'alamat', 'no_hp', 'email', 'pendidikan_terakhir',
     'institusi', 'program_studi', 'tahun_lulus', 'ipk', 'jenis_tenaga', 'profesi',
     'nomor_str', 'str_berlaku', 'pengalaman_kerja', 'pelatihan_sertifikasi',
     'kompetensi', 'no_registrasi', 'kode_formasi', 'nama_formasi', 'info_tambahan',
    ].forEach(k => { st.data[k] = editing[k] || ''; });
    st.basePhoto = profilePhotoSrc(editing);
  }

  const effectivePhoto = () =>
    st.photoPicked || (st.photoRemoved ? null : st.basePhoto);

  const readFormValues = () => {
    // Bila elemen form tidak ada (mis. doSave dipanggil dari mode pratinjau),
    // pakai nilai terakhir di st.data — kunci st.data memakai nama kolom API.
    const g = (k) => {
      const el = $('#pf-' + k);
      return el ? el.value.trim() : (st.data[PF_KEY[k] || k] || '');
    };
    return {
      full_name: g('fullname'), gelar: g('gelar'), nik: g('nik'),
      tempat_lahir: g('tempat'), tanggal_lahir: g('lahir'),
      jenis_kelamin: g('jk'), agama: g('agama'), status_perkawinan: g('kawin'),
      alamat: g('alamat'), no_hp: g('hp'), email: g('email'),
      pendidikan_terakhir: g('edu'), institusi: g('institusi'),
      program_studi: g('prodi'), tahun_lulus: g('lulus'), ipk: g('ipk'),
      jenis_tenaga: g('jenis'), profesi: g('profesi'),
      nomor_str: g('str'), str_berlaku: g('strberlaku'),
      pengalaman_kerja: g('pengalaman'), pelatihan_sertifikasi: g('pelatihan'),
      kompetensi: g('kompetensi'), no_registrasi: g('noreg'),
      kode_formasi: g('kode'), nama_formasi: g('formasi'), info_tambahan: g('tambahan'),
    };
  };

  const selOpts = (opts, val) =>
    '<option value="">— Pilih —</option>' +
    opts.map(o => '<option' + (val === o ? ' selected' : '') + '>' + esc(o) + '</option>').join('');

  // Pemetaan id field form → kunci kolom di st.data (nama kolom API),
  // agar nilai form tetap tampil saat form dirender ulang (mis. setelah
  // memilih foto).
  const PF_KEY = {
    fullname: 'full_name', tempat: 'tempat_lahir', lahir: 'tanggal_lahir',
    jk: 'jenis_kelamin', kawin: 'status_perkawinan', hp: 'no_hp',
    edu: 'pendidikan_terakhir', prodi: 'program_studi', lulus: 'tahun_lulus',
    jenis: 'jenis_tenaga', str: 'nomor_str', strberlaku: 'str_berlaku',
    pengalaman: 'pengalaman_kerja', pelatihan: 'pelatihan_sertifikasi',
    noreg: 'no_registrasi', kode: 'kode_formasi', formasi: 'nama_formasi',
    tambahan: 'info_tambahan',
  };

  const fieldHTML = (key, label, opts = {}) => {
    const id = 'pf-' + key;
    const val = st.data[PF_KEY[key] || key] || '';
    let ctrl;
    if (opts.options) {
      ctrl = '<select id="' + id + '">' + selOpts(opts.options, val) + '</select>';
    } else if (opts.type === 'textarea') {
      ctrl = '<textarea id="' + id + '" rows="' + (opts.rows || 2) + '" placeholder="' + esc(opts.ph || '') + '">' + esc(val) + '</textarea>';
    } else {
      ctrl = '<input id="' + id + '" type="' + (opts.type || 'text') + '" value="' + esc(val) +
        '" placeholder="' + esc(opts.ph || '') + '"' + (opts.max ? ' maxlength="' + opts.max + '"' : '') + '>';
    }
    return '<div class="field' + (opts.full ? ' field-full' : '') + '">' +
      '<label for="' + id + '">' + label + (opts.req ? ' <span class="req">*</span>' : '') + '</label>' +
      ctrl +
      (opts.hint ? '<p class="hint">' + opts.hint + '</p>' : '') +
      '<p class="err" id="err-' + id + '"></p>' +
      '</div>';
  };

  const photoBlockHTML = () => {
    const src = effectivePhoto();
    return '<div class="pform-photo">' +
      '<div class="pform-photo-box">' +
        '<div class="prof-ph">' + icon('user', 30) + '<span>Belum ada foto</span></div>' +
        (src ? '<img src="' + esc(src) + '" alt="Foto pelamar" onerror="this.remove()">' : '') +
      '</div>' +
      '<div class="pform-photo-side">' +
        '<p class="photo-title">Foto Pasfoto Pelamar</p>' +
        '<div class="pform-photo-btns">' +
          '<label class="btn btn-outline btn-sm photo-btn">' + icon('camera', 15) + ' ' +
            (src ? 'Ganti Foto' : 'Unggah Foto') +
            '<input type="file" id="pf-photo-file" accept="image/*">' +
          '</label>' +
          (src ? '<button type="button" class="btn btn-danger btn-sm" id="pf-photo-del">' + icon('trash', 14) + ' Hapus Foto</button>' : '') +
        '</div>' +
        '<p class="hint">Rasio pasfoto 4×6 cm (2:3). Foto otomatis dipotong &amp; dikompresi dengan posisi ' +
        'wajah menghadap atas, lalu tersimpan di database dan tetap tampil setelah logout/login atau refresh. ' +
        'Format JPG/PNG, maksimal 2 MB.</p>' +
        '<p class="err" id="err-pf-photo"></p>' +
      '</div>' +
    '</div>';
  };

  const applicantBlockHTML = () => {
    if (st.editing) {
      return '<div class="field field-full"><label>Akun Pelamar (data pendaftaran)</label>' +
        '<input type="text" value="' +
        esc((st.editing.applicant_name || '') + ' (@' + (st.editing.applicant_username || '') + ')') + '" disabled>' +
        '<p class="hint">Profil terhubung dengan akun pelamar di atas (terkunci agar data profil dan data ' +
        'wawancara tetap sinkron). Unit penempatan dikelola melalui menu "Distribusi Pelamar": ' +
        (st.editing.unit_name
          ? 'saat ini di <b>' + esc(st.editing.unit_name) + '</b>.'
          : 'saat ini <b>belum ditempatkan</b>.') + '</p></div>';
    }
    return '<div class="field field-full"><label for="pf-applicant">Akun Pelamar (data pendaftaran) <span class="req">*</span></label>' +
      '<select id="pf-applicant">' +
        '<option value="">— Pilih akun pelamar —</option>' +
        candidates.map(u =>
          '<option value="' + esc(u.id) + '"' + (st.applicant_id === u.id ? ' selected' : '') + '>' +
          esc(u.name + ' (@' + u.username + ')') + '</option>').join('') +
      '</select>' +
      '<p class="hint">Hanya akun peserta yang belum memiliki profil. Profil otomatis terhubung dengan ' +
      'data pendaftaran &amp; modul wawancara pelamar tersebut (tidak ada daftar terpisah). ' +
      'Unit penempatan diatur setelahnya melalui menu "Distribusi Pelamar".</p>' +
      '<p class="err" id="err-pf-applicant"></p></div>';
  };

  const formBodyHTML = () =>
    photoBlockHTML() +
    applicantBlockHTML() +
    '<div class="pm-sec"><h4 class="pm-sec-title">A. Identitas dan Biodata</h4>' +
      '<div class="form-grid">' +
        fieldHTML('fullname', 'Nama Lengkap', { req: true, max: 150, ph: 'Nama lengkap sesuai identitas' }) +
        fieldHTML('gelar', 'Gelar Akademik/Profesi', { max: 100, ph: 'mis. S.Ked, M.Kes, S.Kep' }) +
        fieldHTML('nik', 'NIK', { max: 16, ph: '16 digit sesuai KTP' }) +
        fieldHTML('tempat', 'Tempat Lahir', { max: 100, ph: 'mis. Kotabaru' }) +
        fieldHTML('lahir', 'Tanggal Lahir', { type: 'date' }) +
        fieldHTML('jk', 'Jenis Kelamin', { options: JENIS_KELAMIN_OPTS }) +
        fieldHTML('agama', 'Agama', { options: AGAMA_OPTS }) +
        fieldHTML('kawin', 'Status Perkawinan', { options: STATUS_KAWIN_OPTS }) +
        fieldHTML('alamat', 'Alamat Lengkap', { type: 'textarea', rows: 2, full: true, ph: 'Alamat tempat tinggal' }) +
        fieldHTML('hp', 'No. HP / WhatsApp', { type: 'tel', max: 30, ph: '08xxxxxxxxxx' }) +
        fieldHTML('email', 'Email', { type: 'email', max: 150, ph: 'nama@email.com' }) +
      '</div></div>' +
    '<div class="pm-sec"><h4 class="pm-sec-title">B. Pendidikan</h4>' +
      '<div class="form-grid">' +
        fieldHTML('edu', 'Pendidikan Terakhir', { options: PENDIDIKAN_OPTS }) +
        fieldHTML('institusi', 'Nama Institusi Pendidikan', { max: 150, ph: 'mis. Poltekkes Kemenkes' }) +
        fieldHTML('prodi', 'Program Studi', { max: 120, ph: 'mis. Keperawatan' }) +
        fieldHTML('lulus', 'Tahun Lulus', { max: 4, ph: 'mis. 2023' }) +
        fieldHTML('ipk', 'IPK', { max: 6, ph: 'mis. 3.75' }) +
      '</div></div>' +
    '<div class="pm-sec"><h4 class="pm-sec-title">C. Informasi Profesi</h4>' +
      '<div class="form-grid">' +
        fieldHTML('jenis', 'Jenis Tenaga Medis/Kesehatan', { options: JENIS_TENAGA_OPTS }) +
        fieldHTML('profesi', 'Profesi dan Jabatan', { max: 150, ph: 'mis. Perawat — Kepala Ruang' }) +
        fieldHTML('str', 'Nomor STR', { max: 60, ph: 'mis. 1234567890123456' }) +
        fieldHTML('strberlaku', 'Masa Berlaku STR', { max: 60, ph: 'mis. s.d. 12 Mei 2027 (jika tersedia)' }) +
        fieldHTML('pengalaman', 'Pengalaman Kerja', { type: 'textarea', rows: 3, full: true, ph: 'Riwayat pengalaman kerja' }) +
        fieldHTML('pelatihan', 'Riwayat Pelatihan & Sertifikasi', { type: 'textarea', rows: 3, full: true, ph: 'Pelatihan, diklat, sertifikat kompetensi' }) +
        fieldHTML('kompetensi', 'Kompetensi / Keahlian', { type: 'textarea', rows: 2, full: true, ph: 'Keahlian utama' }) +
      '</div></div>' +
    '<div class="pm-sec"><h4 class="pm-sec-title">D. Pendaftaran dan Penempatan</h4>' +
      '<div class="form-grid">' +
        fieldHTML('noreg', 'Nomor Registrasi Pelamar', { max: 60, ph: 'jika tersedia' }) +
        fieldHTML('kode', 'Kode Formasi', { max: 60, ph: 'mis. F-01/Nakes' }) +
        fieldHTML('formasi', 'Nama Formasi yang Dilamar', { max: 150, full: true, ph: 'mis. Perawat Pelaksana RSUD ...' }) +
        fieldHTML('tambahan', 'Informasi Tambahan', { type: 'textarea', rows: 2, full: true, ph: 'Data pelamar lain yang diinput Superadmin' }) +
      '</div></div>';

  const validate = (d) => {
    const errs = {};
    if (!st.editing && !st.applicant_id) errs.applicant = 'Pilih akun pelamar (data pendaftaran).';
    errs.fullname = !d.full_name ? 'Nama lengkap wajib diisi.'
      : (d.full_name.length < 3 ? 'Nama minimal 3 karakter.' : '');
    errs.nik = d.nik && !/^\d{16}$/.test(d.nik) ? 'NIK harus 16 digit angka.' : '';
    errs.email = d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email) ? 'Format email tidak valid.' : '';
    errs.hp = d.no_hp && (d.no_hp.match(/\d/g) || []).length < 8 ? 'No. HP minimal 8 digit angka.' : '';
    errs.lulus = d.tahun_lulus && !/^\d{4}$/.test(d.tahun_lulus) ? 'Tahun lulus harus 4 digit angka.' : '';
    const ipkN = d.ipk ? Number(d.ipk.replace(',', '.')) : NaN;
    errs.ipk = d.ipk && (Number.isNaN(ipkN) || ipkN < 0 || ipkN > 4)
      ? 'IPK harus angka 0–4 (mis. 3.75).' : '';
    if (!Number.isNaN(ipkN) && d.ipk) st.data.ipk = String(ipkN);
    return errs;
  };

  const showErrors = (errs) => {
    const map = { applicant: 'err-pf-applicant', fullname: 'err-pf-fullname', nik: 'err-pf-nik',
      email: 'err-pf-email', hp: 'err-pf-hp', lulus: 'err-pf-lulus', ipk: 'err-pf-ipk' };
    let bad = false;
    Object.entries(map).forEach(([k, id]) => {
      const el = $('#' + id);
      if (el) el.textContent = errs[k] || '';
      if (errs[k]) bad = true;
    });
    return bad;
  };

  const renderForm = () => {
    st.mode = 'form';
    openModal({
      title: st.editing ? 'Edit Profil Pelamar' : 'Tambah Profil Pelamar',
      wide: true,
      cls: 'profile-modal',
      body: formBodyHTML(),
      footer:
        '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
        '<button type="button" class="btn btn-outline" id="pf-preview">' + icon('eye', 15) + ' Pratinjau Profil</button>' +
        '<button type="button" class="btn btn-primary" id="pf-save">' + icon('check', 16) + ' Simpan Profil</button>',
    });
    bindForm();
  };

  const renderPreview = () => {
    st.mode = 'preview';
    const chosen = st.editing ? st.editing : users.find(u => u.id === st.applicant_id);
    const prevObj = Object.assign({}, st.editing || {}, st.data, {
      applicant_id: st.editing ? st.editing.applicant_id : st.applicant_id,
      applicant_name: st.editing ? st.editing.applicant_name : (chosen ? chosen.name : st.data.full_name),
      applicant_username: st.editing ? st.editing.applicant_username : (chosen ? chosen.username : ''),
      photo: effectivePhoto(),
      account_photo: null,
      unit_id: st.editing ? st.editing.unit_id : null,
      unit_name: st.editing ? st.editing.unit_name : null,
    });
    openModal({
      title: 'Pratinjau Profil Pelamar',
      wide: true,
      cls: 'profile-modal',
      body: profileDetailBody(prevObj) +
        '<p class="hint" style="margin-top:10px">' + icon('eye', 13) +
        ' Ini tampilan profil sebelum disimpan. Klik "Kembali ke Form" untuk mengubah, atau "Simpan Profil" untuk menyimpan.</p>',
      footer:
        '<button type="button" class="btn btn-ghost" id="pf-back">Kembali ke Form</button>' +
        '<button type="button" class="btn btn-primary" id="pf-save">' + icon('check', 16) + ' Simpan Profil</button>',
    });
    $('#pf-back').addEventListener('click', () => renderForm());
    $('#pf-save').addEventListener('click', doSave);
  };

  const doSave = async () => {
    st.data = Object.assign(st.data, readFormValues());
    const errs = validate(st.data);
    if (showErrors(errs)) {
      if (st.mode !== 'form') renderForm();
      toast('Periksa kembali isian yang ditandai merah.', 'error');
      return;
    }
    try {
      await API.saveApplicantProfile({
        applicant_id: st.editing ? st.editing.applicant_id : st.applicant_id,
        photo: effectivePhoto(),
        ...st.data,
      });
    } catch (err) {
      toast(err.message || 'Gagal menyimpan profil.', 'error');
      return;
    }
    closeModal();
    toast(st.editing ? 'Profil pelamar berhasil diperbarui.' : 'Profil pelamar berhasil ditambahkan.', 'success');
    renderView();
  };

  function bindForm() {
    $('#pf-preview').addEventListener('click', () => {
      st.data = Object.assign(st.data, readFormValues());
      const errs = validate(st.data);
      if (errs.applicant || errs.fullname) {
        showErrors(errs);
        toast('Lengkapi akun pelamar & nama lengkap sebelum pratinjau.', 'error');
        return;
      }
      renderPreview();
    });
    $('#pf-save').addEventListener('click', doSave);

    const fileInput = $('#pf-photo-file');
    if (fileInput) {
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const errEl = $('#err-pf-photo');
        errEl.textContent = '';
        if (!file.type || !file.type.startsWith('image/')) {
          errEl.textContent = 'File harus berupa gambar (JPG/PNG).';
          e.target.value = '';
          return;
        }
        if (file.size > PHOTO_MAX) {
          errEl.textContent = 'Ukuran file maksimal 2 MB.';
          e.target.value = '';
          return;
        }
        try {
          st.data = Object.assign(st.data, readFormValues());
          st.photoPicked = await cropProfilePhoto(file);
          st.photoRemoved = false;
          toast('Foto pasfoto siap. Klik "Simpan Profil" untuk menyimpan.', 'info');
          renderForm();
        } catch (err) {
          errEl.textContent = 'Gagal membaca gambar. Coba file lain.';
        }
      });
    }
    const delBtn = $('#pf-photo-del');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        st.data = Object.assign(st.data, readFormValues());
        st.photoPicked = null;
        st.photoRemoved = true;
        toast('Foto dihapus dari pratinjau. Klik "Simpan Profil" untuk menerapkan.', 'info');
        renderForm();
      });
    }
    const appSel = $('#pf-applicant');
    if (appSel) {
      appSel.addEventListener('change', (e) => {
        st.applicant_id = e.target.value;
        $('#err-pf-applicant').textContent = '';
        // Isi nama & email otomatis dari data pendaftaran (bisa diubah Superadmin)
        const u = users.find(x => x.id === st.applicant_id);
        if (u) {
          const nameEl = $('#pf-fullname');
          const emailEl = $('#pf-email');
          if (nameEl && !nameEl.value.trim()) nameEl.value = u.name;
          if (emailEl && !emailEl.value.trim()) emailEl.value = u.email || '';
        }
      });
    }
  }

  renderForm();
}

/* Konfirmasi hapus profil (Superadmin) — hanya baris profil yang terhapus,
   akun pelamar dan data wawancara tetap aman. */
async function confirmDeleteProfile(applicantId) {
  let p;
  try {
    p = await API.getApplicantProfile(applicantId);
  } catch (err) {
    toast(err.message || 'Akses ditolak.', 'error');
    return;
  }
  if (!p) return;
  confirmDialog({
    title: 'Hapus Profil Pelamar',
    message: 'Yakin menghapus profil <b>' + esc(p.full_name || p.applicant_name || '') + '</b> (@' +
      esc(p.applicant_username || '') + ')?<br><br>Hanya data profil yang terhapus — akun pelamar, ' +
      'penugasan soal, dan hasil wawancara tetap aman di modul wawancara.',
    okLabel: 'Hapus',
    onOk: async () => {
      try {
        await API.deleteApplicantProfile(applicantId);
        toast('Profil pelamar dihapus.', 'success');
        renderView();
      } catch (err) {
        toast(err.message || 'Gagal menghapus profil.', 'error');
      }
    },
  });
}

/* ---------- Data Peserta (Superadmin) ---------- */

async function adminPeserta(c, title) {
  const [users, assignments, results] = await Promise.all([
    API.listUsers(), API.listAssignments(), API.listResults(),
  ]);
  const peserta = users.filter(u => u.role === 'peserta');

  if (!peserta.length) {
    c.innerHTML = pageHead(title) + emptyState('users', 'Belum ada peserta',
      'Tambahkan akun peserta melalui menu "Kelola Pengguna".');
    return;
  }

  const cards = peserta.map(p => {
    const asg = assignments.find(a => a.participant_id === p.id);
    const res = results.find(r => r.participant_id === p.id);
    return '<div class="p-card">' +
      '<div class="p-card-head">' + avatarHTML(p, 64) +
        '<div><div class="cu-name">' + esc(p.name) + '</div>' +
        '<div class="cu-sub">@' + esc(p.username) + '</div></div></div>' +
      '<div class="p-card-body">' +
        '<div class="row"><span class="k">Email</span><span class="v">' + (p.email ? esc(p.email) : '—') + '</span></div>' +
        '<div class="row"><span class="k">Telepon</span><span class="v">' + (p.phone ? esc(p.phone) : '—') + '</span></div>' +
        '<div class="row"><span class="k">Pendidikan</span><span class="v">' + (p.education ? esc(p.education) : '—') + '</span></div>' +
        '<div class="row"><span class="k">Alamat</span><span class="v">' + (p.address ? esc(p.address) : '—') + '</span></div>' +
        '<div class="row"><span class="k">Biodata</span><span class="v">' +
          (p.biodata_completed ? '<span class="badge badge-green">Lengkap</span>' : '<span class="badge badge-orange">Belum Lengkap</span>') + '</span></div>' +
      '</div>' +
      '<div class="p-card-foot">' +
        '<span class="chip">' + (asg ? asg.question_ids.length : 0) + ' soal ditugaskan</span>' +
        (res ? statusBadge(res.status) + '<span class="chip">Nilai ' + (res.total != null ? res.total : '—') + '</span>'
             : '<span class="badge badge-gray">Belum dinilai</span>') +
      '</div>' +
    '</div>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="card"><p class="muted small">Menampilkan seluruh akun peserta beserta biodata dan foto profil. ' +
    'Foto tampil persis seperti yang diunggah peserta (otomatis dikompresi saat diunggah).</p></div>' +
    '<div class="grid-cards">' + cards + '</div>';
}

/* ---------- Hasil Wawancara (Superadmin) ---------- */

async function adminResults(c, title) {
  const [users, assignments, questions, results] = await Promise.all([
    API.listUsers(), API.listAssignments(), API.listQuestions(), API.listResults(),
  ]);
  const q = ($('#r-search') ? $('#r-search').value.trim().toLowerCase() : '');
  const statusFilter = ($('#r-status') ? $('#r-status').value : 'all');

  const filtered = results
    .filter(r => statusFilter === 'all' || r.status === statusFilter)
    .filter(r => {
      if (!q) return true;
      const p = users.find(u => u.id === r.participant_id);
      const w = users.find(u => u.id === r.interviewer_id);
      return (p && p.name.toLowerCase().includes(q)) || (w && w.name.toLowerCase().includes(q));
    })
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));

  const rows = filtered.map(r => {
    const p = users.find(u => u.id === r.participant_id);
    const w = users.find(u => u.id === r.interviewer_id);
    const nScored = Object.values(r.scores || {}).filter(v => typeof v === 'number').length;
    return '<tr>' +
      '<td><div class="cell-user">' + (p ? avatarHTML(p, 32) : '') + '<div>' +
        '<div class="cu-name">' + (p ? esc(p.name) : '<i class="muted">terhapus</i>') + '</div>' +
        (p ? '<div class="cu-sub">@' + esc(p.username) + '</div>' : '') + '</div></div></td>' +
      '<td>' + (w ? esc(w.name) : '<i class="muted">terhapus</i>') + '</td>' +
      '<td>' + nScored + ' soal</td>' +
      '<td class="td-num">' + (r.total != null ? r.total : '—') + '</td>' +
      '<td>' + statusBadge(r.status) + '</td>' +
      '<td>' + fmtDate(r.updated_at) + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-rview="' + r.id + '">' + icon('eye', 14) + ' Detail</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-rdel="' + r.id + '">' + icon('trash', 14) + '</button>' +
      '</div></td>' +
    '</tr>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="r-search" class="input search-input" placeholder="Cari peserta / pewawancara..." value="' + esc(q) + '">' +
        '</div>' +
        '<select id="r-status" class="input select-filter">' +
          '<option value="all"' + (statusFilter === 'all' ? ' selected' : '') + '>Semua Status</option>' +
          '<option value="menunggu"' + (statusFilter === 'menunggu' ? ' selected' : '') + '>Menunggu Penilaian</option>' +
          '<option value="lulus"' + (statusFilter === 'lulus' ? ' selected' : '') + '>Lulus</option>' +
          '<option value="tidak_lulus"' + (statusFilter === 'tidak_lulus' ? ' selected' : '') + '>Tidak Lulus</option>' +
        '</select>' +
      '</div>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Peserta</th><th>Pewawancara</th><th>Penilaian</th><th class="th-num">Total</th><th>Status</th><th>Diperbarui</th><th style="width:180px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('clipboard', 'Belum ada hasil',
          'Hasil wawancara dibuat oleh pewawancara melalui menu "Hasil Uji".')) +
    '</div>';

  $('#r-search').addEventListener('input', () => renderView());
  $('#r-status').addEventListener('change', () => renderView());
  $$('button[data-rview]', c).forEach(b =>
    b.addEventListener('click', () => openResultDetail(b.dataset.rview)));
  $$('button[data-rdel]', c).forEach(b =>
    b.addEventListener('click', () => confirmDeleteResult(b.dataset.rdel)));
}

async function openResultDetail(resultId) {
  const [users, assignments, questions, results] = await Promise.all([
    API.listUsers(), API.listAssignments(), API.listQuestions(), API.listResults(),
  ]);
  const r = results.find(x => x.id === resultId);
  if (!r) return;
  const p = users.find(u => u.id === r.participant_id);
  const w = users.find(u => u.id === r.interviewer_id);
  const asg = assignments.find(a => a.participant_id === r.participant_id);
  const ids = (asg && asg.question_ids.length) ? asg.question_ids : Object.keys(r.scores || {});

  const rows = ids.map((qid, i) => {
    const q = questions.find(x => x.id === qid);
    const v = r.scores ? r.scores[qid] : undefined;
    return '<tr><td>' + (i + 1) + '</td><td>' + (q ? esc(q.text) : '<i class="muted">(terhapus)</i>') + '</td>' +
      '<td class="td-num">' + (typeof v === 'number' ? v : '-') + '</td></tr>';
  }).join('');

  openModal({
    title: 'Detail Hasil Wawancara',
    wide: true,
    body:
      '<div class="detail-meta">' +
        '<p><span>Peserta:</span> ' + (p ? esc(p.name) + ' (@' + esc(p.username) + ')' : '—') + '</p>' +
        '<p><span>Pewawancara:</span> ' + (w ? esc(w.name) : '—') + '</p>' +
        '<p><span>Status:</span> ' + statusBadge(r.status) + '</p>' +
        '<p><span>Total Nilai:</span> <b>' + (r.total != null ? r.total : '—') + '</b> (rata-rata skala 0–100)</p>' +
        '<p><span>Diperbarui:</span> ' + fmtDate(r.updated_at) + '</p>' +
      '</div>' +
      '<div class="table-wrap" style="margin-top:14px"><table class="table">' +
      '<thead><tr><th style="width:44px">No</th><th>Pertanyaan</th><th class="th-num" style="width:90px">Nilai</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div style="margin-top:14px"><h4 class="card-title">Catatan</h4>' +
      '<p class="small">' + (r.notes ? esc(r.notes) : '<i class="muted">Tidak ada catatan.</i>') + '</p></div>',
    footer: '<button type="button" class="btn btn-primary" data-close>Tutup</button>',
  });
}

async function confirmDeleteResult(id) {
  const results = await API.listResults();
  const users = await API.listUsers();
  const r = results.find(x => x.id === id);
  if (!r) return;
  const p = users.find(u => u.id === r.participant_id);
  confirmDialog({
    title: 'Hapus Hasil',
    message: 'Yakin menghapus hasil wawancara peserta <b>' + (p ? esc(p.name) : '?') + '</b>?' +
      '<br><br>Data nilai dan catatan akan hilang permanen dan peserta tidak lagi melihat hasil.',
    okLabel: 'Hapus',
    onOk: async () => {
      await API.deleteResult(id);
      toast('Hasil wawancara dihapus.', 'success');
      renderView();
    },
  });
}

/* ---------- Ekspor Data (khusus Superadmin) ---------- */

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function toCSV(headers, rows) {
  const cell = (v) => {
    const s = String(v == null ? '' : v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '\uFEFF' +
    [headers.map(cell).join(','), ...rows.map(r => r.map(cell).join(','))].join('\r\n');
}

async function adminExport(c, title) {
  const stamp = new Date().toISOString().slice(0, 10);

  c.innerHTML = pageHead(title) +
    '<div class="card"><h2 class="card-title">Unduh Data Aplikasi</h2>' +
    '<p class="muted small">Fitur unduh hanya tersedia untuk Superadmin. Data diambil dari penyimpanan lokal aplikasi; ' +
    'setelah migrasi ke Neon, ekspor dilakukan dari REST API dengan fungsi yang sama.</p></div>' +
    '<div class="grid-export">' +
      '<div class="card export-card"><h2 class="card-title">' + icon('download', 16) + ' Backup JSON</h2>' +
        '<p class="muted small">Seluruh tabel (users, questions, assignments, results) dalam satu file JSON — cocok untuk backup atau import ke database.</p>' +
        '<button type="button" class="btn btn-primary btn-sm" id="exp-json">Unduh testint-backup.json</button></div>' +
      '<div class="card export-card"><h2 class="card-title">' + icon('users', 16) + ' CSV Pengguna</h2>' +
        '<p class="muted small">Seluruh akun: nama, username, role, email, status biodata.</p>' +
        '<button type="button" class="btn btn-outline btn-sm" id="exp-users">Unduh users.csv</button></div>' +
      '<div class="card export-card"><h2 class="card-title">' + icon('list', 16) + ' CSV Pertanyaan</h2>' +
        '<p class="muted small">Master list pertanyaan beserta kategorinya.</p>' +
        '<button type="button" class="btn btn-outline btn-sm" id="exp-questions">Unduh questions.csv</button></div>' +
      '<div class="card export-card"><h2 class="card-title">' + icon('clipboard', 16) + ' CSV Hasil Wawancara</h2>' +
        '<p class="muted small">Nilai per pertanyaan, total, status, dan catatan setiap peserta.</p>' +
        '<button type="button" class="btn btn-outline btn-sm" id="exp-results">Unduh results.csv</button></div>' +
    '</div>';

  $('#exp-json').addEventListener('click', async () => {
    const data = {
      exported_at: nowISO(),
      users: await API.listUsers(),
      questions: await API.listQuestions(),
      assignments: await API.listAssignments(),
      results: await API.listResults(),
    };
    downloadFile('testint-backup-' + stamp + '.json', JSON.stringify(data, null, 2), 'application/json');
    toast('Backup JSON diunduh.', 'success');
  });

  $('#exp-users').addEventListener('click', async () => {
    const users = await API.listUsers();
    const csv = toCSV(
      ['id', 'name', 'username', 'role', 'email', 'phone', 'education', 'biodata_completed', 'created_at'],
      users.map(u => [u.id, u.name, u.username, u.role, u.email, u.phone, u.education, u.biodata_completed, u.created_at]));
    downloadFile('testint-users-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    toast('CSV pengguna diunduh.', 'success');
  });

  $('#exp-questions').addEventListener('click', async () => {
    const questions = await API.listQuestions();
    const csv = toCSV(
      ['id', 'text', 'category', 'created_at'],
      questions.map(q => [q.id, q.text, q.category, q.created_at]));
    downloadFile('testint-questions-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    toast('CSV pertanyaan diunduh.', 'success');
  });

  $('#exp-results').addEventListener('click', async () => {
    const [users, questions, assignments, results] = await Promise.all([
      API.listUsers(), API.listQuestions(), API.listAssignments(), API.listResults(),
    ]);
    const csv = toCSV(
      ['peserta', 'username', 'pewawancara', 'jumlah_soal_dinilai', 'total', 'status', 'catatan', 'diperbarui', 'detail_nilai'],
      results.map(r => {
        const p = users.find(u => u.id === r.participant_id);
        const w = users.find(u => u.id === r.interviewer_id);
        const asg = assignments.find(a => a.participant_id === r.participant_id);
        const ids = (asg && asg.question_ids.length) ? asg.question_ids : Object.keys(r.scores || {});
        const detail = ids.map((qid, i) => {
          const q = questions.find(x => x.id === qid);
          const v = r.scores ? r.scores[qid] : null;
          return (i + 1) + '. ' + (q ? q.text : '(terhapus)') + ' = ' + (typeof v === 'number' ? v : '-');
        }).join(' | ');
        const nScored = Object.values(r.scores || {}).filter(v => typeof v === 'number').length;
        return [
          p ? p.name : '(terhapus)',
          p ? p.username : '',
          w ? w.name : '(terhapus)',
          nScored,
          r.total != null ? r.total : '',
          STATUS_LABEL[r.status] || r.status,
          r.notes || '',
          r.updated_at,
          detail,
        ];
      }));
    downloadFile('testint-results-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    toast('CSV hasil wawancara diunduh.', 'success');
  });
}

/* ============================== MODAL, KONFIRMASI & TOAST ============================== */

/* ============================== PANEL WAWANCARA (Superadmin) ==============================
   Penugasan maksimal 3 pewawancara per pelamar. Batas dijaga pula oleh trigger
   database trg_panel_max3 (level database, bukan hanya UI). */

function panelMemberChip(m, removable) {
  const st = m.session_status; // null=belum, draft, final
  const cls = st === 'final' ? 'pm-final' : (st === 'draft' ? 'pm-draft' : 'pm-empty');
  const label = st === 'final' ? 'Final' : (st === 'draft' ? 'Draft' : 'Belum mulai');
  return '<span class="panel-member ' + cls + '">' +
    '<span class="dot"></span>' +
    '<span class="pm-name">' + esc(m.examiner_name || '?') + '</span>' +
    '<span class="pm-val">' + (m.session_total != null ? esc(String(m.session_total)) : label) + '</span>' +
    (removable
      ? '<button type="button" class="chip-btn" title="Keluarkan dari panel" data-pm-del="' + m.examiner_id + '">' + icon('x', 12) + '</button>'
      : '') +
    '</span>';
}

async function adminPanel(c, title) {
  const [rekap, users] = await Promise.all([API.listRekap(), API.listUsers()]);
  const examiners = users.filter(u => u.role === 'pewawancara');

  const unitF = ($('#pn-unit') ? $('#pn-unit').value : 'all');
  const q = ($('#pn-search') ? $('#pn-search').value.trim().toLowerCase() : '');
  const units = await API.listUnits();

  const dijadwalkan = rekap.filter(r => r.n_panel > 0);
  const lengkap = dijadwalkan.filter(r => r.complete);
  const belum = dijadwalkan.filter(r => !r.complete);

  const filtered = rekap
    .filter(r => unitF === 'all' || r.unit_id === unitF)
    .filter(r => !q || r.applicant_name.toLowerCase().includes(q) || r.applicant_username.toLowerCase().includes(q));

  const rows = filtered.map(r =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(r, 36) + '<div>' +
        '<div class="cu-name">' + esc(r.applicant_name) + '</div>' +
        '<div class="cu-sub">@' + esc(r.applicant_username) + '</div></div></div></td>' +
      '<td><span class="chip">' + esc(r.unit_name || 'Belum ditempatkan') + '</span></td>' +
      '<td>' + (r.profesi ? '<span class="badge badge-blue">' + esc(r.profesi) + '</span>' : '<span class="muted">—</span>') +
        (r.nama_formasi ? '<div class="cu-sub">' + esc(r.nama_formasi) + '</div>' : '') + '</td>' +
      '<td><div class="panel-chips">' +
        (r.panel.length
          ? r.panel.map(m => panelMemberChip(m, true)).join('')
          : '<span class="muted small">Belum ada pewawancara</span>') +
      '</div></td>' +
      '<td>' + (r.n_panel
        ? '<span class="badge ' + (r.complete ? 'badge-green' : 'badge-orange') + '">' + r.n_final + '/' + r.n_panel + ' final</span>'
        : '<span class="badge badge-gray">0/3</span>') + '</td>' +
      '<td><button type="button" class="btn btn-primary btn-sm" data-panel="' + r.applicant_id + '">' +
        icon('edit', 13) + ' Atur Panel</button></td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title) +
    '<div class="grid-stats">' +
      statCard('users', 'si-blue', dijadwalkan.length, 'Pelamar Dijadwalkan') +
      statCard('check', 'si-green', lengkap.length, 'Panel Lengkap') +
      statCard('clock', 'si-orange', belum.length, 'Belum Lengkap') +
      statCard('unit', 'si-navy', examiners.length, 'Akun Pewawancara') +
    '</div>' +
    '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="pn-search" class="input search-input" placeholder="Cari nama pelamar..." value="' + esc(q) + '">' +
        '</div>' +
        '<select id="pn-unit" class="input select-filter">' +
          '<option value="all">Semua Unit</option>' +
          units.map(u => '<option value="' + u.id + '"' + (unitF === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') +
        '</select>' +
        '<span class="badge badge-navy">' + filtered.length + ' pelamar</span>' +
      '</div>' +
      '<p class="muted small">Tetapkan <b>maksimal 3 pewawancara</b> untuk setiap pelamar. Ketiganya menilai secara ' +
      '<b>independen dan rahasia</b>; total dan rata-rata dihitung otomatis setelah ketiganya final. ' +
      'Anggota panel yang sudah FINAL tidak dapat dikeluarkan sebelum penilaiannya dibuka kembali.</p>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Pelamar</th><th>Unit Formasi</th><th>Profesi / Formasi</th><th>Panel Pewawancara</th>' +
      '<th style="width:110px">Progres</th><th style="width:160px">Aksi</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
    '</div>';

  $$('#pn-search, #pn-unit', c).forEach(el => {
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => renderView());
  });
  $$('button[data-panel]', c).forEach(b =>
    b.addEventListener('click', () => openPanelModal(b.dataset.panel)));
  $$('button[data-pm-del]', c).forEach(b =>
    b.addEventListener('click', async () => {
      // Keluarkan langsung dari chip (dengan konfirmasi bila ada draft)
      const row = rekap.find(r => r.panel.some(m => m.examiner_id === b.dataset.pmDel));
      if (!row) return;
      const m = row.panel.find(x => x.examiner_id === b.dataset.pmDel);
      await confirmRemovePanelMember(row, m, [m.examiner_id]);
    }));
}

async function confirmRemovePanelMember(row, member, finalIds) {
  const drafts = row.panel.filter(m =>
    finalIds.includes(m.examiner_id) && m.session_status === 'draft');
  confirmDialog({
    title: 'Keluarkan dari Panel',
    message: 'Keluarkan <b>' + esc(member.examiner_name) + '</b> dari panel pelamar <b>' +
      esc(row.applicant_name) + '</b>?' +
      (drafts.length
        ? '<br><br><b>Perhatian:</b> draft penilaian (' + drafts.length + ') beserta nilainya akan terhapus.'
        : ''),
    okLabel: 'Keluarkan',
    onOk: async () => {
      try {
        const sisa = row.panel.filter(m => !finalIds.includes(m.examiner_id)).map(m => m.examiner_id);
        await API.savePanel(row.applicant_id, sisa);
        toast('Panel diperbarui.', 'success');
        renderView();
      } catch (err) { toast(err.message || 'Gagal memperbarui panel.', 'error'); }
    },
  });
}

async function openPanelModal(applicantId) {
  const [rekap, users, units] = await Promise.all([API.listRekap(), API.listUsers(), API.listUnits()]);
  const row = rekap.find(r => r.applicant_id === applicantId);
  if (!row) { toast('Pelamar tidak ditemukan.', 'error'); return; }
  const examiners = users.filter(u => u.role === 'pewawancara');
  const exInUnit = new Set();
  // Pewawancara dengan penugasan aktif pada unit pelamar ditandai
  try {
    const eua = await API.listExaminerAssignments();
    eua.filter(x => x.status === 'aktif' && x.unit_id === row.unit_id)
      .forEach(x => exInUnit.add(x.examiner_id));
  } catch (e) { /* abaikan */ }

  const slots = [0, 1, 2].map(i => {
    const cur = row.panel[i];
    const opts = examiners.map(u =>
      '<option value="' + u.id + '"' + (cur && cur.examiner_id === u.id ? ' selected' : '') + '>' +
      esc(u.name) + ' (@' + esc(u.username) + ')' +
      (exInUnit.has(u.id) ? ' ✓unit' : '') + '</option>').join('');
    return '<div class="field"><label>Pewawancara ' + (i + 1) + '</label>' +
      '<select class="input pn-slot"' + (cur ? ' data-current="' + cur.examiner_id + '"' : '') + '>' +
      '<option value="">— kosongkan —</option>' + opts + '</select>' +
      (cur
        ? '<p class="hint">Status penilaian: <b>' + (cur.session_status === 'final' ? 'FINAL (terkunci)' :
            cur.session_status === 'draft' ? 'draft — dihapus bila dikeluarkan' : 'belum mulai') + '</b></p>'
        : '<p class="hint">Kosong.</p>') +
      '</div>';
  }).join('');

  openModal({
    title: 'Panel Pewawancara — ' + row.applicant_name,
    wide: true,
    body:
      '<div class="detail-meta">' +
        '<p><span>Pelamar:</span> ' + esc(row.applicant_name) + ' (@' + esc(row.applicant_username) + ')</p>' +
        '<p><span>Unit:</span> ' + esc(row.unit_name || 'Belum ditempatkan') + '</p>' +
        '<p><span>Profesi/Formasi:</span> ' + esc(row.profesi || '—') + (row.nama_formasi ? ' · ' + esc(row.nama_formasi) : '') + '</p>' +
      '</div>' +
      '<p class="muted small">Tanda <b>✓unit</b> = pewawancara memiliki penugasan aktif pada unit pelamar ini ' +
      '(disarankan). Pewawancara hanya dapat menilai bila juga tergabung pada unit penugasan aktifnya.</p>' +
      slots,
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
      '<button type="button" class="btn btn-primary" id="pn-save">' + icon('check', 16) + ' Simpan Panel</button>',
  });

  $('#pn-save').addEventListener('click', async () => {
    const ids = $$('#modal-root .pn-slot').map(s => s.value).filter(Boolean);
    if (new Set(ids).size !== ids.length) {
      toast('Pilih pewawancara yang berbeda pada setiap slot (maksimal 3, tanpa duplikat).', 'error');
      return;
    }
    // Anggota lama yang dikeluarkan dan punya draft → konfirmasi dulu
    const removedDraft = row.panel.filter(m =>
      m.session_status === 'draft' && !ids.includes(m.examiner_id));
    const removedFinal = row.panel.filter(m =>
      m.session_status === 'final' && !ids.includes(m.examiner_id));
    if (removedFinal.length) {
      toast('Penilaian ' + esc(removedFinal[0].examiner_name) + ' masih FINAL — buka kembali lewat menu Rekapitulasi terlebih dahulu.', 'error');
      return;
    }
    const doSave = async () => {
      try {
        await API.savePanel(applicantId, ids);
        toast('Panel pewawancara tersimpan (' + ids.length + '/3).', 'success');
        closeModal();
        renderView();
      } catch (err) { toast(err.message || 'Gagal menyimpan panel.', 'error'); }
    };
    if (removedDraft.length) {
      confirmDialog({
        title: 'Hapus Draft Penilaian',
        message: 'Mengeluarkan pewawancara yang sudah memiliki <b>draft penilaian</b> akan menghapus draft ' +
          'beserta nilainya (' + removedDraft.map(m => esc(m.examiner_name)).join(', ') + '). Lanjutkan?',
        okLabel: 'Ya, Lanjutkan',
        onOk: doSave,
      });
    } else {
      doSave();
    }
  });
}

/* ============================== REKAPITULASI PENILAIAN (Superadmin) ==============================
   Rekap seluruh pelamar: nilai ketiga pewawancara secara terpisah, total,
   rata-rata, status Lengkap/Belum Lengkap, filter, ekspor Excel, cetak PDF. */

const rkStatusBadge = (r) => {
  if (!r.n_panel) return '<span class="badge badge-gray">Belum Ditugaskan</span>';
  return r.complete
    ? '<span class="badge badge-green">Lengkap</span>'
    : '<span class="badge badge-orange">Belum Lengkap</span>';
};

const rkMemberCell = (m) => {
  if (!m) return '<span class="muted">—</span>';
  const val = m.session_status === 'final' && m.session_total != null
    ? '<b>' + esc(String(m.session_total)) + '</b>'
    : '<span class="muted small">' + (m.session_status === 'draft' ? 'draft' : 'belum') + '</span>';
  return '<div class="rk-member">' + esc(m.examiner_name || '?') + '<div>' + val + '</div></div>';
};

async function adminRekap(c, title) {
  const [rekap, units] = await Promise.all([API.listRekap(), API.listUnits()]);
  const q = ($('#rk-search') ? $('#rk-search').value.trim().toLowerCase() : '');
  const unitF = ($('#rk-unit') ? $('#rk-unit').value : 'all');
  const profF = ($('#rk-prof') ? $('#rk-prof').value : 'all');
  const stF = ($('#rk-status') ? $('#rk-status').value : 'all');

  const profs = [...new Set(rekap.map(r => r.profesi).filter(Boolean))].sort();
  const dijadwalkan = rekap.filter(r => r.n_panel > 0);
  const lengkap = dijadwalkan.filter(r => r.complete);

  const filtered = rekap
    .filter(r => unitF === 'all' || r.unit_id === unitF)
    .filter(r => profF === 'all' || (profF === 'tanpa' ? !r.profesi : r.profesi === profF))
    .filter(r => stF === 'all' || (stF === 'lengkap' ? r.complete :
      stF === 'belum' ? (r.n_panel > 0 && !r.complete) : !r.n_panel))
    .filter(r => !q || r.applicant_name.toLowerCase().includes(q) ||
      r.applicant_username.toLowerCase().includes(q) ||
      (r.nama_formasi || '').toLowerCase().includes(q));

  const rows = filtered.map((r, i) =>
    '<tr>' +
      '<td>' + (i + 1) + '</td>' +
      '<td><div class="cell-user">' + avatarHTML(r, 32) + '<div>' +
        '<div class="cu-name">' + esc(r.applicant_name) + '</div>' +
        '<div class="cu-sub">@' + esc(r.applicant_username) + '</div></div></div></td>' +
      '<td>' + (r.nama_formasi ? esc(r.nama_formasi) : '<span class="muted">—</span>') +
        (r.kode_formasi ? '<div class="cu-sub">' + esc(r.kode_formasi) + '</div>' : '') + '</td>' +
      '<td><span class="chip">' + esc(r.unit_name || '—') + '</span></td>' +
      '<td>' + rkMemberCell(r.panel[0]) + '</td>' +
      '<td>' + rkMemberCell(r.panel[1]) + '</td>' +
      '<td>' + rkMemberCell(r.panel[2]) + '</td>' +
      '<td class="td-num">' + (r.total != null ? '<b>' + r.total + '</b>' : '—') + '</td>' +
      '<td class="td-num">' + (r.average != null ? '<b>' + r.average + '</b>' : '—') + '</td>' +
      '<td>' + rkStatusBadge(r) + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-rk="' + r.applicant_id + '">' + icon('eye', 13) + ' Detail</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-rk-print="' + r.applicant_id + '" title="Cetak hasil penilaian (PDF)">' + icon('download', 13) + '</button>' +
      '</div></td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title,
      '<div class="page-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" id="rk-print">' + icon('download', 15) + ' Cetak / PDF</button>' +
        '<button type="button" class="btn btn-primary btn-sm" id="rk-excel">' + icon('download', 15) + ' Ekspor Excel</button>' +
      '</div>') +
    '<div class="grid-stats">' +
      statCard('users', 'si-blue', dijadwalkan.length, 'Pelamar Dijadwalkan') +
      statCard('check', 'si-green', lengkap.length, '3 Penilaian Lengkap') +
      statCard('clock', 'si-orange', dijadwalkan.length - lengkap.length, 'Penilaian Belum Lengkap') +
      statCard('chart', 'si-navy', dijadwalkan.length ? rekap.filter(r => r.complete).length + '/' + dijadwalkan.length : '-', 'Rasio Lengkap') +
    '</div>' +
    '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="rk-search" class="input search-input" placeholder="Cari nama pelamar / formasi..." value="' + esc(q) + '">' +
        '</div>' +
        '<select id="rk-unit" class="input select-filter">' +
          '<option value="all">Semua Unit Penempatan</option>' +
          units.map(u => '<option value="' + u.id + '"' + (unitF === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') +
        '</select>' +
        '<select id="rk-prof" class="input select-filter">' +
          '<option value="all">Semua Profesi</option>' +
          '<option value="tanpa"' + (profF === 'tanpa' ? ' selected' : '') + '>Tanpa Profesi</option>' +
          profs.map(p => '<option value="' + esc(p) + '"' + (profF === p ? ' selected' : '') + '>' + esc(p) + '</option>').join('') +
        '</select>' +
        '<select id="rk-status" class="input select-filter">' +
          '<option value="all"' + (stF === 'all' ? ' selected' : '') + '>Semua Status</option>' +
          '<option value="lengkap"' + (stF === 'lengkap' ? ' selected' : '') + '>Lengkap</option>' +
          '<option value="belum"' + (stF === 'belum' ? ' selected' : '') + '>Belum Lengkap</option>' +
          '<option value="belum_ditugaskan"' + (stF === 'belum_ditugaskan' ? ' selected' : '') + '>Belum Ditugaskan</option>' +
        '</select>' +
        '<span class="badge badge-navy">' + filtered.length + ' pelamar</span>' +
      '</div>' +
      '<p class="muted small">Total nilai wawancara = penjumlahan nilai akhir ketiga pewawancara; ' +
      'rata-rata = total ÷ 3. <b>Nilai akhir baru ditetapkan setelah ketiga pewawancara final</b> — ' +
      'pewawancara yang belum menilai tidak dianggap nol. Sebagai Superadmin Anda melihat seluruh rincian; ' +
      'pewawancara tidak dapat melihat nilai milik pewawancara lain.</p>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table rk-table">' +
          '<thead><tr><th style="width:44px">No</th><th>Pelamar</th><th>Formasi</th><th>Unit</th>' +
          '<th>Pewawancara 1</th><th>Pewawancara 2</th><th>Pewawancara 3</th>' +
          '<th class="th-num">Total Nilai</th><th class="th-num">Rata-rata</th><th>Status</th><th style="width:170px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('chart', 'Tidak ada data', 'Tidak ada pelamar yang cocok dengan filter yang dipilih.')) +
    '</div>';

  $$('#rk-search, #rk-unit, #rk-prof, #rk-status', c).forEach(el => {
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => renderView());
  });
  $('#rk-excel').addEventListener('click', () => rekapExcelExport(filtered));
  $('#rk-print').addEventListener('click', () => printRekapHTML(filtered));
  $$('button[data-rk]', c).forEach(b =>
    b.addEventListener('click', () => openRekapDetail(b.dataset.rk)));
  $$('button[data-rk-print]', c).forEach(b =>
    b.addEventListener('click', async () => {
      try {
        const d = await API.getRekapDetail(b.dataset.rkPrint);
        printRekapDetail(d);
      } catch (err) { toast(err.message || 'Gagal memuat detail.', 'error'); }
    }));
}

/* ---------- Detail rekap (modal): nilai ketiga pewawancara terpisah ---------- */
async function openRekapDetail(applicantId) {
  let d;
  try {
    d = await API.getRekapDetail(applicantId);
  } catch (err) { toast(err.message || 'Gagal memuat detail.', 'error'); return; }
  const r = d.rekap;
  const sessByEx = {};
  d.sessions.forEach(s => { sessByEx[s.examiner_id] = s; });
  const scoreKey = {};
  d.scores.forEach(s => {
    scoreKey[s.examiner_id + '|' + s.question_id] = s;
  });
  const members = r.panel;
  const catById = {};
  d.categories.forEach(c => { catById[c.id] = c; });

  // Ringkasan per pewawancara
  const sumRows = members.map((m, i) => {
    const s = sessByEx[m.examiner_id];
    return '<tr>' +
      '<td>Pewawancara ' + (i + 1) + '</td>' +
      '<td>' + esc(m.examiner_name || '?') + '</td>' +
      '<td>' + (s
        ? (s.status === 'final' ? '<span class="badge badge-green">Final</span>' : '<span class="badge badge-orange">Draft</span>')
        : '<span class="badge badge-gray">Belum Mulai</span>') + '</td>' +
      '<td class="td-num">' + (s && s.total_score != null ? '<b>' + s.total_score + '</b>' : '—') + '</td>' +
      '<td>' + (s && s.recommendation
        ? (s.recommendation === 'lulus' ? '<span class="badge badge-green">Lulus</span>' : '<span class="badge badge-red">Tidak Lulus</span>')
        : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (s && s.finalized_at ? fmtDate(s.finalized_at) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (s && s.status === 'final'
        ? '<button type="button" class="btn btn-outline btn-sm" data-rk-reopen="' + m.examiner_id + '">Buka Kembali</button>'
        : '<span class="muted small">' + (s && s.reopen_count ? 'Pernah dibuka ' + s.reopen_count + '×' : '') + '</span>') + '</td>' +
    '</tr>';
  }).join('');

  // Nilai per kategori × pewawancara
  const qsByCat = {};
  d.questions.forEach(q => {
    const cid = q.category_id || 'lain';
    (qsByCat[cid] = qsByCat[cid] || []).push(q);
  });
  const catAgg = Object.keys(qsByCat).filter(cid => {
    return qsByCat[cid].some(q => members.some(m => scoreKey[m.examiner_id + '|' + q.id]));
  });
  const catRows = catAgg.map(cid => {
    const c = catById[cid];
    const cells = members.map(m => {
      const items = qsByCat[cid];
      let wsum = 0, vsx = 0, n = 0;
      items.forEach(q => {
        const sc = scoreKey[m.examiner_id + '|' + q.id];
        if (sc && typeof sc.score === 'number') {
          const w = (q.weight > 0 ? q.weight : 0) || 1;
          wsum += w; vsx += sc.score * w; n++;
        }
      });
      return '<td class="td-num">' + (n ? Math.round((vsx / wsum) * 100) / 100 : '—') + '</td>';
    }).join('');
    return '<tr><td>' + esc(c ? (c.code + ' — ' + c.name) : 'Lainnya') + '</td>' + cells + '</tr>';
  }).join('');

  const qRows = [];
  d.questions.forEach(q => {
    const any = members.some(m => scoreKey[m.examiner_id + '|' + q.id]);
    if (!any) return;
    const cells = members.map(m => {
      const sc = scoreKey[m.examiner_id + '|' + q.id];
      return '<td class="td-num">' + (sc && typeof sc.score === 'number' ? esc(String(sc.score)) : '—') + '</td>';
    }).join('');
    qRows.push('<tr><td><span class="chip">' + esc(q.code || q.category) + '</span> ' + esc(q.text.slice(0, 90)) + '</td>' + cells + '</tr>');
  });

  openModal({
    title: 'Rekap Penilaian Wawancara — ' + r.applicant_name,
    wide: true,
    body:
      '<div class="detail-meta">' +
        '<p><span>Pelamar:</span> ' + esc(r.applicant_name) + ' (@' + esc(r.applicant_username) + ')</p>' +
        '<p><span>Unit:</span> ' + esc(r.unit_name || '—') + ' · <span style="padding-left:0">Profesi:</span> ' + esc(r.profesi || '—') + '</p>' +
        '<p><span>Formasi:</span> ' + esc(r.nama_formasi || '—') + (r.kode_formasi ? ' (' + esc(r.kode_formasi) + ')' : '') + '</p>' +
        '<p><span>Nilai akhir:</span> Total <b>' + (r.total != null ? r.total : '—') + '</b> · ' +
        'Rata-rata <b>' + (r.average != null ? r.average : '—') + '</b> · Status ' + rkStatusBadge(r) + '</p>' +
      '</div>' +
      '<h4 class="card-title" style="margin-top:14px">Nilai per Pewawancara</h4>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>No</th><th>Pewawancara</th><th>Status</th><th class="th-num">Nilai Akhir</th>' +
      '<th>Rekomendasi</th><th>Difinalisasi</th><th style="width:150px">Aksi</th></tr></thead>' +
      '<tbody>' + sumRows + '</tbody></table></div>' +
      (catRows
        ? '<h4 class="card-title" style="margin-top:16px">Nilai per Kategori</h4>' +
          '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Kategori</th>' + members.map((m, i) => '<th class="th-num">' + esc('P' + (i + 1)) + '</th>').join('') + '</tr></thead>' +
          '<tbody>' + catRows + '</tbody></table></div>'
        : '') +
      (qRows.length
        ? '<h4 class="card-title" style="margin-top:16px">Nilai per Pertanyaan</h4>' +
          '<div class="table-wrap" style="max-height:320px;overflow-y:auto"><table class="table">' +
          '<thead><tr><th>Pertanyaan</th>' + members.map((m, i) => '<th class="th-num">' + esc('P' + (i + 1)) + '</th>').join('') + '</tr></thead>' +
          '<tbody>' + qRows.join('') + '</tbody></table></div>'
        : '<p class="muted small" style="margin-top:12px">Belum ada nilai per pertanyaan.</p>') +
      '<h4 class="card-title" style="margin-top:16px">Catatan Pewawancara</h4>' +
      members.map((m, i) => {
        const s = sessByEx[m.examiner_id];
        return '<p class="small"><b>Pewawancara ' + (i + 1) + ' (' + esc(m.examiner_name || '?') + '):</b> ' +
          (s && s.notes ? esc(s.notes) : '<i class="muted">belum ada catatan</i>') +
          (s && s.reopen_count ? ' <span class="badge badge-orange">dibuka kembali ' + s.reopen_count + '× — ' + esc(s.reopen_reason || '') + '</span>' : '') +
          '</p>';
      }).join(''),
    footer:
      '<button type="button" class="btn btn-outline" id="rk-detail-print">' + icon('download', 14) + ' Cetak (PDF)</button>' +
      '<button type="button" class="btn btn-primary" data-close>Tutup</button>',
  });

  $('#rk-detail-print').addEventListener('click', () => printRekapDetail(d));
  $$('button[data-rk-reopen]', $('#modal-root')).forEach(b =>
    b.addEventListener('click', () => {
      const exId = b.dataset.rkReopen;
      const m = members.find(x => x.examiner_id === exId);
      openReopenModal(applicantId, exId, m ? m.examiner_name : '?', () => openRekapDetail(applicantId));
    }));
}

/* ---------- Buka kembali penilaian (Superadmin, wajib alasan) ---------- */
function openReopenModal(applicantId, examinerId, examinerName, after) {
  openModal({
    title: 'Buka Kembali Penilaian — ' + examinerName,
    body:
      '<div class="banner banner-orange">' + icon('x', 14) +
      ' Membuka kembali mengubah status penilaian menjadi <b>draft</b>: pewawancara dapat mengubah nilainya, ' +
      'nilai akhir pelamar sementara tidak berlaku hingga final ulang. Seluruh alasan dicatat pada audit log.</div>' +
      '<div class="field"><label>Alasan Pembukaan <span class="req">*</span></label>' +
      '<textarea id="ro-reason" rows="3" maxlength="500" placeholder="mis. terdapat kesalahan input nilai, koreksi data, keputusan panitia..."></textarea>' +
      '<p class="err" id="ro-err"></p></div>',
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
      '<button type="button" class="btn btn-primary" id="ro-save">' + icon('check', 16) + ' Buka Kembali</button>',
  });
  $('#ro-save').addEventListener('click', async () => {
    const reason = $('#ro-reason').value.trim();
    if (reason.length < 5) { $('#ro-err').textContent = 'Alasan wajib diisi (minimal 5 karakter).'; return; }
    try {
      await API.reopenSession(applicantId, examinerId, reason);
      toast('Penilaian dibuka kembali (status draft).', 'success');
      closeModal();
      if (after) after(); else renderView();
    } catch (err) { toast(err.message || 'Gagal membuka penilaian.', 'error'); }
  });
}

/* ---------- Ekspor Excel (.xls) ---------- */
function rekapExcelExport(rows) {
  const cell = (v) => '<td>' + esc(v == null ? '' : v) + '</td>';
  const head = '<tr>' + ['No', 'Nama Pelamar', 'Username', 'Formasi', 'Kode Formasi', 'Unit Penempatan', 'Profesi',
    'Pewawancara 1', 'Nilai P1', 'Pewawancara 2', 'Nilai P2', 'Pewawancara 3', 'Nilai P3',
    'Total Nilai', 'Rata-rata', 'Status'].map(h => '<th>' + esc(h) + '</th>').join('') + '</tr>';
  const body = rows.map((r, i) => '<tr>' +
    cell(i + 1) + cell(r.applicant_name) + cell(r.applicant_username) +
    cell(r.nama_formasi) + cell(r.kode_formasi) + cell(r.unit_name) + cell(r.profesi) +
    cell(r.panel[0] ? r.panel[0].examiner_name : '') + cell(r.panel[0] && r.panel[0].session_total != null ? r.panel[0].session_total : '') +
    cell(r.panel[1] ? r.panel[1].examiner_name : '') + cell(r.panel[1] && r.panel[1].session_total != null ? r.panel[1].session_total : '') +
    cell(r.panel[2] ? r.panel[2].examiner_name : '') + cell(r.panel[2] && r.panel[2].session_total != null ? r.panel[2].session_total : '') +
    cell(r.total != null ? r.total : '') + cell(r.average != null ? r.average : '') +
    cell(!r.n_panel ? 'Belum Ditugaskan' : (r.complete ? 'Lengkap' : 'Belum Lengkap')) +
    '</tr>').join('');
  const html = '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="UTF-8">' +
    '<style>table{border-collapse:collapse}th,td{border:1px solid #333;padding:4px 8px;font-family:Arial;font-size:11pt}' +
    'th{background:#0B2447;color:#fff}</style></head><body>' +
    '<h3>Rekapitulasi Penilaian Wawancara — TEST-INT</h3>' +
    '<p>Dicetak: ' + fmtDate(nowISO()) + ' · ' + rows.length + ' pelamar</p>' +
    '<table>' + head + body + '</table></body></html>';
  const stamp = new Date().toISOString().slice(0, 10);
  downloadFile('rekap-penilaian-wawancara-' + stamp + '.xls', html, 'application/vnd.ms-excel;charset=utf-8');
  toast('Rekapitulasi diekspor ke Excel (.xls).', 'success');
}

/* ---------- Cetak / PDF (via dialog cetak browser) ---------- */
function printWindowHTML(docTitle, bodyHTML) {
  const w = window.open('', '_blank', 'width=980,height=720');
  if (!w) { toast('Popup diblokir browser. Izinkan popup untuk mencetak.', 'error'); return; }
  w.document.write(
    '<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><title>' + esc(docTitle) + '</title>' +
    '<style>' +
    'body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:24px;font-size:12px}' +
    'h1{font-size:18px;color:#0B2447;margin:0 0 2px}' +
    'h2{font-size:14px;color:#0B2447;margin:18px 0 6px;border-bottom:2px solid #0B2447;padding-bottom:4px}' +
    '.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #0B2447;padding-bottom:10px;margin-bottom:14px}' +
    '.meta{color:#555;font-size:11px;text-align:right}' +
    'table{width:100%;border-collapse:collapse;margin:8px 0 14px}' +
    'th,td{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top}' +
    'th{background:#E8EEF7;color:#0B2447;font-size:11px}' +
    '.num{text-align:right;white-space:nowrap}' +
    '.badge{display:inline-block;border:1px solid #999;border-radius:8px;padding:1px 8px;font-size:10px}' +
    '.b-green{background:#D9F3E5;border-color:#2FA97C}.b-orange{background:#FDECD2;border-color:#D98E2B}' +
    '.b-gray{background:#EEE}.foot{margin-top:26px;color:#555;font-size:10px}' +
    '.ttd{margin-top:40px;display:flex;justify-content:space-between}' +
    '.ttd div{text-align:center;font-size:11px}' +
    '@media print{.noprint{display:none}}' +
    '</style></head><body>' + bodyHTML +
    '<div class="foot">Dicetak dari TEST-INT pada ' + esc(fmtDate(nowISO())) +
    ' — dokumen dihasilkan otomatis dari database penilaian wawancara.</div>' +
    '<script>window.onload=function(){window.print()}</scr' + 'ipt>' +
    '</body></html>');
  w.document.close();
}

function printRekapHTML(rows) {
  const head = '<tr><th>No</th><th>Pelamar</th><th>Formasi</th><th>Unit</th>' +
    ['1', '2', '3'].map(i => '<th>Pewawancara ' + i + '</th>').join('') +
    '<th class="num">Total</th><th class="num">Rata-rata</th><th>Status</th></tr>';
  const body = rows.map((r, i) => {
    const mcell = (m) => m
      ? esc(m.examiner_name || '?') +
        '<div><b>' + (m.session_total != null ? m.session_total : '-') + '</b> <span class="badge ' +
        (m.session_status === 'final' ? 'b-green' : m.session_status === 'draft' ? 'b-orange' : 'b-gray') + '">' +
        (m.session_status === 'final' ? 'final' : m.session_status === 'draft' ? 'draft' : 'belum') + '</span></div>'
      : '<span>—</span>';
    return '<tr><td>' + (i + 1) + '</td><td>' + esc(r.applicant_name) +
      '<div style="color:#666">@' + esc(r.applicant_username) + '</div></td>' +
      '<td>' + esc(r.nama_formasi || '-') + (r.profesi ? '<div style="color:#666">' + esc(r.profesi) + '</div>' : '') + '</td>' +
      '<td>' + esc(r.unit_name || '-') + '</td>' +
      '<td>' + mcell(r.panel[0]) + '</td><td>' + mcell(r.panel[1]) + '</td><td>' + mcell(r.panel[2]) + '</td>' +
      '<td class="num"><b>' + (r.total != null ? r.total : '-') + '</b></td>' +
      '<td class="num"><b>' + (r.average != null ? r.average : '-') + '</b></td>' +
      '<td><span class="badge ' + (r.complete ? 'b-green' : 'b-orange') + '">' +
      (!r.n_panel ? 'belum ditugaskan' : r.complete ? 'Lengkap' : 'Belum Lengkap') + '</span></td></tr>';
  }).join('');
  printWindowHTML('Rekapitulasi Penilaian Wawancara',
    '<div class="head"><div><h1>TEST-INT — Rekapitulasi Penilaian Wawancara</h1>' +
    '<div>Sistem Tes Wawancara Multi-Pewawancara</div></div>' +
    '<div class="meta">Dicetak: ' + esc(fmtDate(nowISO())) + '<br>Jumlah pelamar: ' + rows.length + '</div></div>' +
    '<table>' + head + body + '</table>');
}

async function printRekapDetail(d) {
  try {
    const r = d.rekap;
    const sessByEx = {};
    d.sessions.forEach(s => { sessByEx[s.examiner_id] = s; });
    const scoreKey = {};
    d.scores.forEach(s => { scoreKey[s.examiner_id + '|' + s.question_id] = s; });
    const members = r.panel;
    const catById = {};
    d.categories.forEach(c => { catById[c.id] = c; });

    const qsByCat = {};
    d.questions.forEach(q => {
      const cid = q.category_id || 'lain';
      (qsByCat[cid] = qsByCat[cid] || []).push(q);
    });
    const catBlocks = Object.keys(qsByCat).map(cid => {
      const c = catById[cid];
      const qRows = qsByCat[cid].map(q => {
        const any = members.some(m => scoreKey[m.examiner_id + '|' + q.id]);
        if (!any) return '';
        const cells = members.map(m => {
          const sc = scoreKey[m.examiner_id + '|' + q.id];
          return '<td class="num">' + (sc && typeof sc.score === 'number' ? sc.score : '-') + '</td>';
        }).join('');
        return '<tr><td>' + esc((q.code ? q.code + ' — ' : '') + q.text.slice(0, 100)) +
          (q.weight ? ' <span style="color:#666">(bobot ' + q.weight + ')</span>' : '') + '</td>' + cells + '</tr>';
      }).join('');
      if (!qRows) return '';
      return '<h2>' + esc(c ? c.code + ' — ' + c.name : 'Lainnya') + '</h2>' +
        '<table><thead><tr><th>Pertanyaan</th>' +
        members.map((m, i) => '<th>P' + (i + 1) + ' — ' + esc(m.examiner_name || '?') + '</th>').join('') +
        '</tr></thead><tbody>' + qRows + '</tbody></table>';
    }).join('');

    const sumRows = members.map((m, i) => {
      const s = sessByEx[m.examiner_id];
      return '<tr><td>Pewawancara ' + (i + 1) + '</td><td>' + esc(m.examiner_name || '?') + '</td>' +
        '<td>' + (s && s.status === 'final' ? 'Final' : (s ? 'Draft' : 'Belum')) + '</td>' +
        '<td class="num">' + (s && s.total_score != null ? s.total_score : '-') + '</td>' +
        '<td>' + (s && s.recommendation ? (s.recommendation === 'lulus' ? 'Lulus' : 'Tidak Lulus') : '-') + '</td>' +
        '<td>' + (s && s.finalized_at ? fmtDate(s.finalized_at) : '-') + '</td></tr>';
    }).join('');

    printWindowHTML('Hasil Penilaian Wawancara — ' + r.applicant_name,
      '<div class="head"><div><h1>TEST-INT — Hasil Penilaian Wawancara</h1>' +
      '<div>' + esc(r.applicant_name) + ' (@' + esc(r.applicant_username) + ')' +
      (r.nama_formasi ? ' · ' + esc(r.nama_formasi) : '') +
      (r.unit_name ? ' · ' + esc(r.unit_name) : '') +
      (r.profesi ? ' · ' + esc(r.profesi) : '') + '</div></div>' +
      '<div class="meta">Total: <b>' + (r.total != null ? r.total : '-') + '</b><br>' +
      'Rata-rata: <b>' + (r.average != null ? r.average : '-') + '</b><br>' +
      'Status: ' + (!r.n_panel ? 'belum ditugaskan' : r.complete ? 'Lengkap' : 'Belum Lengkap') + '</div></div>' +
      '<h2>Nilai per Pewawancara</h2>' +
      '<table><thead><tr><th>No</th><th>Nama</th><th>Status</th><th class="num">Nilai Akhir</th>' +
      '<th>Rekomendasi</th><th>Difinalisasi</th></tr></thead><tbody>' + sumRows + '</tbody></table>' +
      catBlocks +
      '<div class="ttd">' +
      '<div>Mengetahui,<br><br><br><b>Superadmin TEST-INT</b></div>' +
      '<div>Panitia Wawancara,<br><br><br><b>(_____________________)</b></div>' +
      '</div>');
  } catch (err) { toast(err.message || 'Gagal mencetak detail.', 'error'); }
}


function openModal({ title, body, footer, wide, cls }) {
  const root = $('#modal-root');
  root.innerHTML =
    '<div class="modal-overlay" id="modal-overlay">' +
      '<div class="modal' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '') + '" role="dialog" aria-modal="true">' +
        '<div class="modal-head"><h3>' + esc(title) + '</h3>' +
          '<button type="button" class="modal-close" data-close aria-label="Tutup">' + icon('x', 18) + '</button></div>' +
        '<div class="modal-body">' + body + '</div>' +
        (footer ? '<div class="modal-foot">' + footer + '</div>' : '') +
      '</div>' +
    '</div>';

  const overlay = $('#modal-overlay');
  $$('[data-close]', overlay).forEach(el => el.addEventListener('click', closeModal));
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closeModal();
  });
  document.addEventListener('keydown', escListener);
}

function escListener(e) {
  if (e.key === 'Escape') closeModal();
}

function closeModal() {
  $('#modal-root').innerHTML = '';
  document.removeEventListener('keydown', escListener);
}

function confirmDialog({ title, message, okLabel, onOk }) {
  openModal({
    title: title || 'Konfirmasi',
    body: '<p class="small">' + (message || '') + '</p>',
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
      '<button type="button" class="btn btn-danger" id="confirm-ok">' + icon('trash', 15) + ' ' + esc(okLabel || 'Hapus') + '</button>',
  });
  $('#confirm-ok').addEventListener('click', async () => {
    closeModal();
    if (onOk) await onOk();
  });
}

function toast(msg, type) {
  const root = $('#toast-root');
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : type === 'info' ? ' info' : '');
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 320);
  }, 3200);
}

/* ---------- Status koneksi pada splash ---------- */

let __splashTimer = null; // timer transisi splash → login (dibatalkan bila user sempat login)

function splashStatus(msg) {
  let el = $('#splash-status');
  if (!el) {
    el = document.createElement('div');
    el.id = 'splash-status';
    el.className = 'splash-status';
    $('.splash-inner').appendChild(el);
  }
  el.textContent = msg;
  el.classList.remove('splash-status-err');
  const btn = $('#splash-retry');
  if (btn) btn.remove();
}

function splashError(msg) {
  splashStatus('Gagal terhubung ke Neon: ' + msg);
  $('#splash-status').classList.add('splash-status-err');
  if (!$('#splash-retry')) {
    const b = document.createElement('button');
    b.id = 'splash-retry';
    b.className = 'btn btn-success';
    b.textContent = 'Coba Lagi';
    b.addEventListener('click', init);
    $('.splash-inner').appendChild(b);
  }
}

/* ============================== INISIALISASI ============================== */

async function init() {
  const t0 = Date.now();

  // Suntikkan logo ke elemen [data-logo]
  $$('[data-logo]').forEach(el => { el.innerHTML = logoSVG(); });

  bindLoginForm();
  wireConnChip();

  // Splash menampilkan progres koneksi ke database Neon
  show($('#splash'));
  splashStatus('Menghubungkan ke sistem...');

  try {
    await NeonDB.connect();
  } catch (err) {
    splashError(err && err.message ? err.message : String(err));
    return; // splash + tombol Coba Lagi tetap tampil
  }

  const user = await restoreSession();
  if (user) {
    // Sudah punya sesi → langsung ke dashboard (tanpa halaman login)
    enterApp(user);
    return;
  }

  // Pertama kali membuka aplikasi → landing page total 3 detik, lalu login.
  // Timer dibatalkan otomatis bila pengguna sempat login lebih dulu.
  splashStatus('inovasi test-int oleh mukminnasri. Memuat halaman login...');
  const wait = Math.max(0, 3000 - (Date.now() - t0));
  __splashTimer = setTimeout(() => {
    __splashTimer = null;
    showLogin();
  }, wait);
}

document.addEventListener('DOMContentLoaded', init);
