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

  // ==================== PENILAIAN WAWANCARA (instrumen v2, skala 10-100) ====================
  // NAMA TABEL: wawancara_scores / wawancara_assessments — SENGAJA berbeda dari
  // tabel warisan platform lama (interview_scores berbasis session_id/applicant_id
  // yang sudah berisi data historis, interview_sessions, interviewer_panel, dst.)
  // agar dua sistem dapat hidup berdampingan pada schema testint yang sama tanpa
  // saling menyentuh data. Satu baris per (peserta, pewawancara, pertanyaan):
  // nilai individual setiap pertanyaan, tersimpan berdasarkan ID peserta +
  // ID pewawancara + ID pertanyaan. UNIQUE tiga kolom mencegah duplikasi
  // penilaian; penilaian antarpewawancara tetap independen karena pewawancara
  // adalah bagian dari kunci. CHECK memaksa hanya nilai 10..100 yang dapat
  // masuk database (server-side hard validation).
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.wawancara_scores (
  id TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  interviewer_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.questions(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score >= 10 AND score <= 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id, interviewer_id, question_id)
)`,

  // Satu baris per (peserta, pewawancara): status penilaian (draft/final),
  // waktu finalisasi, dan catatan pewawancara. Finalisasi hanya sah bila
  // seluruh 25 pertanyaan telah bernilai (divalidasi di lapisan API).
  `CREATE TABLE IF NOT EXISTS ${DB_SCHEMA}.wawancara_assessments (
  id TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  interviewer_id TEXT NOT NULL REFERENCES ${DB_SCHEMA}.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final')),
  finalized_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_id, interviewer_id)
)`,

  `CREATE INDEX IF NOT EXISTS ti_eua_examiner ON ${DB_SCHEMA}.examiner_unit_assignments(examiner_id)`,
  `CREATE INDEX IF NOT EXISTS ti_eua_unit ON ${DB_SCHEMA}.examiner_unit_assignments(unit_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aua_applicant ON ${DB_SCHEMA}.applicant_unit_assignments(applicant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aua_unit ON ${DB_SCHEMA}.applicant_unit_assignments(unit_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aprof_applicant ON ${DB_SCHEMA}.applicant_profiles(applicant_id)`,
  `CREATE INDEX IF NOT EXISTS ti_aprof_formasi ON ${DB_SCHEMA}.applicant_profiles(kode_formasi)`,
  `CREATE INDEX IF NOT EXISTS ti_audit_time ON ${DB_SCHEMA}.audit_log(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS ti_wscore_pi ON ${DB_SCHEMA}.wawancara_scores(participant_id, interviewer_id)`,
  `CREATE INDEX IF NOT EXISTS ti_wscore_q ON ${DB_SCHEMA}.wawancara_scores(question_id)`,
  `CREATE INDEX IF NOT EXISTS ti_wasmt_pi ON ${DB_SCHEMA}.wawancara_assessments(participant_id, interviewer_id)`,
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

/* ==================== INSTRUMEN WAWANCARA TERSTANDARDISASI (25 SOAL) ====================
   Instrumen baru versi 2 (menggantikan seluruh 10 soal lama q-1..q-10).
   Penyusunan berdasarkan sintesis pedoman resmi (bukan format baku nasional):
   - UU No. 17 Tahun 2023 tentang Kesehatan (peraturan.bpk.go.id/Details/258028)
   - Permenkes No. 36 Tahun 2012 tentang Hak dan Kewajiban Pasien (jdih.kemkes.go.id)
   - Permenkes No. 24 Tahun 2022 tentang Rekam Medis (peraturan.bpk.go.id/Details/245544)
   - Permenkes No. 35 Tahun 2016 tentang Peningkatan Mutu Pelayanan Kesehatan
   - Permenkes No. 34 Tahun 2022 tentang Akreditasi Puskesmas, Klinik, Laboratorium
     Kesehatan, Unit Transfusi Darah (peraturan.bpk.go.id/Details/245554)
   - Permenkes No. 30 Tahun 2019 tentang Akreditasi Rumah Sakit (keselamatan pasien)
   - KMK HK.01.07/MENKES/425/2020 tentang Penetapan Standar Kompetensi Perawat
     Indonesia (jdih.kemkes.go.id) + SKP profesi lain sebagai acuan teknis
   - Kerangka seleksi kompetensi teknis, manajerial, dan sosial kultural PPPK
     (pedoman seleksi PPPK, Kementerian PANRB/Kemenkes — menpan.go.id, casn.kemkes.go.id)
   - Praktik wawancara rekrutmen tenaga kesehatan (PPNI dan fasilitas pemerintah)
   Struktur: 5 kelompok A-E (umum → spesifik), 25 soal, rubrik 5 rentang per soal.
   Skala penilaian 10-100 (kelipatan 10); kategori otomatis per rentang. */
const INSTRUMEN_25 = [
  { id: 'iw-01', kelompok: 'A', aspek: 'Motivasi bekerja',
    teks: 'Ceritakan alasan Anda memilih bekerja sebagai tenaga medis/tenaga kesehatan di fasilitas pelayanan kesehatan pemerintah, dan apa yang menjaga komitmen Anda dalam profesi ini.',
    rubrik: {
      '10-29': 'Motivasi tidak jelas atau berorientasi semata keuntungan pribadi; tidak ada kaitan dengan nilai pelayanan kesehatan.',
      '30-49': 'Motivasi umum dan dangkal (mis. sekadar mencari pekerjaan); tidak memahami konteks pelayanan kesehatan pemerintah.',
      '50-69': 'Motivasi cukup jelas dan berkaitan dengan profesi, tetapi argumentasi terbatas dan belum mengaitkan dengan pelayanan publik.',
      '70-89': 'Motivasi jelas dan selaras nilai pelayanan kesehatan masyarakat, disertai contoh pengalaman atau pemahaman konteks fasilitas pemerintah.',
      '90-100': 'Motivasi kuat dan reflektif, selaras misi pelayanan kesehatan pemerintah; menyadari tantangan profesi dan menyebut komitmen jangka panjang dengan contoh konkret.',
    } },
  { id: 'iw-02', kelompok: 'A', aspek: 'Pemahaman tugas dan kewenangan profesi',
    teks: 'Jelaskan tugas dan tanggung jawab utama tenaga medis/tenaga kesehatan sesuai profesi yang Anda lamar, serta batas-batas kewenangannya dalam pelayanan.',
    rubrik: {
      '10-29': 'Tidak memahami tugas pokok profesi yang dilamar; menyebut kewenangan di luar batas profesi.',
      '30-49': 'Memahami sebagian kecil tugas; penjelasan tidak sistematis dan banyak yang tidak sesuai standar profesi.',
      '50-69': 'Menyebutkan tugas pokok secara umum dengan tepat, tetapi belum menjelaskan batas kewenangan dan tanggung jawab terkait.',
      '70-89': 'Menjelaskan tugas, tanggung jawab, dan batas kewenangan dengan tepat sesuai standar profesi.',
      '90-100': 'Penjelasan lengkap dan sistematis: tugas-fungsi, batas kewenangan, tanggung jawab profesional, dan keterkaitannya dengan standar kompetensi/standar pelayanan profesi.',
    } },
  { id: 'iw-03', kelompok: 'A', aspek: 'Komitmen pelayanan kesehatan masyarakat',
    teks: 'Bagaimana Anda menunjukkan komitmen terhadap pelayanan kesehatan masyarakat, misalnya ketika menghadapi beban kerja tinggi atau wilayah kerja yang luas?',
    rubrik: {
      '10-29': 'Tidak menunjukkan komitmen; memandang beban kerja atau wilayah luas semata sebagai penghalang tanpa solusi.',
      '30-49': 'Komitmen bersifat normatif; belum menunjukkan langkah nyata menghadapi beban kerja tinggi.',
      '50-69': 'Menunjukkan komitmen dengan langkah sederhana, tetapi strategi belum terukur dan belum menyebut prioritas pelayanan.',
      '70-89': 'Menjelaskan komitmen disertai strategi konkret mengelola beban kerja dan menjangkau masyarakat.',
      '90-100': 'Komitmen kuat disertai strategi komprehensif: prioritas pelayanan, pengorganisasian tugas, sinergi tim, dan pengalaman nyata menghadapi beban kerja atau wilayah luas.',
    } },
  { id: 'iw-04', kelompok: 'A', aspek: 'Pemahaman fasilitas pelayanan kesehatan pemerintah',
    teks: 'Menurut Anda, apa perbedaan utama pelayanan kesehatan di fasilitas pemerintah (Dinas Kesehatan, Rumah Sakit, Puskesmas) dibandingkan fasilitas swasta, dan bagaimana Anda menyikapinya?',
    rubrik: {
      '10-29': 'Tidak memahami konteks fasilitas pemerintah; jawaban salah arah (mis. hanya soal gaji).',
      '30-49': 'Menyebut satu-dua perbedaan permukaan tanpa memahami tujuan pelayanan publik.',
      '50-69': 'Memahami perbedaan pokok (pelayanan publik, program pemerintah, administrasi), tetapi sikap belum operasional.',
      '70-89': 'Menjelaskan perbedaan (orientasi publik, program pemerintah, standar pelayanan, administrasi) beserta sikap adaptif yang tepat.',
      '90-100': 'Analisis komprehensif: orientasi pelayanan publik, standar dan akreditasi fasyankes pemerintah, program promotif-preventif-kuratif, etika ASN, disertai sikap profesional dan contoh nyata.',
    } },
  { id: 'iw-05', kelompok: 'A', aspek: 'Kesiapan penempatan kerja',
    teks: 'Apakah Anda siap ditempatkan pada unit formasi sesuai kebutuhan instansi, termasuk penugasan di luar spesialisasi utama bila diperlukan? Jelaskan kesiapan dan batasannya.',
    rubrik: {
      '10-29': 'Menolak penempatan tanpa alasan profesional atau menuntut penempatan tertentu sebagai syarat mutlak.',
      '30-49': 'Menyatakan siap tanpa memahami konsekuensi penempatan; batasan tidak dijelaskan.',
      '50-69': 'Menyatakan kesiapan disertai kondisi, tetapi argumentasi belum mengaitkan dengan kebutuhan instansi.',
      '70-89': 'Kesiapan jelas: memahami kebutuhan unit formasi, rencana penyesuaian kompetensi, dan batasan profesi dijelaskan secara wajar.',
      '90-100': 'Kesiapan tinggi dan profesional: menerima penempatan sesuai kebutuhan instansi, strategi penyesuaian kompetensi jelas, mengakui batas kewenangan profesi secara tepat.',
    } },
  { id: 'iw-06', kelompok: 'B', aspek: 'Integritas dan kejujuran',
    teks: 'Ceritakan pengalaman Anda menghadapi situasi yang menguji kejujuran dalam pekerjaan (misalnya kesalahan sendiri atau godaan memanipulasi data). Bagaimana Anda menanganinya?',
    rubrik: {
      '10-29': 'Menghindari pertanyaan, menormalisasi kebohongan, atau tidak mampu menyebut pengalaman dan sikap jujur.',
      '30-49': 'Menyebut prinsip jujur secara normatif tanpa pengalaman nyata; penjelasan tidak meyakinkan.',
      '50-69': 'Menyebut pengalaman dan sikap jujur secara umum, tetapi dampak dan tindak lanjut tidak dijelaskan.',
      '70-89': 'Menjelaskan pengalaman nyata, keberanian mengakui kesalahan, dan tindak lanjut yang tepat sesuai aturan.',
      '90-100': 'Pengalaman nyata mendalam: kejujuran proaktif, koreksi dampak, pelaporan sesuai mekanisme, dan upaya pencegahan agar tidak terulang.',
    } },
  { id: 'iw-07', kelompok: 'B', aspek: 'Etika profesi dan kode etik',
    teks: 'Apa saja prinsip utama kode etik profesi Anda dan bagaimana penerapannya dalam pekerjaan sehari-hari?',
    rubrik: {
      '10-29': 'Tidak mengetahui keberadaan kode etik profesi; prinsip yang disebut bertentangan dengan etika profesi.',
      '30-49': 'Mengetahui kode etik hanya secara umum; tidak mampu menyebut prinsip pokok profesi yang dilamar.',
      '50-69': 'Menyebut beberapa prinsip kode etik dengan tepat, tetapi penerapan masih umum dan belum kontekstual.',
      '70-89': 'Menyebut prinsip utama kode etik profesi dengan tepat disertai penerapan kontekstual dalam pelayanan.',
      '90-100': 'Penguasaan kode etik mendalam (prinsip, mekanisme pelanggaran dan penyelesaiannya) serta penerapan konkret berbasis kasus nyata.',
    } },
  { id: 'iw-08', kelompok: 'B', aspek: 'Kerahasiaan data pasien',
    teks: 'Bagaimana Anda menjaga kerahasiaan data dan rekam medis pasien, termasuk saat berkomunikasi dengan rekan kerja atau di media sosial?',
    rubrik: {
      '10-29': 'Tidak memahami kewajiban kerahasiaan; menganggap berbagi data pasien bebas.',
      '30-49': 'Mengetahui kewajiban secara umum tetapi tidak memahami cakupannya (rekam medis digital, media sosial).',
      '50-69': 'Menjelaskan prinsip kerahasiaan dengan tepat; contoh penerapan sehari-hari masih terbatas.',
      '70-89': 'Menjelaskan kewajiban kerahasiaan sesuai regulasi (hak pasien/rekam medis) dengan contoh penerapan dan larangan nyata.',
      '90-100': 'Pemahaman komprehensif: dasar regulasi kerahasiaan dan rekam medis, pengamanan data fisik-digital, risiko media sosial, dan mekanisme penanganan bila terjadi kebocoran.',
    } },
  { id: 'iw-09', kelompok: 'B', aspek: 'Disiplin, tanggung jawab, dan kepatuhan SOP',
    teks: 'Bagaimana sikap Anda terhadap SOP dan aturan kerja, termasuk ketika SOP dianggap memperlambat pekerjaan dalam situasi sibuk?',
    rubrik: {
      '10-29': 'Meremehkan SOP; menyatakan akan melanggar prosedur demi kecepatan tanpa pertimbangan risiko.',
      '30-49': 'Menyatakan patuh secara normatif; tidak mampu menjelaskan alasan SOP dan sikap saat situasi sibuk.',
      '50-69': 'Menyatakan patuh dengan penjelasan dasar, tetapi strategi ketika SOP terasa memperlambat belum jelas.',
      '70-89': 'Menjelaskan fungsi SOP sebagai penjamin mutu dan keselamatan, sikap patuh yang konsisten, dan jalur usulan perbaikan SOP bila diperlukan.',
      '90-100': 'Sikap patuh dewasa: menegakkan SOP, memahami dasar standar di baliknya, mengusulkan perbaikan melalui mekanisme resmi, dan pengalaman nyata menjaga disiplin saat sibuk.',
    } },
  { id: 'iw-10', kelompok: 'B', aspek: 'Konflik kepentingan dan pelanggaran etika',
    teks: 'Jika Anda melihat rekan kerja atau atasan melakukan pelanggaran etika atau mengabaikan keselamatan pasien, apa yang Anda lakukan?',
    rubrik: {
      '10-29': 'Menyatakan akan membiarkan atau ikut terlibat; tidak mengetahui mekanisme pelaporan.',
      '30-49': 'Menyebut sikap menyesal secara umum tanpa langkah nyata; tidak berani bertindak karena takut konsekuensi.',
      '50-69': 'Menyebut langkah awal (mengingatkan), tetapi tidak menjelaskan lanjutan bila pelanggaran berlanjut.',
      '70-89': 'Menjelaskan eskalasi bertahap yang tepat: mengingatkan, melaporkan ke atasan atau komite etik, dan mendokumentasikan.',
      '90-100': 'Penanganan ideal: mengamankan keselamatan pasien terlebih dahulu, komunikasi berjenjang, pelaporan sesuai mekanisme (komite etik/mutu), perlindungan pelapor, dan dokumentasi.',
    } },
  { id: 'iw-11', kelompok: 'C', aspek: 'Komunikasi efektif dengan pasien dan keluarga',
    teks: 'Bagaimana Anda menyampaikan informasi pelayanan atau kondisi kesehatan kepada pasien atau keluarga yang berbeda tingkat pemahaman (misalnya lansia, orang awam, atau berasal dari budaya berbeda)?',
    rubrik: {
      '10-29': 'Komunikasi satu arah; tidak mampu menyesuaikan bahasa dan mengabaikan kondisi pasien atau keluarga.',
      '30-49': 'Menyebut pentingnya komunikasi tanpa teknik konkret; tidak menyentuh keragaman pasien.',
      '50-69': 'Menyebut teknik dasar (bahasa sederhana, menanyakan pemahaman), tetapi belum lengkap untuk keragaman budaya.',
      '70-89': 'Menjelaskan teknik komunikasi efektif terstruktur: bahasa sederhana, validasi pemahaman, empati, dan komunikasi antarbudaya.',
      '90-100': 'Kompetensi komunikasi lengkap: pendekatan berpusat pada pasien, bahasa disesuaikan, validasi pemahaman, kepekaan budaya lokal, dan pelibatan keluarga secara etis.',
    } },
  { id: 'iw-12', kelompok: 'C', aspek: 'Kerja sama tim lintas profesi',
    teks: 'Ceritakan pengalaman Anda bekerja dalam tim lintas profesi di pelayanan kesehatan dan peran Anda dalam menjaga koordinasinya.',
    rubrik: {
      '10-29': 'Tidak mampu menyebut pengalaman kerja tim; berpandangan profesi sendiri berdiri sendiri.',
      '30-49': 'Menyebut kerja tim secara normatif; peran koordinasi tidak jelas dan pengalaman lemah.',
      '50-69': 'Pengalaman kerja tim nyata namun sederhana; koordinasi belum dijelaskan secara struktural.',
      '70-89': 'Pengalaman nyata dengan peran jelas: komunikasi antarprofesi, konsultasi dan rujukan, serta saling menghormati kewenangan.',
      '90-100': 'Pemahaman kolaborasi interprofesional matang: peran tiap profesi, mekanisme koordinasi formal, penyelesaian perbedaan pendapat profesional, dan kontribusi pengembangan tim.',
    } },
  { id: 'iw-13', kelompok: 'C', aspek: 'Penanganan keluhan pasien',
    teks: 'Bagaimana Anda menangani pasien atau keluarga pasien yang menyampaikan keluhan terhadap pelayanan kesehatan?',
    rubrik: {
      '10-29': 'Tidak mampu menjelaskan penyelesaian masalah dan tidak menunjukkan orientasi pelayanan.',
      '30-49': 'Jawaban kurang tepat dan tidak sistematis (mis. defensif atau menyalahkan pasien).',
      '50-69': 'Jawaban cukup tepat, tetapi langkah penyelesaian belum lengkap.',
      '70-89': 'Menjelaskan penyelesaian masalah dengan baik: komunikatif, empatik, dan sesuai prosedur.',
      '90-100': 'Pendekatan sangat profesional: empati, komunikasi efektif, de-eskalasi, penyelesaian sistematis sesuai prosedur keluhan dan keselamatan pasien, disertai tindak lanjut perbaikan mutu.',
    } },
  { id: 'iw-14', kelompok: 'C', aspek: 'Bekerja di bawah tekanan',
    teks: 'Ceritakan pengalaman Anda bekerja dalam kondisi penuh tekanan (keadaan gawat darurat, kekurangan staf, atau lonjakan pasien). Bagaimana Anda menjaga mutu pelayanan?',
    rubrik: {
      '10-29': 'Tidak mampu menyebut pengalaman atau sikap; menganggap kualitas pelayanan boleh turun saat sibuk.',
      '30-49': 'Menyebut tekanan secara umum; strategi menjaga mutu tidak konkret.',
      '50-69': 'Pengalaman nyata namun strategi sederhana; prioritas belum sistematis.',
      '70-89': 'Menjelaskan pengalaman nyata dengan strategi tepat: prioritas, pembagian tugas, dan menjaga standar inti pelayanan.',
      '90-100': 'Resiliensi profesional: manajemen prioritas, delegasi aman, menjaga keselamatan pasien di bawah tekanan, dan evaluasi setelah kejadian.',
    } },
  { id: 'iw-15', kelompok: 'C', aspek: 'Adaptasi lingkungan kerja dan budaya masyarakat',
    teks: 'Bagaimana Anda menyesuaikan diri dengan lingkungan kerja baru serta karakteristik budaya masyarakat yang dilayani (termasuk bahasa dan kebiasaan lokal)?',
    rubrik: {
      '10-29': 'Tidak menunjukkan kesediaan beradaptasi; mempersoalkan budaya atau kebiasaan masyarakat tanpa sikap profesional.',
      '30-49': 'Menyatakan siap beradaptasi secara umum tanpa pemahaman konteks budaya masyarakat setempat.',
      '50-69': 'Menyebut cara adaptasi dasar; kaitan budaya dengan pelayanan belum jelas.',
      '70-89': 'Menjelaskan strategi adaptasi konkret: mengenal lingkungan, belajar budaya dan bahasa lokal, pendekatan lintas budaya dalam pelayanan.',
      '90-100': 'Strategi adaptasi matang dan berpengalaman: menghormati budaya, komunikasi kontekstual, pelibatan tokoh masyarakat atau keluarga, tetap objektif dan profesional.',
    } },
  { id: 'iw-16', kelompok: 'D', aspek: 'Pemahaman standar pelayanan profesi',
    teks: 'Sebutkan standar pelayanan atau standar kompetensi yang menjadi acuan pekerjaan sesuai profesi Anda, dan bagaimana Anda menerapkannya.',
    rubrik: {
      '10-29': 'Tidak mengetahui standar pelayanan atau standar kompetensi profesi; jawaban bertentangan dengan standar.',
      '30-49': 'Mengetahui nama standar secara umum tanpa isi; penerapan tidak dijelaskan.',
      '50-69': 'Menyebut standar dengan benar sebagian; penerapan masih global.',
      '70-89': 'Menyebut standar profesi dengan tepat (standar kompetensi, SOP, standar pelayanan) dan penerapan operasional nyata.',
      '90-100': 'Penguasaan standar lengkap dan mutakhir disertai contoh penerapan (layanan berbasis standar, evaluasi hasil) dan kesadaran pemutakhiran standar.',
    } },
  { id: 'iw-17', kelompok: 'D', aspek: 'Penerapan SOP dan keselamatan pasien',
    teks: 'Jelaskan langkah keselamatan pasien yang wajib Anda jaga dalam pekerjaan sehari-hari sesuai profesi Anda.',
    rubrik: {
      '10-29': 'Tidak memahami konsep keselamatan pasien; langkah yang disebut justru membahayakan pasien.',
      '30-49': 'Mengetahui istilah keselamatan pasien tanpa langkah praktis; penerapan tidak dijelaskan.',
      '50-69': 'Menyebut beberapa langkah benar (mis. identifikasi pasien), tetapi belum lengkap.',
      '70-89': 'Menjelaskan langkah keselamatan pasien utama secara tepat (identifikasi, komunikasi efektif, keamanan obat, kepastian prosedur, pencegahan infeksi dan jatuh) sesuai profesi.',
      '90-100': 'Penguasaan menyeluruh sesuai standar akreditasi: bidang-bidang keselamatan pasien, pelaporan insiden, budaya tidak menyalahkan, dan contoh nyata pencegahan.',
    } },
  { id: 'iw-18', kelompok: 'D', aspek: 'Penanganan masalah sesuai kewenangan',
    teks: 'Ceritakan masalah pelayanan yang pernah Anda tangani dan bagaimana Anda memutuskan solusi sesuai kewenangan profesi Anda.',
    rubrik: {
      '10-29': 'Tidak mampu menjelaskan penyelesaian masalah; mengambil tindakan di luar kewenangan tanpa konsultasi atau rujukan.',
      '30-49': 'Menyebut masalah umum; proses pengambilan keputusan tidak jelas dan tidak berbasis standar.',
      '50-69': 'Menjelaskan masalah dan solusi cukup tepat; batas kewenangan belum eksplisit.',
      '70-89': 'Menjelaskan analisis masalah sistematis, keputusan berbasis standar, dan konsultasi atau rujukan sesuai kewenangan.',
      '90-100': 'Pemecahan masalah unggul: identifikasi akar masalah, keputusan tepat waktu sesuai kewenangan, kolaborasi dan rujukan benar, dokumentasi, dan evaluasi hasil.',
    } },
  { id: 'iw-19', kelompok: 'D', aspek: 'Dokumentasi dan rekam medis',
    teks: 'Apa prinsip dokumentasi pelayanan atau rekam medis yang benar sesuai profesi Anda, dan mengapa dokumentasi penting bagi mutu dan perlindungan hukum?',
    rubrik: {
      '10-29': 'Mengabaikan dokumentasi; menyebut prinsip yang bertentangan dengan standar rekam medis.',
      '30-49': 'Menyebut pentingnya dokumentasi secara umum tanpa prinsip teknis.',
      '50-69': 'Menyebut prinsip pokok (tepat waktu, akurat), tetapi kaitan dengan mutu dan hukum belum lengkap.',
      '70-89': 'Menjelaskan prinsip dokumentasi (akurat, tepat waktu, lengkap, terverifikasi) dan fungsinya bagi mutu, kontinuitas layanan, dan perlindungan hukum.',
      '90-100': 'Pemahaman komprehensif: standar rekam medis (kelengkapan, kerahasiaan), rekam medis elektronik, dampak terhadap mutu dan klaim, serta pengalaman menjaga kualitas dokumentasi.',
    } },
  { id: 'iw-20', kelompok: 'D', aspek: 'Peningkatan mutu pelayanan',
    teks: 'Bagaimana kontribusi Anda terhadap peningkatan mutu pelayanan di unit kerja? Sebutkan contoh nyata.',
    rubrik: {
      '10-29': 'Memandang peningkatan mutu bukan tanggung jawabnya; tidak ada gagasan kontribusi.',
      '30-49': 'Menyebut peningkatan mutu secara normatif tanpa pemahaman mekanisme (indikator, pelaporan insiden).',
      '50-69': 'Menyebut kontribusi sederhana; belum memahami siklus mutu dan indikator.',
      '70-89': 'Menjelaskan kontribusi nyata: kepatuhan indikator mutu, pelaporan insiden, partisipasi tim mutu, dan perubahan kecil yang terukur.',
      '90-100': 'Kontribusi mutu sistematis: memahami siklus mutu, indikator area kerja, analisis akar masalah, contoh perbaikan berdampak terukur, dan budaya mutu berkelanjutan.',
    } },
  { id: 'iw-21', kelompok: 'E', aspek: 'Kesiapan sesuai kebutuhan fasilitas',
    teks: 'Jelaskan pemahaman Anda terhadap fungsi fasilitas tempat Anda dilamar (Dinas Kesehatan, Rumah Sakit, atau Puskesmas) dan kontribusi profesi Anda di dalamnya.',
    rubrik: {
      '10-29': 'Tidak memahami fungsi fasilitas yang dilamar; kontribusi profesi tidak dikenal.',
      '30-49': 'Mengetahui fungsi secara sangat umum; kontribusi profesi belum nyata.',
      '50-69': 'Menjelaskan fungsi utama fasilitas dengan benar; kontribusi profesi masih umum.',
      '70-89': 'Menjelaskan fungsi fasilitas (Dinkes: manajemen dan penguatan program; RS: layanan rujukan kuratif; Puskesmas: upaya kesehatan masyarakat dan pengelolaan UKP) beserta kontribusi profesi secara operasional.',
      '90-100': 'Pemahaman menyeluruh: fungsi fasilitas dalam sistem rujukan dan manajemen program, kontribusi profesi lintas program (promotif-preventif-kuratif-rehabilitatif), dan kesiapan kontribusi konkret di unit formasi.',
    } },
  { id: 'iw-22', kelompok: 'E', aspek: 'Penanganan kondisi kedaruratan',
    teks: 'Ceritakan penanganan kondisi kedaruratan yang pernah Anda hadapi sesuai kompetensi profesi Anda, termasuk batas kewenangan dan rujukan.',
    rubrik: {
      '10-29': 'Tidak mampu menjelaskan penanganan gawat darurat; tindakan yang disebut membahayakan pasien atau di luar kompetensi.',
      '30-49': 'Pengetahuan gawat darurat lemah; langkah tidak sistematis dan rujukan tidak disebut.',
      '50-69': 'Menjelaskan penanganan dasar cukup tepat; batas kewenangan dan rujukan kurang eksplisit.',
      '70-89': 'Menjelaskan respons darurat sistematis: penilaian cepat, tindakan awal sesuai kompetensi, stabilisasi, dan rujukan yang tepat.',
      '90-100': 'Kompetensi darurat unggul: protokol sesuai profesi, pengamanan situasi, komunikasi tim dan rujukan tepat waktu, dokumentasi, dan pembelajaran setelah kejadian.',
    } },
  { id: 'iw-23', kelompok: 'E', aspek: 'Batas kewenangan dan tanggung jawab profesional',
    teks: 'Bagaimana Anda bersikap ketika diminta atau didorong melakukan tindakan yang di luar kewenangan profesi Anda, misalnya oleh atasan atau permintaan pasien?',
    rubrik: {
      '10-29': 'Menyatakan akan tetap melaksanakan tindakan di luar kewenangan; tidak menyadari risiko hukum dan keselamatan.',
      '30-49': 'Menolak secara normatif tanpa pemahaman dasar dan cara komunikasinya.',
      '50-69': 'Menyatakan menolak dengan alasan yang benar, tetapi cara komunikasi dan alternatif solusi belum jelas.',
      '70-89': 'Menolak dengan dasar regulasi dan profesi yang tepat, menjelaskan risiko, dan menawarkan alternatif (konsultasi, rujukan, tindakan sesuai kewenangan).',
      '90-100': 'Sikap profesional penuh: komunikasi asertif dan sopan, dasar regulasi kewenangan profesi, dokumentasi, dan alternatif pelayanan yang tetap menjaga keselamatan pasien serta hubungan kerja.',
    } },
  { id: 'iw-24', kelompok: 'E', aspek: 'Kesiapan wilayah keterbatasan SDM dan sarana prasarana',
    teks: 'Apakah Anda siap bekerja di wilayah atau kondisi dengan keterbatasan SDM dan sarana prasarana? Jelaskan strategi Anda menjaga mutu pelayanan dalam kondisi tersebut.',
    rubrik: {
      '10-29': 'Menolak atau menganggap kondisi terbatas sebagai alasan menurunkan mutu; tidak ada strategi.',
      '30-49': 'Menyatakan siap secara normatif; strategi menjaga mutu tidak konkret.',
      '50-69': 'Menyebut strategi dasar; pemahaman konteks wilayah kerja luas atau terbatas kurang.',
      '70-89': 'Kesiapan jelas dengan strategi nyata: prioritas pelayanan, kreativitas sarpras, sinergi tim dan rujukan, serta pengembangan mandiri.',
      '90-100': 'Kesiapan strategis berpengalaman: adaptasi sarpras, manajemen sumber daya, pemanfaatan rujukan termasuk telekonsultasi, pemberdayaan tim atau kader, dan standar mutu tetap terjaga.',
    } },
  { id: 'iw-25', kelompok: 'E', aspek: 'Pengembangan kompetensi dan keberlanjutan pelayanan',
    teks: 'Bagaimana rencana Anda mengembangkan kompetensi profesional berkelanjutan, dan bagaimana Anda memandang kontribusi Anda terhadap keberlanjutan pelayanan kesehatan instansi ini?',
    rubrik: {
      '10-29': 'Tidak ada rencana pengembangan diri; memandang kontribusi semata sebagai kewajiban jangka pendek.',
      '30-49': 'Rencana umum tanpa target atau mekanisme; kontribusi keberlanjutan belum terpikir.',
      '50-69': 'Rencana pengembangan cukup jelas (pelatihan, penilaian periodik); kontribusi keberlanjutan masih umum.',
      '70-89': 'Rencana pengembangan terstruktur (pembelajaran berkelanjutan, penilaian periodik, pelatihan, mentoring) disertai kontribusi jangka panjang yang realistis.',
      '90-100': 'Rencana pengembangan unggul dan terukur disertai komitmen keberlanjutan pelayanan: kompetensi sesuai kebutuhan unit formasi, transfer pengetahuan ke tim, dan visi pelayanan selaras program kesehatan daerah.',
    } },
];
const INSTRUMEN_KELOMPOK = {
  A: 'A. Aspek Umum dan Motivasi',
  B: 'B. Integritas, Etika, dan Profesionalisme',
  C: 'C. Kompetensi Interpersonal dan Pelayanan Publik',
  D: 'D. Kompetensi Teknis dan Pelaksanaan Pekerjaan',
  E: 'E. Kompetensi Spesifik dan Kesiapan Penugasan',
};
/* Pilihan nilai resmi (kelipatan 10) dan kategori otomatis per rentang */
const SCORE_CHOICES = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const scoreCategory = (v) => {
  if (v == null) return null;
  if (v >= 90) return { label: 'Sangat Baik', cls: 'badge-green' };
  if (v >= 70) return { label: 'Baik', cls: 'badge-blue' };
  if (v >= 50) return { label: 'Cukup', cls: 'badge-orange' };
  if (v >= 30) return { label: 'Kurang', cls: 'badge-red' };
  return { label: 'Sangat Kurang', cls: 'badge-red' };
};

// Unit formasi contoh (dari tabel contoh pengguna). Seed hanya bila tabel
// units masih kosong; UNIQUE(name) mencegah duplikat unit formasi.
const SEED_UNITS = [
  ['un-ami', 'RSUD Aji Muhammad Idris'],
  ['un-dr', 'RSUD Dayaku Raja'],
  ['un-pkm', 'UPTD Puskesmas'],
  ['un-psc', 'PSC 119'],
];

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
  n_nilai_total: (r.n_nilai_total == null ? 0 : Number(r.n_nilai_total)), // jumlah nilai (semua penilai)
  n_final: (r.n_final == null ? 0 : Number(r.n_final)),                   // penilaian difinalisasi
});
const mapMyApplicant = (r) => ({
  id: r.id, name: r.name, username: r.username, photo: r.photo || null,
  email: r.email || '', phone: r.phone || '', address: r.address || '',
  education: r.education || '', biodata_completed: !!r.biodata_completed,
  unit_id: r.unit_id, unit_name: r.unit_name,
  assignment_id: r.assignment_id || null, scheduled_at: r.scheduled_at || null,
  n_dinilai: (r.n_dinilai == null ? 0 : Number(r.n_dinilai)),
  status_penilaian: r.status_penilaian || 'draft',
  finalized_at: r.finalized_at || null,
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
  // DDL pernyataan-demi-pernyataan dengan isolasi kegagalan: satu pernyataan
  // yang gagal (mis. indeks pada tabel warisan milik modul lain) TIDAK
  // mematikan seluruh koneksi — aplikasi tetap hidup selama tabel inti siap.
  let ddlErr = null;
  for (const stmt of DDL_STATEMENTS) {
    try {
      await this.query(stmt);
    } catch (e) {
      console.warn('[DDL] dilewati:', (e && e.message || e));
      if (!ddlErr) ddlErr = e;
    }
  }
  const wajib = ['users', 'questions', 'wawancara_scores', 'wawancara_assessments'];
  for (const t of wajib) {
    const r = await this.query(
      "SELECT count(*)::int AS n FROM information_schema.tables " +
      "WHERE table_schema = $1 AND table_name = $2", [DB_SCHEMA, t]);
    if (!r.rows[0].n) {
      throw new Error('Tabel inti ' + t + ' gagal disiapkan: ' +
        (ddlErr && ddlErr.message ? ddlErr.message : 'sebab tidak diketahui'));
    }
  }

  // Unit formasi + contoh penugasan awal (idempoten; seed hanya bila tabel
  // units kosong — unit yang dihapus superadmin tidak "hidup" kembali).
  // Diletakkan sebelum pemeriksaan users agar tetap dieksekusi pada database
  // yang sudah berisi data aplikasi.
  // Urutan seed PENTING: users lebih dulu karena examiner_unit_assignments
  // dan applicant_unit_assignments memiliki FOREIGN KEY ke users(id) —
  // pada database kosong segar, seed penugasan sebelum users selalu gagal FK.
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

  // Migrasi instrumen wawancara v2 — TANPA DELETE: tabel questions pada
  // database produksi dapat memuat soal warisan yang masih dirujuk FOREIGN KEY
  // oleh tabel skor warisan (ON DELETE CASCADE — menghapus soal akan ikut
  // menghapus data historis). Soal v2 (iw-01..iw-25) disisipkan dengan
  // upsert idempoten; aplikasi hanya membaca soal instrumen v2 (lihat
  // listQuestions). Soal warisan tetap tersimpan utuh.
  const nIW = (await this.query(
    "SELECT count(*)::int AS n FROM " + T + "questions WHERE id LIKE 'iw-%'")).rows[0].n;
  if (nIW !== INSTRUMEN_25.length) {
    for (let i = 0; i < INSTRUMEN_25.length; i++) {
      const x = INSTRUMEN_25[i];
      await this.query(
        'INSERT INTO ' + T + 'questions (id, text, category, created_at) ' +
        'VALUES ($1,$2,$3,$4) ' +
        'ON CONFLICT (id) DO UPDATE SET text = EXCLUDED.text, category = EXCLUDED.category',
        [x.id, x.teks, INSTRUMEN_KELOMPOK[x.kelompok].replace(/^[A-E]\. /, ''),
         daysAgo(0, 15 * 24 - (i + 1) * 3)]);
    }
  }

  const insA = multiInsert('assignments',
    ['id', 'participant_id', 'interviewer_id', 'question_ids', 'created_at', 'updated_at'],
    ['question_ids'],
    [
      // Instrumen kini BAKU 25 soal untuk semua peserta; question_ids tidak
      // lagi dipilih per peserta (dibiarkan kosong, kolom hanya historis).
      { id: 'a-1', participant_id: 'u-andi', interviewer_id: 'u-siti',
        question_ids: [], created_at: daysAgo(2), updated_at: daysAgo(2) },
      { id: 'a-2', participant_id: 'u-dewi', interviewer_id: 'u-budi',
        question_ids: [], created_at: daysAgo(1), updated_at: daysAgo(1) },
    ]);
  await this.query(insA.text, insA.params);

  // Unit formasi + contoh penugasan awal (idempoten; seed hanya bila tabel
  // units kosong — unit yang dihapus superadmin tidak "hidup" kembali).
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
    // Hanya instrumen v2 (iw-01..iw-25) yang dianggap AKTIF. Soal warisan
    // platform lama yang masih ada di tabel questions (tidak boleh dihapus
    // karena dirujuk FK oleh data historis) tidak ikut ditampilkan.
    const res = await NeonDB.query(
      "SELECT id, text, category, created_at FROM " + DB_SCHEMA + ".questions " +
      "WHERE id LIKE 'iw-%' ORDER BY id");
    return res.rows.map(mapQuestion);
  },

  /* ================== INSTRUMEN & PENILAIAN WAWANCARA (v2, skala 10-100) ==================
     Instrumen BAKU 25 soal (5 kelompok A-E) — tidak di-CRUD lewat aplikasi agar
     terstandarisasi. Rubrik spesifik per soal berasal dari konstanta INSTRUMEN_25.
     Penilaian tersimpan per (peserta, pewawancara, pertanyaan) pada
     wawancara_scores: UNIQUE tiga kolom mencegah duplikasi, CHECK 10..100
     menolak nilai di luar rentang di level database, dan setiap pewawancara
     memiliki penilaian yang independen. Nilai akhir = total / 25, selalu
     dihitung ulang dari data yang tersimpan di database. Finalisasi hanya sah
     bila seluruh 25 pertanyaan telah bernilai. */

  /* Validasi nilai server-side: hanya bilangan bulat 10..100 kelipatan 10 */
  _validScore(v) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 10 || n > 100 || n % 10 !== 0) {
      throw new Error('Nilai tidak valid: hanya 10, 20, 30, 40, 50, 60, 70, 80, 90, atau 100 yang diperbolehkan (skala 10-100).');
    }
    return n;
  },

  /* Validasi hak menilai: pewawancara hanya pelamar pada unit penugasan
     aktifnya (interviewer dipaksa = sesi); superadmin penuh; peserta ditolak. */
  async _scoreAccess(participant_id) {
    const u = requireActor();
    if (u.role === 'pewawancara') {
      await assertExaminerCanAccess(participant_id);
      return u;
    }
    if (u.role !== 'superadmin') {
      throw new Error('Akses ditolak: penilaian hanya untuk Pewawancara dan Superadmin.');
    }
    return u;
  },

  /* Muat baris penilaian (peserta × pewawancara) — null bila belum ada */
  async _getAssessmentRow(participant_id, interviewer_id) {
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.wawancara_assessments ' +
      'WHERE participant_id = $1 AND interviewer_id = $2 LIMIT 1',
      [participant_id, interviewer_id]);
    return res.rows[0] || null;
  },

  /* Progres & nilai dari data yang TERSIMPAN (otoritatif, bukan cache UI) */
  async _assessmentProgress(participant_id, interviewer_id) {
    const res = await NeonDB.query(
      'SELECT count(*)::int AS n, COALESCE(sum(score),0)::int AS total, ' +
      'COALESCE(ROUND(avg(score)::numeric, 2), 0)::float8 AS avg ' +
      'FROM ' + DB_SCHEMA + '.wawancara_scores ' +
      'WHERE participant_id = $1 AND interviewer_id = $2',
      [participant_id, interviewer_id]);
    const r = res.rows[0];
    return { n: Number(r.n || 0), total: Number(r.total || 0), avg: Number(r.avg || 0) };
  },

  /* Daftar peserta tanggung jawab (unit penugasan aktif) + progres penilaian
     milik penilai (pewawancara = sesi; superadmin = idnya sendiri). Data
     progres pewawancara lain untuk Superadmin diambil via
     listAssessmentSummaries dan digabungkan di tampilan. */
  async listCandidates() {
    const u = requireActor();
    if (u.role === 'peserta') {
      throw new Error('Akses ditolak: menu Penilaian Wawancara hanya untuk Pewawancara dan Superadmin.');
    }
    const params = [u.id];
    let where = '';
    if (u.role === 'pewawancara') {
      where = 'AND aua.unit_id IN (SELECT unit_id FROM ' + DB_SCHEMA + '.examiner_unit_assignments ' +
        "WHERE examiner_id = $1 AND status = 'aktif')";
    }
    const res = await NeonDB.query(
      'SELECT us.id, us.name, us.username, us.photo, us.email, us.phone, us.biodata_completed, ' +
      'aua.unit_id, un.name AS unit_name, ap.nama_formasi, ap.kode_formasi, ' +
      'a.scheduled_at, ' +
      'COALESCE((SELECT count(*)::int FROM ' + DB_SCHEMA + '.wawancara_scores s ' +
      'WHERE s.participant_id = us.id AND s.interviewer_id = $1), 0) AS n_dinilai, ' +
      'COALESCE((SELECT sum(s.score) FROM ' + DB_SCHEMA + '.wawancara_scores s ' +
      'WHERE s.participant_id = us.id AND s.interviewer_id = $1), 0)::int AS total_nilai, ' +
      'asm.status AS status_penilaian, asm.finalized_at ' +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_profiles ap ON ap.applicant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.assignments a ON a.participant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.wawancara_assessments asm ' +
      'ON asm.participant_id = us.id AND asm.interviewer_id = $1 ' +
      "WHERE us.role = 'peserta' " + where +
      ' ORDER BY us.name', params);
    return res.rows.map(r => ({
      id: r.id, name: r.name, username: r.username, photo: r.photo || null,
      email: r.email || '', phone: r.phone || '',
      biodata_completed: !!r.biodata_completed,
      unit_id: r.unit_id, unit_name: r.unit_name,
      nama_formasi: r.nama_formasi || '', kode_formasi: r.kode_formasi || '',
      scheduled_at: r.scheduled_at || null,
      n_dinilai: Number(r.n_dinilai || 0), total_nilai: Number(r.total_nilai || 0),
      status_penilaian: r.status_penilaian || 'draft',
      finalized_at: r.finalized_at || null,
    }));
  },

  /* Ringkasan penilaian per (peserta × pewawancara) — role-aware:
     superadmin → seluruh penilaian (pemantauan & rekapitulasi)
     pewawancara → hanya penilaiannya sendiri
     peserta → hanya penilaian FINAL atas dirinya */
  async listAssessmentSummaries() {
    const u = requireActor();
    const params = [];
    let where = '';
    if (u.role === 'pewawancara') {
      params.push(u.id);
      where = 'WHERE s.interviewer_id = $1';
    } else if (u.role === 'peserta') {
      params.push(u.id);
      where = 'WHERE s.participant_id = $1 AND a.status = ' + "'final'";
    }
    const res = await NeonDB.query(
      'SELECT s.participant_id, s.interviewer_id, ' +
      'us_p.name AS participant_name, us_p.username AS participant_username, ' +
      'us_p.photo AS participant_photo, us_w.name AS interviewer_name, ' +
      'count(*)::int AS n_dinilai, sum(s.score)::int AS total_nilai, ' +
      'ROUND(avg(s.score)::numeric, 2)::float8 AS avg_nilai, ' +
      'a.status AS status_penilaian, a.finalized_at, a.updated_at AS last_save, a.notes ' +
      'FROM ' + DB_SCHEMA + '.wawancara_scores s ' +
      'JOIN ' + DB_SCHEMA + '.users us_p ON us_p.id = s.participant_id ' +
      'JOIN ' + DB_SCHEMA + '.users us_w ON us_w.id = s.interviewer_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.wawancara_assessments a ' +
      'ON a.participant_id = s.participant_id AND a.interviewer_id = s.interviewer_id ' +
      where + ' GROUP BY s.participant_id, s.interviewer_id, us_p.name, us_p.username, ' +
      'us_p.photo, us_w.name, a.status, a.finalized_at, a.updated_at, a.notes ' +
      'ORDER BY us_p.name, us_w.name', params);
    return res.rows.map(r => ({
      participant_id: r.participant_id, interviewer_id: r.interviewer_id,
      participant_name: r.participant_name || '', participant_username: r.participant_username || '',
      participant_photo: r.participant_photo || null, interviewer_name: r.interviewer_name || '',
      n_dinilai: Number(r.n_dinilai || 0), total_nilai: Number(r.total_nilai || 0),
      avg_nilai: r.avg_nilai == null ? null : Number(r.avg_nilai),
      status_penilaian: r.status_penilaian || 'draft',
      finalized_at: r.finalized_at || null, last_save: r.last_save || null,
      notes: r.notes || '',
    }));
  },

  /* Satu penilaian lengkap: identitas peserta, formasi, 25 pertanyaan (id),
     nilai tersimpan, status, catatan, dan progres. Akses: pewawancara hanya
     penilaian atas nama dirinya untuk pelamar unit penugasannya; peserta
     hanya penilaian final dirinya; superadmin penuh. */
  async getAssessment(participant_id, interviewer_id) {
    const u = requireActor();
    if (u.role === 'peserta') {
      if (participant_id !== u.id) {
        throw new Error('Akses ditolak: peserta hanya dapat melihat hasil dirinya.');
      }
      interviewer_id = interviewer_id || null;
    } else if (u.role === 'pewawancara') {
      if (interviewer_id !== u.id) {
        throw new Error('Akses ditolak: Anda hanya dapat membuka penilaian atas nama Anda sendiri.');
      }
      await assertExaminerCanAccess(participant_id);
    } else if (u.role !== 'superadmin') {
      throw new Error('Akses ditolak.');
    }
    const pesertaRes = await NeonDB.query(
      'SELECT us.id, us.name, us.username, us.photo, us.email, us.phone, us.address, ' +
      'us.education, us.biodata_completed, aua.unit_id, un.name AS unit_name, ' +
      'ap.nama_formasi, ap.kode_formasi, ap.jenis_tenaga, ap.profesi, ap.no_registrasi ' +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_profiles ap ON ap.applicant_id = us.id ' +
      'WHERE us.id = $1 LIMIT 1', [participant_id]);
    if (!pesertaRes.rows[0]) throw new Error('Peserta tidak ditemukan.');
    const questionsRes = await NeonDB.query(
      'SELECT id, text, category FROM ' + DB_SCHEMA + '.questions ORDER BY id');
    const scoresRes = await NeonDB.query(
      'SELECT question_id, score FROM ' + DB_SCHEMA + '.wawancara_scores ' +
      'WHERE participant_id = $1 AND interviewer_id = $2',
      [participant_id, interviewer_id]);
    const scores = {};
    scoresRes.rows.forEach(r => { scores[r.question_id] = Number(r.score); });
    const row = await this._getAssessmentRow(participant_id, interviewer_id);
    const progress = await this._assessmentProgress(participant_id, interviewer_id);
    const p = pesertaRes.rows[0];
    return {
      peserta: {
        id: p.id, name: p.name, username: p.username, photo: p.photo || null,
        email: p.email || '', phone: p.phone || '', address: p.address || '',
        education: p.education || '', biodata_completed: !!p.biodata_completed,
        unit_id: p.unit_id || null, unit_name: p.unit_name || null,
        nama_formasi: p.nama_formasi || '', kode_formasi: p.kode_formasi || '',
        jenis_tenaga: p.jenis_tenaga || '', profesi: p.profesi || '',
        no_registrasi: p.no_registrasi || '',
      },
      questions: questionsRes.rows.map(mapQuestion),
      scores: scores,
      assessment: row ? {
        status: row.status || 'draft', finalized_at: row.finalized_at || null,
        notes: row.notes || '', updated_at: row.updated_at,
      } : null,
      progress: progress,
    };
  },

  /* Simpan penilaian: nilai per pertanyaan (upsert UNIQUE peserta×pewawancara×
     soal) + catatan. Validasi berlapis: nilai harus 10..100 kelipatan 10,
     id pertanyaan harus ada di master (anti-tamper), pewawancara dipaksa
     menilai atas nama dirinya pada pelamar unit penugasannya. Penilaian yang
     sudah FINAL terkunci bagi pewawancara; Superadmin dapat mengoreksi
     (setiap perubahan tercatat di audit log). Mengembalikan progres baru
     yang dihitung ulang dari database. */
  async saveAssessment({ participant_id, interviewer_id, scores, notes }) {
    const u = await this._scoreAccess(participant_id);
    if (u.role === 'pewawancara') interviewer_id = u.id;
    if (!interviewer_id) throw new Error('Pewawancara penilai harus ditentukan.');

    const row = await this._getAssessmentRow(participant_id, interviewer_id);
    const isFinal = !!(row && row.status === 'final');

    const qRes = await NeonDB.query('SELECT id FROM ' + DB_SCHEMA + '.questions');
    const validQ = new Set(qRes.rows.map(r => r.id));
    const pairs = [];
    const input = scores || {};
    Object.keys(input).forEach(qid => {
      if (!validQ.has(qid)) {
        throw new Error('Pertanyaan tidak dikenal: ' + qid + '. Nilai hanya dapat disimpan untuk pertanyaan instrumen resmi.');
      }
      pairs.push([qid, this._validScore(input[qid])]);
    });

    let corrected = false;
    let oldVals = {};
    if (isFinal) {
      if (u.role !== 'superadmin') {
        throw new Error('Penilaian ini sudah difinalisasi dan tidak dapat diubah oleh Pewawancara. ' +
          'Ajukan permohonan koreksi kepada Superadmin.');
      }
      corrected = true;
      // Nilai lama dibaca SEBELUM penulisan agar audit log mencatat old → new
      if (pairs.length) {
        const oldRes = await NeonDB.query(
          'SELECT question_id, score FROM ' + DB_SCHEMA + '.wawancara_scores ' +
          'WHERE participant_id = $1 AND interviewer_id = $2 AND question_id = ANY($3)',
          [participant_id, interviewer_id, pairs.map(([q]) => q)]);
        oldRes.rows.forEach(r => { oldVals[r.question_id] = Number(r.score); });
      }
    }

    for (const [qid, score] of pairs) {
      await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.wawancara_scores ' +
        '(id, participant_id, interviewer_id, question_id, score, created_at, updated_at) ' +
        'VALUES ($1,$2,$3,$4,$5,NOW(),NOW()) ' +
        'ON CONFLICT (participant_id, interviewer_id, question_id) DO UPDATE SET ' +
        'score = EXCLUDED.score, updated_at = NOW()',
        [uid(), participant_id, interviewer_id, qid, score]);
    }
    if (!row) {
      await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.wawancara_assessments ' +
        '(id, participant_id, interviewer_id, status, notes, created_at, updated_at) ' +
        "VALUES ($1,$2,$3,'draft',$4,NOW(),NOW()) " +
        'ON CONFLICT (participant_id, interviewer_id) DO UPDATE SET ' +
        'notes = EXCLUDED.notes, updated_at = NOW()',
        [uid(), participant_id, interviewer_id, notes || '']);
    } else {
      await NeonDB.query(
        'UPDATE ' + DB_SCHEMA + '.wawancara_assessments SET notes = $3, updated_at = NOW() ' +
        'WHERE participant_id = $1 AND interviewer_id = $2',
        [participant_id, interviewer_id, notes !== undefined ? notes : (row.notes || '')]);
    }
    // Catatan koreksi nilai final (Superadmin) — nilai lama → nilai baru
    if (corrected && pairs.length) {
      auditLog('assessment_correct', 'wawancara_scores', participant_id + '/' + interviewer_id,
        { participant_id, interviewer_id,
          nilai_dikoreksi: pairs.map(([q, v]) => q + ': ' +
            (oldVals[q] !== undefined ? oldVals[q] : '-') + ' → ' + v),
          oleh: u.username });
    } else {
      auditLog('assessment_save', 'wawancara_scores', participant_id + '/' + interviewer_id,
        { participant_id, interviewer_id, jumlah_nilai: pairs.length, oleh: u.username });
    }
    return await this._assessmentProgress(participant_id, interviewer_id);
  },

  /* Finalisasi: hanya sah bila tepat 25 pertanyaan telah bernilai (dicek di
     database, bukan di frontend). Pewawancara memfinalisasi penilaiannya
     sendiri; superadmin atas nama pewawancara mana pun. */
  async finalizeAssessment({ participant_id, interviewer_id }) {
    const u = await this._scoreAccess(participant_id);
    if (u.role === 'pewawancara') interviewer_id = u.id;
    if (!interviewer_id) throw new Error('Pewawancara penilai harus ditentukan.');
    const progress = await this._assessmentProgress(participant_id, interviewer_id);
    if (progress.n < 25) {
      throw new Error('Finalisasi ditolak: baru ' + progress.n + '/25 pertanyaan dinilai. ' +
        'Nilai seluruh 25 pertanyaan terlebih dahulu.');
    }
    const row = await this._getAssessmentRow(participant_id, interviewer_id);
    if (row) {
      await NeonDB.query(
        'UPDATE ' + DB_SCHEMA + '.wawancara_assessments ' +
        "SET status = 'final', finalized_at = NOW(), updated_at = NOW() " +
        'WHERE participant_id = $1 AND interviewer_id = $2',
        [participant_id, interviewer_id]);
    } else {
      await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.wawancara_assessments ' +
        "(id, participant_id, interviewer_id, status, finalized_at, notes, created_at, updated_at) " +
        "VALUES ($1,$2,$3,'final',NOW(),'',NOW(),NOW())",
        [uid(), participant_id, interviewer_id]);
    }
    auditLog('assessment_finalize', 'wawancara_assessments', participant_id + '/' + interviewer_id,
      { participant_id, interviewer_id, total: progress.total, avg: progress.avg, oleh: u.username });
    return await this._assessmentProgress(participant_id, interviewer_id);
  },

  /* Buka finalisasi (Superadmin saja) untuk koreksi — tercatat di audit log */
  async reopenAssessment(participant_id, interviewer_id) {
    const u = requireSuperadmin();
    const row = await this._getAssessmentRow(participant_id, interviewer_id);
    if (!row || row.status !== 'final') throw new Error('Penilaian ini tidak sedang berstatus final.');
    await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.wawancara_assessments ' +
      "SET status = 'draft', finalized_at = NULL, updated_at = NOW() " +
      'WHERE participant_id = $1 AND interviewer_id = $2',
      [participant_id, interviewer_id]);
    auditLog('assessment_reopen', 'wawancara_assessments', participant_id + '/' + interviewer_id,
      { participant_id, interviewer_id, oleh: u.username });
    return true;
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

  /* Penugasan lama (pemilihan soal per peserta) TIDAK DIGUNAKAN LAGI:
     instrumen kini baku 25 soal untuk semua peserta. Baris assignments tetap
     dipertahankan untuk jadwal/informasi; saveAssignment lama dihapus. */

  /* RESULTS (LEGACY/HISTORIS) — dibaca hanya untuk data historis sebelum
     migrasi instrumen (Ekspor JSON). Penilaian aktif memakai tabel
     wawancara_scores/wawancara_assessments — tidak ada penulisan baru. */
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
      'a.id AS assignment_row_id, a.scheduled_at, ' +
      'COALESCE((SELECT count(*)::int FROM ' + DB_SCHEMA + '.wawancara_scores s ' +
      'WHERE s.participant_id = us.id), 0) AS n_nilai_total, ' +
      'COALESCE((SELECT count(*)::int FROM ' + DB_SCHEMA + '.wawancara_assessments x ' +
      "WHERE x.participant_id = us.id AND x.status = 'final'), 0) AS n_final " +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'LEFT JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.assignments a ON a.participant_id = us.id ' +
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
      'a.id AS assignment_id, a.scheduled_at, ' +
      'COALESCE((SELECT count(*)::int FROM ' + DB_SCHEMA + '.wawancara_scores s ' +
      'WHERE s.participant_id = us.id AND s.interviewer_id = $1), 0) AS n_dinilai, ' +
      'asm.status AS status_penilaian, asm.finalized_at ' +
      'FROM ' + DB_SCHEMA + '.users us ' +
      'JOIN ' + DB_SCHEMA + '.applicant_unit_assignments aua ON aua.applicant_id = us.id ' +
      'JOIN ' + DB_SCHEMA + '.units un ON un.id = aua.unit_id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.assignments a ON a.participant_id = us.id ' +
      'LEFT JOIN ' + DB_SCHEMA + '.wawancara_assessments asm ' +
      'ON asm.participant_id = us.id AND asm.interviewer_id = $1 ' +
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

  /* ================== IMPOR MASSAL PROFIL PELAMAR (CSV) ==================
     Fitur Upload Massal CSV (khusus Superadmin). Validasi berjalan di dua
     lapis: frontend (format berkas + aturan isian) dan lapisan API/SQL yang
     selalu MEMBACA ULANG keadaan database (akun, profil, master unit) sebelum
     memutuskan status per baris — sehingga keputusan duplikat dan master
     selalu berbasis data terkini, bukan cache UI. Penulisan per baris
     dilakukan dalam SATU statement SQL (data-modifying CTE) agar atomik:
     gagal di tengah baris tidak meninggalkan akun tanpa profil. Foto TIDAK
     disentuh proses impor (kebijakan perbarui pun mempertahankan photo). */

  /* Normalisasi satu baris CSV (header template resmi) → field profil
     TEST-INT + validasi format cerminan form manual. Mengembalikan
     { data, err } — err = pesan kesalahan pertama atau null. */
  _applicantNormalizeRow(row, opts) {
    opts = opts || {};
    const g = (k) => String(row[k] === undefined || row[k] === null ? '' : row[k]).trim();
    const pick = (v, OPTS, label) => {
      if (!v) return { v: '', err: '' };
      const hit = OPTS.find(o => o.toLowerCase() === v.toLowerCase());
      return hit ? { v: hit, err: '' } : { v: v, err: label + ' "' + v + '" tidak sesuai pilihan (' + OPTS.join(', ') + ').' };
    };
    const err = (m) => ({ data: null, err: m });

    // Nama lengkap: wajib, minimal 3 karakter (sama dengan form manual).
    const full_name = g('nama_lengkap');
    if (!full_name) return err('Nama lengkap belum diisi.');
    if (full_name.length < 3) return err('Nama minimal 3 karakter.');

    // NIK: 16 digit bila diisi (sama dengan form manual).
    const nik = g('nik');
    if (nik && !/^\d{16}$/.test(nik)) return err('NIK tidak valid (harus tepat 16 digit angka).');

    const email = g('email');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err('Email tidak valid.');

    const hp = g('nomor_hp');
    if (hp && (hp.match(/\d/g) || []).length < 8) return err('No. HP minimal 8 digit angka.');

    const lahir = g('tanggal_lahir');
    if (lahir) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(lahir)) return err('Format tanggal lahir salah (gunakan YYYY-MM-DD).');
      const d = new Date(lahir + 'T00:00:00');
      if (isNaN(d.getTime())) return err('Tanggal lahir bukan tanggal yang valid.');
      if (d.getTime() > Date.now()) return err('Tanggal lahir tidak boleh di masa depan.');
    }

    const lulus = g('tahun_lulus');
    if (lulus && !/^\d{4}$/.test(lulus)) return err('Tahun lulus harus 4 digit angka.');

    let ipk = g('ipk');
    if (ipk) {
      ipk = ipk.replace(',', '.');
      const n = Number(ipk);
      if (Number.isNaN(n) || n < 0 || n > 4) return err('IPK harus angka 0-4 (mis. 3.75).');
    }

    const jk = pick(g('jenis_kelamin'), JENIS_KELAMIN_OPTS, 'Jenis kelamin');
    if (jk.err) return err(jk.err);
    const agm = pick(g('agama'), AGAMA_OPTS, 'Agama');
    if (agm.err) return err(agm.err);
    const kawin = pick(g('status_perkawinan'), STATUS_KAWIN_OPTS, 'Status perkawinan');
    if (kawin.err) return err(kawin.err);
    const edu = pick(g('pendidikan_terakhir'), PENDIDIKAN_OPTS, 'Pendidikan terakhir');
    if (edu.err) return err(edu.err);
    const jt = pick(g('jenis_tenaga'), JENIS_TENAGA_OPTS, 'Jenis tenaga');
    if (jt.err) return err(jt.err);

    // Unit penempatan: harus ada di master units (is_active) bila diisi.
    const unitName = g('unit_penempatan');

    // Gelar depan + gelar belakang digabung ke satu kolom gelar (database
    // hanya memiliki satu kolom gelar, sama seperti form manual).
    const gelarParts = [g('gelar_depan'), g('gelar_belakang')].filter(Boolean);
    const gelar = gelarParts.join(', ').slice(0, 100);

    const cap = (v, n) => v.slice(0, n);
    return { data: {
      full_name: cap(full_name, 150), gelar: gelar,
      nik: cap(nik, 20), tempat_lahir: cap(g('tempat_lahir'), 100),
      tanggal_lahir: lahir, jenis_kelamin: jk.v, agama: agm.v,
      status_perkawinan: kawin.v, alamat: cap(g('alamat'), 500),
      no_hp: cap(hp, 30), email: cap(email, 150),
      pendidikan_terakhir: edu.v, institusi: cap(g('institusi_pendidikan'), 150),
      program_studi: cap(g('program_studi'), 120), tahun_lulus: lulus,
      ipk: ipk, jenis_tenaga: jt.v, profesi: cap(g('profesi'), 150),
      nomor_str: cap(g('nomor_str'), 60), str_berlaku: cap(g('masa_berlaku_str'), 60),
      pengalaman_kerja: cap(g('pengalaman_kerja'), 2000),
      pelatihan_sertifikasi: cap(g('riwayat_pelatihan'), 2000),
      kompetensi: cap(g('kompetensi_keahlian'), 2000),
      no_registrasi: cap(g('nomor_registrasi'), 60),
      kode_formasi: cap(g('kode_formasi'), 60), nama_formasi: cap(g('nama_formasi'), 150),
      info_tambahan: cap(g('informasi_tambahan'), 2000),
      unit_penempatan: unitName,
    }, err: null };
  },

  /* Muat keadaan database untuk keputusan impor: profil existing (NIK /
     no_registrasi), seluruh username (lowercase), dan master unit aktif. */
  async _applicantImportState(niks, regs) {
    const T = DB_SCHEMA + '.';
    const profRes = await NeonDB.query(
      'SELECT p.applicant_id, p.full_name, p.nik, p.no_registrasi ' +
      'FROM ' + T + 'applicant_profiles p ' +
      "WHERE (p.nik <> '' AND p.nik = ANY($1)) OR (p.no_registrasi <> '' AND p.no_registrasi = ANY($2)) " +
      'LIMIT 5000', [niks.length ? niks : ['\u0000empty'], regs.length ? regs : ['\u0000empty']]);
    const accRes = await NeonDB.query('SELECT lower(username) AS u FROM ' + T + 'users');
    const unitRes = await NeonDB.query(
      'SELECT id, name FROM ' + T + 'units WHERE is_active = TRUE ORDER BY name');
    const byNik = {}, byReg = {};
    profRes.rows.forEach(r => {
      const nik = (r.nik || '').trim(), reg = (r.no_registrasi || '').trim();
      if (nik && !byNik[nik]) byNik[nik] = r;
      if (reg && !byReg[reg]) byReg[reg] = r;
    });
    return {
      profilesByNik: byNik, profilesByReg: byReg,
      usernames: new Set(accRes.rows.map(r => r.u)),
      units: unitRes.rows,
      unitsLower: new Map(unitRes.rows.map(r => [r.name.trim().toLowerCase(), r])),
    };
  },

  /* Pratinjau impor: validasi + deteksi duplikat TANPA menulis apa pun.
     Mengembalikan status per baris (VALID/INVALID/DUPLIKAT), rencana aksi
     (insert/update/skip), ringkasan, dan daftar master unit saat ini. */
  async applicantImportCheck(rows, policy) {
    requireSuperadmin();
    const pol = policy === 'update' ? 'update' : 'skip';
    if (!Array.isArray(rows) || !rows.length) {
      throw new Error('Tidak ada baris data untuk diperiksa.');
    }
    if (rows.length > 1000) throw new Error('Maksimal 1000 baris per impor.');

    const norm = rows.map(r => this._applicantNormalizeRow(r.row || {}));
    const niks = [...new Set(norm.filter(x => !x.err && x.data.nik).map(x => x.data.nik))];
    const regs = [...new Set(norm.filter(x => !x.err && x.data.no_registrasi).map(x => x.data.no_registrasi))];
    const st = await this._applicantImportState(niks, regs);

    const seenNik = new Map(), seenReg = new Map();
    const out = []; const c = { total: rows.length, insert: 0, update: 0, skip: 0, invalid: 0 };
    for (let i = 0; i < rows.length; i++) {
      const lineNo = (rows[i].line_no !== undefined) ? rows[i].line_no : (i + 2);
      const d = norm[i].data, err0 = norm[i].err;
      let status = 'VALID', reason = '', dup = false, existing = null, action = 'insert';

      if (err0) {
        status = 'INVALID'; reason = err0; action = 'invalid';
        c.invalid++;
      } else {
        // Duplikat di dalam berkas: NIK / no_registrasi sama sudah dipakai baris lain.
        let dupFile = false;
        if (d.nik && seenNik.has(d.nik)) {
          dup = true; dupFile = true;
          reason = 'Duplikat di dalam berkas: NIK sama dengan baris ' + seenNik.get(d.nik) + '.';
        } else if (d.no_registrasi && seenReg.has(d.no_registrasi)) {
          dup = true; dupFile = true;
          reason = 'Duplikat di dalam berkas: nomor registrasi sama dengan baris ' + seenReg.get(d.no_registrasi) + '.';
        }
        if (!dup) {
          // Duplikat terhadap database: NIK identitas utama, lalu nomor registrasi.
          existing = (d.nik && st.profilesByNik[d.nik]) || (d.no_registrasi && st.profilesByReg[d.no_registrasi]) || null;
          if (existing) {
            dup = true;
            reason = 'Data sudah terdaftar: ' + (existing.full_name || existing.applicant_id) +
              (d.nik && st.profilesByNik[d.nik] ? ' (NIK ' + d.nik + ')' : '') + '.';
          }
        }
        if (dup) {
          status = 'DUPLIKAT';
          action = (existing && pol === 'update' && !dupFile) ? 'update' : 'skip';
          if (action === 'update') c.update++; else c.skip++;
        } else {
          if (d.unit_penempatan && !st.unitsLower.has(d.unit_penempatan.toLowerCase())) {
            status = 'INVALID'; action = 'invalid';
            reason = 'Unit penempatan "' + d.unit_penempatan + '" tidak ditemukan pada master unit (unit aktif: ' +
              st.units.map(x => x.name).join(', ') + ').';
          }
          if (status === 'VALID') { c.insert++; }
          else c.invalid++;
        }
        if (d.nik && !seenNik.has(d.nik)) seenNik.set(d.nik, lineNo);
        if (d.no_registrasi && !seenReg.has(d.no_registrasi)) seenReg.set(d.no_registrasi, lineNo);
      }
      out.push({ line_no: lineNo, status: status, action: action, reason: reason,
        full_name: d ? d.full_name : '', nik: d ? d.nik : '',
        no_registrasi: d ? d.no_registrasi : '',
        existing_name: existing ? (existing.full_name || '') : '' });
    }
    return { rows: out, summary: c, policy: pol,
      units: st.units.map(x => x.name) };
  },

  /* Impor massal: per baris SATU statement SQL (CTE atomik).
     - Baris baru  → buat akun peserta (username otomatis + sandi sementara)
       + profil + penempatan unit (bila diisi).
     - Duplikat    → kebijakan 'skip' = dilewati; 'update' = biodata diperbarui
       (photo dipertahankan) + penempatan unit diperbarui bila diisi.
     - Duplikat di dalam berkas selalu dilewati.
     Laporan lengkap + daftar akun baru dikembalikan untuk diunduh Superadmin;
     satu catatan audit batch mencatat ringkasan. */
  async applicantImport(rows, policy) {
    const me = requireSuperadmin();
    const pol = policy === 'update' ? 'update' : 'skip';
    if (!Array.isArray(rows) || !rows.length) {
      throw new Error('Tidak ada baris data untuk diimpor.');
    }
    if (rows.length > 1000) throw new Error('Maksimal 1000 baris per impor.');

    const norm = rows.map(r => this._applicantNormalizeRow(r.row || {}));
    const niks = [...new Set(norm.filter(x => !x.err && x.data.nik).map(x => x.data.nik))];
    const regs = [...new Set(norm.filter(x => !x.err && x.data.no_registrasi).map(x => x.data.no_registrasi))];
    const st = await this._applicantImportState(niks, regs);

    const T = DB_SCHEMA + '.';
    const seenNik = new Set(), seenReg = new Set(), usedUser = new Set(st.usernames);
    const out = []; const c = { total: rows.length, inserted: 0, updated: 0, skipped: 0, failed: 0 };
    const newAccounts = []; const unitUpdated = [];
    const rnd = (n) => {
      const CH = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
      const a = new Uint8Array(n); crypto.getRandomValues(a);
      return Array.from(a).map(x => CH[x % CH.length]).join('');
    };
    const mkUsername = (d) => {
      let base = (d.no_registrasi || '').toLowerCase().replace(/[^a-z0-9._-]/g, '');
      if (!base) base = d.full_name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
      if (!base) base = 'pelamar';
      let u = base.slice(0, 40), i = 1;
      while (usedUser.has(u)) { i++; u = base.slice(0, 36) + '-' + i; }
      usedUser.add(u);
      return u;
    };
    const unitIdFor = (d) => d.unit_penempatan
      ? (st.unitsLower.get(d.unit_penempatan.toLowerCase()) || null)
      : null;

    for (let i = 0; i < rows.length; i++) {
      const lineNo = (rows[i].line_no !== undefined) ? rows[i].line_no : (i + 2);
      const d0 = norm[i].data, err0 = norm[i].err;
      const push = (obj) => out.push(Object.assign({ line_no: lineNo }, obj));

      try {
        if (err0) throw new Error(err0);
        const d = d0;
        const dupFile = (d.nik && seenNik.has(d.nik)) || (d.no_registrasi && seenReg.has(d.no_registrasi));
        const existing = (d.nik && st.profilesByNik[d.nik]) || (d.no_registrasi && st.profilesByReg[d.no_registrasi]) || null;

        if (dupFile && !existing) {
          c.skipped++;
          push({ status: 'DILEWATI', reason: 'Duplikat di dalam berkas (identitas sama diproses pada baris lain).',
            applicant_id: null, username: '', password: '' });
        } else if (existing) {
          if (dupFile || pol === 'skip') {
            c.skipped++;
            push({ status: 'DILEWATI', reason: 'Data sudah terdaftar: ' + (existing.full_name || '') + '.',
              applicant_id: existing.applicant_id, username: '', password: '' });
          } else {
            // Kebijakan perbarui: biodata diperbarui, photo TIDAK disentuh,
            // unit penempatan diperbarui bila diisi pada CSV.
            const cols = ['full_name', 'gelar', 'nik', 'tempat_lahir', 'tanggal_lahir',
              'jenis_kelamin', 'agama', 'status_perkawinan', 'alamat', 'no_hp', 'email',
              'pendidikan_terakhir', 'institusi', 'program_studi', 'tahun_lulus', 'ipk',
              'jenis_tenaga', 'profesi', 'nomor_str', 'str_berlaku', 'pengalaman_kerja',
              'pelatihan_sertifikasi', 'kompetensi', 'no_registrasi', 'kode_formasi',
              'nama_formasi', 'info_tambahan'];
            const params = cols.map(k => d[k]);
            const sets = cols.map((k, j) => k + ' = $' + (j + 1)).join(', ');
            params.push(existing.applicant_id);
            const unit = unitIdFor(d);
            let sql;
            if (unit) {
              sql = 'WITH prof AS (UPDATE ' + T + 'applicant_profiles SET ' + sets +
                ", updated_at = NOW() WHERE applicant_id = $" + params.length + ' RETURNING applicant_id) ' +
                ', un AS (INSERT INTO ' + T + 'applicant_unit_assignments ' +
                '(id, applicant_id, unit_id, assigned_by, created_at, updated_at) ' +
                'VALUES ($' + (params.length + 1) + ', (SELECT applicant_id FROM prof), $' + (params.length + 2) +
                ', $' + (params.length + 3) + ', NOW(), NOW()) ' +
                'ON CONFLICT (applicant_id) DO UPDATE SET unit_id = EXCLUDED.unit_id, ' +
                'assigned_by = EXCLUDED.assigned_by, updated_at = NOW()) ' +
                'SELECT applicant_id FROM prof';
              params.push(uid(), unit.id, me.id);
            } else {
              sql = 'UPDATE ' + T + 'applicant_profiles SET ' + sets +
                ', updated_at = NOW() WHERE applicant_id = $' + params.length +
                ' RETURNING applicant_id';
            }
            const res = await NeonDB.query(sql, params);
            if (!res.rows.length) throw new Error('Profil tidak ditemukan saat pembaruan.');
            c.updated++;
            if (unit) unitUpdated.push(existing.applicant_id);
            push({ status: 'DIPERBARUI', reason: '', applicant_id: res.rows[0].applicant_id,
              username: '', password: '' });
          }
        } else {
          // Baris baru: validasi master unit lalu buat akun + profil + unit
          // dalam SATU statement (atomik per baris).
          const unit = unitIdFor(d);
          if (d.unit_penempatan && !unit) {
            throw new Error('Unit penempatan "' + d.unit_penempatan + '" tidak ditemukan pada master unit.');
          }
          const username = mkUsername(d);
          const password = rnd(8);
          const COLS = ['full_name', 'gelar', 'nik', 'tempat_lahir', 'tanggal_lahir',
            'jenis_kelamin', 'agama', 'status_perkawinan', 'alamat', 'no_hp', 'email',
            'pendidikan_terakhir', 'institusi', 'program_studi', 'tahun_lulus', 'ipk',
            'jenis_tenaga', 'profesi', 'nomor_str', 'str_berlaku', 'pengalaman_kerja',
            'pelatihan_sertifikasi', 'kompetensi', 'no_registrasi', 'kode_formasi',
            'nama_formasi', 'info_tambahan'];
          const accParams = [uid(), username, password, d.full_name, d.email];
          const pBase = accParams.length; // profil params mulai setelah akun
          const profPh = COLS.map(k => '$' + (pBase + 1 + COLS.indexOf(k)));
          const all = accParams.concat(COLS.map(k => d[k]), [me.id]);
          const profIdPh = '$' + (all.length + 1);
          all.push(uid());
          let sql = 'WITH acc AS (INSERT INTO ' + T + 'users ' +
            "(id, username, password, role, name, email, phone, address, education, photo, biodata_completed, created_at, updated_at) " +
            "VALUES ($1,$2,$3,'peserta',$4,$5,'','','',NULL,FALSE,NOW(),NOW()) RETURNING id) " +
            ', prof AS (INSERT INTO ' + T + 'applicant_profiles ' +
            '(id, applicant_id, photo, ' + COLS.join(', ') + ', created_by, created_at, updated_at) ' +
            'VALUES (' + profIdPh + ', (SELECT id FROM acc), NULL, ' + profPh.join(', ') +
            ', $' + (pBase + COLS.length + 1) + ', NOW(), NOW()) RETURNING applicant_id)';
          if (unit) {
            sql += ', un AS (INSERT INTO ' + T + 'applicant_unit_assignments ' +
              '(id, applicant_id, unit_id, assigned_by, created_at, updated_at) ' +
              'VALUES ($' + (all.length + 1) + ', (SELECT applicant_id FROM prof), $' + (all.length + 2) +
              ', $' + (all.length + 3) + ', NOW(), NOW()))';
            all.push(uid(), unit.id, me.id);
          }
          sql += ' SELECT applicant_id FROM prof';
          const res = await NeonDB.query(sql, all);
          c.inserted++;
          newAccounts.push({ username: username, password: password,
            full_name: d.full_name, no_registrasi: d.no_registrasi });
          push({ status: 'DITAMBAHKAN', reason: '', applicant_id: res.rows[0].applicant_id,
            username: username, password: '' });
        }
      } catch (e) {
        c.failed++;
        push({ status: 'GAGAL', reason: (e && e.message) || 'Baris gagal diimpor.',
          applicant_id: null, username: '', password: '' });
      }
      if (d0) {
        if (d0.nik) seenNik.add(d0.nik);
        if (d0.no_registrasi) seenReg.add(d0.no_registrasi);
      }
    }

    auditLog('applicant_import', 'applicant_profiles', null, {
      total: c.total, ditambahkan: c.inserted, diperbarui: c.updated,
      dilewati: c.skipped, gagal: c.failed, kebijakan: pol,
      akun_baru: newAccounts.map(a => a.username), unit_diperbarui: unitUpdated.length,
    });
    return { summary: c, rows: out, policy: pol, accounts: newAccounts,
      imported_at: new Date().toISOString().slice(0, 19).replace('T', ' ') };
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
    { id: 'pertanyaan', label: 'Instrumen Wawancara', icon: 'list',   title: 'Instrumen Wawancara' },
    { id: 'hasil',      label: 'Hasil Wawancara',  icon: 'chart',     title: 'Hasil Tes Wawancara' },
  ],
  pewawancara: [
    { id: 'dashboard', label: 'Dashboard',            icon: 'dashboard', title: 'Dashboard Pewawancara' },
    { id: 'peserta',   label: 'Peserta Tes',          icon: 'users',     title: 'Peserta Tes' },
    { id: 'penilaian', label: 'Penilaian Wawancara',  icon: 'clipboard', title: 'Penilaian Wawancara' },
    { id: 'profil',    label: 'Profil Pelamar',       icon: 'idcard',    title: 'Profil Pelamar' },
    { id: 'master',    label: 'Instrumen Wawancara',  icon: 'list',      title: 'Instrumen Wawancara' },
  ],
  superadmin: [
    { id: 'dashboard',    label: 'Dashboard',              icon: 'dashboard',  title: 'Dashboard Superadmin' },
    { id: 'users',        label: 'Kelola Pengguna',        icon: 'users',      title: 'Kelola Pengguna' },
    { id: 'penilaian',    label: 'Penilaian Wawancara',    icon: 'clipboard',  title: 'Penilaian Wawancara' },
    { id: 'results',      label: 'Hasil Wawancara',        icon: 'chart',      title: 'Hasil & Rekapitulasi Wawancara' },
    { id: 'questions',    label: 'Instrumen Wawancara',    icon: 'list',       title: 'Instrumen Wawancara' },
    { id: 'examiners',    label: 'Pengaturan Pewawancara', icon: 'unit',       title: 'Pengaturan Pewawancara & Unit Formasi' },
    { id: 'distribusi',   label: 'Distribusi Pelamar',     icon: 'distribusi', title: 'Distribusi Pelamar per Unit Formasi' },
    { id: 'profil',       label: 'Profil Pelamar',         icon: 'idcard',     title: 'Profil Pelamar' },
    { id: 'participants', label: 'Data Peserta',           icon: 'user',       title: 'Data Peserta' },
    { id: 'export',       label: 'Ekspor Data',            icon: 'download',   title: 'Ekspor Data' },
  ],
};

/* Peta rubrik instrumen (id → item) untuk tampilan soal + rubrik penilaian */
const INSTR_MAP = {};
INSTRUMEN_25.forEach(x => { INSTR_MAP[x.id] = x; });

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
    if (v === 'profil')       return profilView(c, item.title);
    if (v === 'participants') return adminPeserta(c, item.title);
    if (v === 'penilaian')    return pcPenilaian(c, item.title);
    if (v === 'results')      return adminResults(c, item.title);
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
  const summaries = await API.listAssessmentSummaries(); // hanya penilaian FINAL dirinya
  const finals = summaries.filter(s => s.status_penilaian === 'final');
  const best = finals.length
    ? finals.reduce((a, b) => (b.avg_nilai != null && (a == null || b.avg_nilai > a) ? b.avg_nilai : a), null)
    : null;

  c.innerHTML = pageHead(title, '') +
    '<div class="grid-stats">' +
      '<div class="stat"><div class="stat-ic si-blue">' + icon('user') + '</div>' +
        '<div class="stat-body"><div class="stat-val">' + (me.biodata_completed ? 'Lengkap' : 'Belum') + '</div>' +
        '<div class="stat-lbl">Status Biodata</div></div></div>' +
      '<div class="stat"><div class="stat-ic si-navy">' + icon('list') + '</div>' +
        '<div class="stat-body"><div class="stat-val">25</div>' +
        '<div class="stat-lbl">Instrumen Wawancara (soal)</div></div></div>' +
      '<div class="stat"><div class="stat-ic si-orange">' + icon('clipboard') + '</div>' +
        '<div class="stat-body"><div class="stat-val">' + finals.length + '</div>' +
        '<div class="stat-lbl">Penilaian Difinalisasi</div></div></div>' +
      '<div class="stat"><div class="stat-ic si-green">' + icon('chart') + '</div>' +
        '<div class="stat-body"><div class="stat-val">' + (best != null ? best : '-') + '</div>' +
        '<div class="stat-lbl">Nilai Akhir (tertinggi, skala 10-100)</div></div></div>' +
    '</div>' +
    '<div class="card"><h2 class="card-title">Panduan Peserta</h2>' +
    '<ol class="steps">' +
      '<li>Lengkapi <b>Biodata</b> beserta unggahan <b>foto profil</b> (wajib).</li>' +
      '<li>Kenali 25 pertanyaan pada menu <b>Instrumen Wawancara</b> — instrumen baku untuk semua peserta.</li>' +
      '<li>Ikuti sesi wawancara sesuai jadwal; pewawancara menilai setiap pertanyaan dengan skala 10-100.</li>' +
      '<li>Pantau <b>Hasil Wawancara</b> — nilai per pertanyaan, nilai akhir (rata-rata 25 soal), dan catatan tampil setelah penilaian difinalisasi.</li>' +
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

/* Halaman Instrumen Wawancara (baca-saja, untuk peserta/pewawancara/superadmin):
   25 pertanyaan baku dalam 5 kelompok A-E, masing-masing dengan rubrik
   penilaian spesifik 5 rentang (10-29 ... 90-100). Rubrik dari konstanta
   INSTRUMEN_25; daftar soal dari tabel questions (id) agar tepat 25 aktif. */
async function instrumenView(c, title, noteText) {
  const questions = await API.listQuestions();
  const byId = {};
  questions.forEach(q => { byId[q.id] = q; });

  const rubrikRow = (band, text) =>
    '<tr><td class="rub-band">' + esc(band) + '</td><td>' + esc(text) + '</td></tr>';

  const groups = ['A', 'B', 'C', 'D', 'E'].map(k => {
    const items = INSTRUMEN_25.filter(x => x.kelompok === k && byId[x.id]);
    const cards = items.map(x => {
      const r = x.rubrik;
      return '<div class="instr-card">' +
        '<div class="instr-head"><span class="sr-no">' + x.id.replace('iw-', '') + '</span>' +
          '<span class="chip">' + esc(x.aspek) + '</span></div>' +
        '<p class="instr-q">' + esc(x.teks) + '</p>' +
        '<details class="rubric"><summary>' + icon('list', 14) + ' Rubrik penilaian (10-100)</summary>' +
          '<div class="table-wrap"><table class="table rub-table"><tbody>' +
            rubrikRow('10-29 · Sangat Kurang', r['10-29']) +
            rubrikRow('30-49 · Kurang', r['30-49']) +
            rubrikRow('50-69 · Cukup', r['50-69']) +
            rubrikRow('70-89 · Baik', r['70-89']) +
            rubrikRow('90-100 · Sangat Baik', r['90-100']) +
          '</tbody></table></div>' +
        '</details>' +
      '</div>';
    }).join('');
    return '<div class="instr-group"><h3 class="instr-group-title">' +
      esc(INSTRUMEN_KELOMPOK[k]) + '</h3>' + (cards ||
      '<p class="muted small">Soal kelompok ini tidak tersedia pada master database.</p>') + '</div>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<h2 class="card-title">Instrumen Wawancara — 25 Pertanyaan Baku</h2>' +
      '<p class="muted small">Instrumen baku seleksi tenaga medis dan tenaga kesehatan pada fasilitas ' +
      'pelayanan kesehatan pemerintah (Dinas Kesehatan, Rumah Sakit, Puskesmas). ' +
      (noteText || 'Penilaian dilakukan pewawancara dengan skala 10-100 per pertanyaan; ' +
        'nilai akhir adalah rata-rata 25 pertanyaan.') + '</p>' +
      '<p class="hint">Skala nilai: 10-29 Sangat Kurang · 30-49 Kurang · 50-69 Cukup · 70-89 Baik · 90-100 Sangat Baik. ' +
      'Total nilai minimal 250, maksimal 2.500 (25 × 10-100).</p>' +
    '</div>' +
    (questions.length === 25
      ? groups
      : '<div class="banner banner-orange">' + icon('error', 16) +
        ' Peringatan: master database memuat ' + questions.length + ' pertanyaan (seharusnya 25). ' +
        'Hubungi Superadmin untuk menjalankan migrasi instrumen.</div>');
}

async function pesertaQuestions(c, title) {
  return instrumenView(c, title,
    'Sebagai peserta, Anda dapat mempelajari cakupan instrumen. Nilai dinilai pewawancara saat sesi wawancara.');
}

async function pesertaHasil(c, title) {
  const me = state.user;
  const summaries = await API.listAssessmentSummaries(); // hanya FINAL (filter di API)

  if (!summaries.length) {
    c.innerHTML = pageHead(title) + emptyState('chart', 'Hasil belum tersedia',
      'Hasil tampil di sini setelah pewawancara menyelesaikan dan memfinalisasi penilaian Anda.');
    return;
  }

  const cards = summaries.map(s => {
    const kat = scoreCategory(s.avg_nilai);
    return '<div class="card">' +
      '<div class="rs-main">' +
        '<div><span class="rs-num">' + (s.avg_nilai != null ? s.avg_nilai : '-') + '</span>' +
        '<span class="rs-cap">Nilai Akhir (rata-rata 25 pertanyaan, skala 10-100)</span></div>' +
        '<div class="rs-status">' + (kat ? '<span class="badge ' + kat.cls + '">' + esc(kat.label) + '</span>' : '') + '</div>' +
      '</div>' +
      '<div class="rs-meta">' +
        '<p><span>Pewawancara:</span> ' + esc(s.interviewer_name) + '</p>' +
        '<p><span>Jumlah pertanyaan dinilai:</span> ' + s.n_dinilai + '/25</p>' +
        '<p><span>Total nilai:</span> ' + s.total_nilai + ' (min 250 · maks 2.500)</p>' +
        '<p><span>Difinalisasi:</span> ' + (s.finalized_at ? fmtDate(s.finalized_at) : '-') + '</p>' +
      '</div>' +
      '<div class="card"><h3 class="card-title">Catatan Pewawancara</h3>' +
        '<p class="small">' + (s.notes ? esc(s.notes) : '<i class="muted">Tidak ada catatan.</i>') + '</p></div>' +
    '</div>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="banner banner-blue">' + icon('check', 16) +
    ' Hanya penilaian yang sudah difinalisasi pewawancara yang tampil di halaman ini.</div>' + cards;
}

/* ==== BAGIAN 3 ==== */

/* ============================== VIEW PEWAWANCARA ============================== */

async function pcDashboard(c, title) {
  const me = state.user;
  const [units, applicants] = await Promise.all([
    API.listMyUnits(), API.listMyApplicants(),
  ]);
  const belum = applicants.filter(a => a.n_dinilai === 0).length;
  const berjalan = applicants.filter(a => a.n_dinilai > 0 && a.status_penilaian !== 'final').length;
  const sudah = applicants.filter(a => a.status_penilaian === 'final').length;
  const totalNilaiAll = applicants.reduce((acc, a) => acc + (a.n_dinilai ? a.total_nilai : 0), 0);
  const nNilaiAll = applicants.reduce((acc, a) => acc + a.n_dinilai, 0);
  const avgAll = nNilaiAll ? Math.round((totalNilaiAll / nNilaiAll) * 100) / 100 : null;

  const rows = applicants.map(p =>
    '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 36) + '<div><div class="cu-name">' + esc(p.name) + '</div>' +
      '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td><span class="chip">' + esc(p.unit_name) + '</span></td>' +
      '<td>' + (p.status_penilaian === 'final'
        ? '<span class="badge badge-green">Final</span>'
        : p.n_dinilai > 0
          ? '<span class="badge badge-orange">' + p.n_dinilai + '/25 terisi</span>'
          : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (p.n_dinilai ? p.total_nilai : '—') + '</td>' +
      '<td class="td-num">' + (p.n_dinilai
        ? Math.round((p.total_nilai / p.n_dinilai) * 100) / 100 : '—') + '</td>' +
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
      statCard('clock', 'si-navy', belum, 'Belum Dinilai') +
      statCard('clipboard', 'si-orange', berjalan, 'Penilaian Berjalan') +
      statCard('check', 'si-green', sudah, 'Penilaian Final') +
    '</div>' +
    '<div class="grid-stats">' +
      statCard('chart', 'si-navy', avgAll != null ? avgAll : '-', 'Rata-rata Nilai Per Soal (skala 10-100)') +
    '</div>' +
    '<div class="card"><h2 class="card-title">Ringkasan Pelamar Unit Anda</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Pelamar</th><th>Unit Formasi</th><th>Status Penilaian</th><th class="th-num">Total Nilai</th><th class="th-num">Rata-rata</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="5" class="muted">Belum ada pelamar pada unit Anda.</td></tr>') + '</tbody>' +
      '</table></div></div>';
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
      '<td>' + (p.scheduled_at ? fmtDate(p.scheduled_at) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (p.status_penilaian === 'final'
        ? '<span class="badge badge-green">Final · ' + p.n_dinilai + '/25</span>'
        : p.n_dinilai > 0
          ? '<span class="badge badge-orange">Berjalan · ' + p.n_dinilai + '/25</span>'
          : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-detail="' + p.id + '">' + icon('eye', 14) + ' Detail</button>' +
      '</div></td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<h2 class="card-title">Daftar Pelamar Unit Formasi</h2>' +
      '<p class="muted small">Menu ini <b>hanya untuk melihat</b> daftar peserta, identitas, formasi/profesi yang ' +
      'dilamar, dan status penilaian. <b>Tidak ada aksi pertanyaan maupun penilaian di menu ini</b> — ' +
      'seluruh penilaian dilakukan melalui menu <b>Penilaian Wawancara</b> (25 pertanyaan baku + pilihan nilai 10-100).</p>' +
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
          '<thead><tr><th>Pelamar</th><th>Biodata</th><th>Unit Formasi</th><th>Jadwal</th><th>Status Penilaian (Anda)</th><th style="width:230px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('users', 'Tidak ada pelamar pada filter ini',
          'Belum ada pelamar yang ditempatkan Superadmin pada unit terpilih.')) +
    '</div>';

  if (units.length > 1) {
    $('#pc-unit-filter').addEventListener('change', () => renderView());
  }
  $$('button[data-detail]', c).forEach(btn =>
    btn.addEventListener('click', () => openApplicantDetail(btn.dataset.detail)));
}

/* Detail peserta (baca-saja): identitas, formasi/profesi, dan status penilaian.
   Tidak menampilkan pertanyaan maupun form penilaian — penilaian hanya di menu
   Penilaian Wawancara. */
async function openApplicantDetail(pid) {
  let p, summaries;
  try {
    // getAssessment memvalidasi akses + menyertakan unit formasi & profil formasi
    const a = await API.getAssessment(pid, state.user.id);
    p = Object.assign({}, a.peserta);
    summaries = await API.listAssessmentSummaries();
  } catch (err) {
    toast(err.message || 'Akses ditolak.', 'error');
    return;
  }
  const mine = summaries.find(s => s.participant_id === pid && s.interviewer_id === state.user.id);
  const others = summaries.filter(s => s.participant_id === pid && s.interviewer_id !== state.user.id);

  const otherRows = others.map(s =>
    '<p><span>' + esc(s.interviewer_name) + ':</span> ' +
    (s.status_penilaian === 'final'
      ? '<span class="badge badge-green">Final</span> · '
      : '') + s.n_dinilai + '/25 dinilai' +
    (s.avg_nilai != null ? ' · rata-rata ' + s.avg_nilai : '') + '</p>').join('');

  openModal({
    title: 'Detail Peserta',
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
        '<p><span>Unit Formasi:</span> ' + (p.unit_name ? esc(p.unit_name) : '—') + '</p>' +
      '</div>' +
      '<div style="margin-top:12px"><h4 class="card-title">Formasi / Profesi yang Dilamar</h4>' +
      '<p class="small">' + (p.nama_formasi
        ? esc(p.nama_formasi) + (p.kode_formasi ? ' (' + esc(p.kode_formasi) + ')' : '') +
          (p.jenis_tenaga ? ' · ' + esc(p.jenis_tenaga) : '') + (p.profesi ? ' · ' + esc(p.profesi) : '')
        : '<i class="muted">Belum ada profil formasi (lengkapi melalui menu Profil Pelamar).</i>') + '</p></div>' +
      '<div style="margin-top:12px"><h4 class="card-title">Status Penilaian</h4>' +
      '<div class="detail-meta">' +
        '<p><span>Penilaian Anda:</span> ' + (mine
          ? (mine.status_penilaian === 'final' ? '<span class="badge badge-green">Final</span> · ' : '<span class="badge badge-orange">Draft</span> · ') +
            mine.n_dinilai + '/25 dinilai' + (mine.avg_nilai != null ? ' · rata-rata sementara ' + mine.avg_nilai : '')
          : '<span class="badge badge-gray">Belum ada penilaian</span>') + '</p>' +
        (otherRows ? otherRows : '') +
      '</div></div>',
    footer: '<button type="button" class="btn btn-primary" data-close>Tutup</button>',
  });
}

async function pcMaster(c, title) {
  return instrumenView(c, title,
    'Gunakan menu Penilaian Wawancara untuk memberi nilai 10-100 pada setiap pertanyaan.');
}

/* ==================== MENU PENILAIAN WAWANCARA (pusat tunggal) ====================
   Satu-satunya pusat pelaksanaan wawancara dan penilaian (pewawancara &
   superadmin): daftar peserta tanggung jawab, identitas & formasi, seluruh 25
   pertanyaan baku beserta rubrik penilaian, pilihan nilai 10-100, kategori
   otomatis per pertanyaan, progres penilaian, total & rata-rata sementara,
   tombol simpan, dan tombol finalisasi (gate 25/25 divalidasi di server). */

async function pcPenilaian(c, title) {
  const me = state.user;
  const pid = state.penilaianPid;
  if (pid) {
    try {
      return await renderPenilaianForm(c, title, pid);
    } catch (err) {
      state.penilaianPid = null;
      toast(err.message || 'Gagal membuka penilaian.', 'error');
    }
  }

  const candidates = await API.listCandidates();
  const summaries = me.role === 'superadmin' ? await API.listAssessmentSummaries() : [];
  const byPid = {};
  summaries.forEach(s => {
    if (!byPid[s.participant_id]) byPid[s.participant_id] = [];
    byPid[s.participant_id].push(s);
  });

  const rows = candidates.map(p => {
    const others = (byPid[p.id] || []).filter(s => s.interviewer_id !== me.id);
    const othersTxt = others.length
      ? others.map(s => esc(s.interviewer_name) + ' ' + s.n_dinilai + '/25' +
          (s.status_penilaian === 'final' ? ' (final)' : '')).join(' · ')
      : '';
    return '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 36) + '<div><div class="cu-name">' + esc(p.name) + '</div>' +
      '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td><span class="chip">' + esc(p.unit_name || '—') + '</span></td>' +
      '<td>' + (p.nama_formasi ? esc(p.nama_formasi) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (p.status_penilaian === 'final'
        ? '<span class="badge badge-green">Final · ' + p.n_dinilai + '/25</span>'
        : p.n_dinilai > 0
          ? '<span class="badge badge-orange">Draft · ' + p.n_dinilai + '/25</span>'
          : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (p.n_dinilai ? p.total_nilai : '—') + '</td>' +
      '<td class="td-num">' + (p.n_dinilai ? Math.round((p.total_nilai / p.n_dinilai) * 100) / 100 : '—') + '</td>' +
      (me.role === 'superadmin' ? '<td class="pen-others">' + (othersTxt || '<span class="muted">—</span>') + '</td>' : '') +
      '<td><button type="button" class="btn btn-primary btn-sm" data-open="' + p.id + '">' +
        icon('clipboard', 14) + ' Buka Penilaian</button></td>' +
    '</tr>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<h2 class="card-title">Pilih Peserta untuk Dinilai</h2>' +
      '<p class="muted small">Pusat tunggal pelaksanaan wawancara dan penilaian: seluruh 25 pertanyaan baku ' +
      'beserta rubrik, pilihan nilai 10-100 per pertanyaan, kategori otomatis, progres, total &amp; rata-rata, dan finalisasi. ' +
      (me.role === 'superadmin'
        ? 'Sebagai Superadmin, Anda dapat menilai atau mengoreksi peserta mana pun — setiap perubahan penilaian final tercatat pada Audit Log.'
        : 'Anda hanya melihat peserta pada unit formasi penugasan aktif Anda; penilaian Anda tersimpan independen dari pewawancara lain.') + '</p>' +
      (candidates.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Peserta</th><th>Unit Formasi</th><th>Formasi</th><th>Status Penilaian (Anda)</th><th class="th-num">Total</th><th class="th-num">Rata-rata</th>' +
          (me.role === 'superadmin' ? '<th>Penilaian Pewawancara</th>' : '') + '<th style="width:170px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('clipboard', 'Belum ada peserta tanggung jawab',
          me.role === 'pewawancara'
            ? 'Belum ada pelamar pada unit formasi penugasan aktif Anda. Hubungi Superadmin melalui menu Distribusi Pelamar.'
            : 'Belum ada pelamar terdaftar.')) +
    '</div>';

  $$('button[data-open]', c).forEach(btn =>
    btn.addEventListener('click', () => {
      state.penilaianPid = btn.dataset.open;
      renderView();
    }));
}

/* Halaman penilaian satu peserta: seluruh 25 pertanyaan + rubrik + pilihan
   nilai 10-100 + ringkasan progres/total/rata-rata + simpan + finalisasi. */
async function renderPenilaianForm(c, title, pid) {
  const me = state.user;
  const a = await API.getAssessment(pid, me.id);
  const p = a.peserta;
  const st = {
    pid: pid,
    scores: Object.assign({}, a.scores),
    notes: a.assessment ? (a.assessment.notes || '') : '',
    status: a.assessment ? a.assessment.status : 'draft',
  };
  const locked = st.status === 'final' && me.role !== 'superadmin';

  const globalNo = {};
  a.questions.forEach((q, i) => { globalNo[q.id] = i + 1; });

  const questionBlock = (q) => {
    const item = INSTR_MAP[q.id];
    const cur = st.scores[q.id];
    const kat = scoreCategory(cur);
    const r = item ? item.rubrik : null;
    const bandLabel = (band) => scoreCategory(
      band === '10-29' ? 10 : band === '30-49' ? 30 : band === '50-69' ? 50 : band === '70-89' ? 70 : 90).label;
    const rubTable = r
      ? '<div class="table-wrap"><table class="table rub-table"><tbody>' +
        Object.keys(r).map(band =>
          '<tr><td class="rub-band">' + esc(band) + ' · ' + esc(bandLabel(band)) + '</td><td>' +
          esc(r[band]) + '</td></tr>').join('') +
        '</tbody></table></div>'
      : '<p class="muted small">Rubrik tidak tersedia untuk soal ini.</p>';
    return '<div class="score-row">' +
      '<div class="sr-text">' +
        '<div><span class="sr-no">' + globalNo[q.id] + '</span>' +
          '<span class="chip">' + esc(item ? item.aspek : q.category) + '</span>' +
          '<span class="badge ' + (typeof cur === 'number' && kat ? kat.cls : 'badge-gray') + '" id="kat-' + q.id + '">' +
          (typeof cur === 'number' ? cur + (kat ? ' · ' + kat.label : '') : 'Belum dinilai') + '</span></div>' +
        '<p>' + esc(q.text) + '</p>' +
      '</div>' +
      '<div class="sr-score">' +
        '<div class="score-choices" data-q="' + q.id + '">' +
        SCORE_CHOICES.map(v =>
          '<button type="button" class="score-btn' + (cur === v ? ' selected' : '') + '" data-v="' + v + '"' +
          (locked ? ' disabled' : '') + '>' + v + '</button>').join('') +
        '</div>' +
        (locked
          ? '<p class="hint">Penilaian final — terkunci untuk Pewawancara' +
            (me.role === 'superadmin' ? '. Sebagai Superadmin Anda dapat mengoreksi (tercatat di Audit Log).' : '.') + '</p>'
          : '') +
        '<details class="rubric"><summary>' + icon('list', 14) + ' Rubrik penilaian pertanyaan ini</summary>' +
          rubTable + '</details>' +
      '</div>' +
    '</div>';
  };

  const byKelompok = ['A', 'B', 'C', 'D', 'E'].map(k => {
    const items = a.questions.filter(q => INSTR_MAP[q.id] && INSTR_MAP[q.id].kelompok === k);
    if (!items.length) return '';
    return '<div class="instr-group"><h3 class="instr-group-title">' +
      esc(INSTRUMEN_KELOMPOK[k]) + '</h3>' +
      items.map(questionBlock).join('') + '</div>';
  }).join('');

  const statBlock = (ic, cls, idv, idl, val, lbl) =>
    '<div class="stat"><div class="stat-ic ' + cls + '">' + icon(ic) + '</div>' +
      '<div class="stat-body"><div class="stat-val" id="' + idv + '">' + val + '</div>' +
      '<div class="stat-lbl" id="' + idl + '">' + lbl + '</div></div></div>';

  c.innerHTML = pageHead(title, '<button type="button" class="btn btn-ghost btn-sm" id="pen-back">' + icon('x', 14) + ' Kembali ke Daftar</button>') +
    '<div class="card">' +
      '<div class="card-row">' +
        '<div class="cell-user">' + avatarHTML(p, 44) + '<div>' +
          '<div class="cu-name">' + esc(p.name) + '</div>' +
          '<div class="cu-sub">@' + esc(p.username) +
          (p.unit_name ? ' · ' + esc(p.unit_name) : '') +
          (p.nama_formasi ? ' · Formasi: ' + esc(p.nama_formasi) + (p.kode_formasi ? ' (' + esc(p.kode_formasi) + ')' : '') : '') +
          (p.no_registrasi ? ' · Reg: ' + esc(p.no_registrasi) : '') + '</div>' +
        '</div></div>' +
        '<div class="text-right">' +
          (st.status === 'final'
            ? '<span class="badge badge-green">Penilaian Final' + (me.role === 'superadmin' ? ' — mode koreksi Superadmin' : '') + '</span>'
            : '<span class="badge badge-orange">Draft</span>') +
        '</div>' +
      '</div>' +
      '<p class="hint">Berikan <b>satu nilai 10-100 (kelipatan 10)</b> pada setiap pertanyaan; kategori tampil otomatis. ' +
      'Nilai akhir = total ÷ 25 (min 10, maks 100) dan hanya sah setelah seluruh 25 pertanyaan dinilai lalu difinalisasi. ' +
      'Nilai tersimpan di database — aman terhadap refresh halaman.</p>' +
    '</div>' +
    '<div class="score-summary-card">' +
      '<div class="grid-stats">' +
        statBlock('clipboard', 'si-blue', 'pen-n', 'pen-n-lbl', '0/25', 'Progres Penilaian') +
        statBlock('chart', 'si-navy', 'pen-total', 'pen-total-lbl', '0', 'Total Nilai Sementara') +
        statBlock('chart', 'si-orange', 'pen-avg', 'pen-avg-lbl', '-', 'Rata-rata Sementara') +
        statBlock('check', 'si-blue', 'pen-final', 'pen-final-lbl', 'Belum', 'Nilai Akhir (Total ÷ 25)') +
      '</div>' +
      '<div class="progress-line"><div class="progress-bar" id="pen-progress"></div></div>' +
    '</div>' +
    byKelompok +
    '<div class="card">' +
      '<div class="field field-full"><label for="pen-notes">Catatan Wawancara</label>' +
        '<textarea id="pen-notes" rows="3" placeholder="Catatan hasil wawancara: kelebihan, kekurangan, rekomendasi..." ' +
        (locked ? 'disabled' : '') + '>' + esc(st.notes) + '</textarea></div>' +
      '<div class="form-foot">' +
        '<button type="button" class="btn btn-primary" id="pen-save">' + icon('check', 16) + ' Simpan Penilaian</button>' +
        '<button type="button" class="btn btn-outline" id="pen-final-btn" disabled>' + icon('check', 16) + ' Finalisasi Penilaian</button>' +
        (st.status === 'final' && me.role === 'superadmin'
          ? '<button type="button" class="btn btn-danger" id="pen-reopen">' + icon('edit', 15) + ' Buka Finalisasi (koreksi)</button>'
          : '') +
      '</div>' +
    '</div>';

  bindPenilaianForm(pid, a, st, locked);
}

function bindPenilaianForm(pid, a, st, locked) {
  const me = state.user;
  const area = $('#content');

  const prog = () => {
    const vals = Object.values(st.scores).filter(v => typeof v === 'number');
    const n = vals.length;
    const total = vals.reduce((s, v) => s + v, 0);
    return { n, total, avg: n ? Math.round((total / n) * 100) / 100 : null };
  };

  const updateSummary = () => {
    const p = prog();
    $('#pen-n').textContent = p.n + '/25';
    $('#pen-total').textContent = String(p.total);
    $('#pen-avg').textContent = p.avg != null ? String(p.avg) : '-';
    $('#pen-final').textContent = p.n === 25 ? String(p.avg) : 'Belum';
    $('#pen-final-lbl').textContent = p.n === 25
      ? 'Nilai Akhir (Total ÷ 25)'
      : 'Nilai Akhir — baru ' + p.n + '/25 dinilai';
    const bar = $('#pen-progress');
    if (bar) bar.style.width = Math.round((p.n / 25) * 100) + '%';
    const fb = $('#pen-final-btn');
    if (fb) fb.disabled = p.n !== 25 || st.status === 'final';
    const fs = $('#pen-final-stat');
    if (fs) {
      fs.classList.remove('si-blue', 'si-green');
      fs.classList.add(p.n === 25 ? 'si-green' : 'si-blue');
    }
  };

  $$('.score-choices', area).forEach(box => {
    const qid = box.dataset.q;
    box.querySelectorAll('.score-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (locked) return;
        const v = Number(btn.dataset.v);
        if (st.scores[qid] === v) {
          delete st.scores[qid];
        } else {
          st.scores[qid] = v;
        }
        box.querySelectorAll('.score-btn').forEach(b =>
          b.classList.toggle('selected', Number(b.dataset.v) === st.scores[qid]));
        const badge = $('#kat-' + qid);
        const kat = scoreCategory(st.scores[qid]);
        badge.textContent = typeof st.scores[qid] === 'number'
          ? st.scores[qid] + (kat ? ' · ' + kat.label : '')
          : 'Belum dinilai';
        badge.className = 'badge ' + (typeof st.scores[qid] === 'number' && kat ? kat.cls : 'badge-gray');
        updateSummary();
      });
    });
  });
  updateSummary();

  $('#pen-back').addEventListener('click', () => {
    state.penilaianPid = null;
    renderView();
  });

  $('#pen-save').addEventListener('click', async () => {
    if (locked) return;
    try {
      const res = await API.saveAssessment({
        participant_id: pid,
        interviewer_id: me.id,
        scores: st.scores,
        notes: $('#pen-notes').value.trim(),
      });
      toast('Penilaian tersimpan ke database. Progres: ' + res.n + '/25 pertanyaan dinilai' +
        (res.n ? ' · total sementara ' + res.total : '') + '.', 'success');
      renderView(); // muat ulang dari database (nilai tersimpan permanen)
    } catch (err) {
      toast(err.message || 'Gagal menyimpan penilaian.', 'error');
    }
  });

  $('#pen-final-btn').addEventListener('click', async () => {
    const p = prog();
    if (p.n !== 25) {
      toast('Finalisasi ditolak: baru ' + p.n + '/25 pertanyaan dinilai. Nilai seluruh 25 pertanyaan terlebih dahulu.', 'error');
      return;
    }
    openModal({
      title: 'Konfirmasi Finalisasi Penilaian',
      body: '<p class="small">Finalisasi penilaian peserta <b>' + esc(a.peserta.name) + '</b>?' +
        '<br><br>Rincian: seluruh <b>25/25 pertanyaan dinilai</b> · total nilai <b>' + p.total +
        '</b> · nilai akhir <b>' + p.avg + '</b> (kategori ' +
        esc(scoreCategory(Math.round(p.avg) ? p.avg : 0) ? scoreCategory(p.avg).label : '') + ').' +
        '<br><br>Setelah difinalisasi, penilaian terkunci untuk Pewawancara dan langsung tampil pada peserta. ' +
        'Koreksi selanjutnya hanya melalui Superadmin dengan pencatatan Audit Log.</p>',
      footer:
        '<button type="button" class="btn btn-ghost" id="pf-no">Batal</button>' +
        '<button type="button" class="btn btn-primary" id="pf-yes">' + icon('check', 15) + ' Ya, Finalisasi</button>',
    });
    $('#pf-no').addEventListener('click', closeModal);
    $('#pf-yes').addEventListener('click', async () => {
      closeModal();
      try {
        const res = await API.finalizeAssessment({ participant_id: pid, interviewer_id: me.id });
        toast('Penilaian difinalisasi. Nilai akhir: ' + res.avg + ' (total ' + res.total + ').', 'success');
        renderView();
      } catch (err) {
        toast(err.message || 'Finalisasi gagal.', 'error');
        renderView();
      }
    });
  });

  const reopen = $('#pen-reopen');
  if (reopen) {
    reopen.addEventListener('click', () => {
      confirmDialog({
        title: 'Buka Finalisasi (Koreksi)',
        message: 'Buka finalisasi penilaian <b>' + esc(a.peserta.name) + '</b> atas nama <b>' +
          esc(me.name) + '</b>? Status kembali menjadi draf sehingga nilai dapat dikoreksi. ' +
          'Tindakan ini tercatat pada Audit Log.',
        okLabel: 'Buka Finalisasi',
        onOk: async () => {
          try {
            await API.reopenAssessment(pid, me.id);
            toast('Finalisasi dibuka. Penilaian dapat dikoreksi.', 'success');
            renderView();
          } catch (err) {
            toast(err.message || 'Gagal membuka finalisasi.', 'error');
          }
        },
      });
    });
  }
}

/* Detail hasil satu penilaian (Superadmin — Hasil & Rekapitulasi) */
async function openAssessmentDetail(summ) {
  const a = await API.getAssessment(summ.participant_id, summ.interviewer_id);
  const rows = a.questions.map((q, i) => {
    const v = a.scores[q.id];
    const kat = scoreCategory(v);
    return '<tr><td>' + (i + 1) + '</td><td>' + esc(q.text) + '</td>' +
      '<td class="td-num">' + (typeof v === 'number' ? v : '-') + '</td>' +
      '<td>' + (kat ? '<span class="badge ' + kat.cls + '">' + esc(kat.label) + '</span>' : '-') + '</td></tr>';
  }).join('');
  openModal({
    title: 'Detail Penilaian — ' + summ.participant_name + ' (oleh ' + summ.interviewer_name + ')',
    wide: true,
    body:
      '<div class="detail-meta">' +
        '<p><span>Peserta:</span> ' + esc(summ.participant_name) + ' (@' + esc(summ.participant_username) + ')</p>' +
        '<p><span>Pewawancara:</span> ' + esc(summ.interviewer_name) + '</p>' +
        '<p><span>Progres:</span> ' + summ.n_dinilai + '/25 pertanyaan dinilai</p>' +
        '<p><span>Total Nilai:</span> <b>' + summ.total_nilai + '</b> (min 250 · maks 2.500)</p>' +
        '<p><span>Nilai Akhir:</span> <b>' + (summ.avg_nilai != null ? summ.avg_nilai : '—') + '</b> (rata-rata 25 pertanyaan, skala 10-100)</p>' +
        '<p><span>Status:</span> ' + (summ.status_penilaian === 'final'
          ? '<span class="badge badge-green">Final</span>' + (summ.finalized_at ? ' · ' + fmtDate(summ.finalized_at) : '')
          : '<span class="badge badge-orange">Draft</span>') + '</p>' +
      '</div>' +
      '<div class="table-wrap" style="margin-top:14px"><table class="table">' +
      '<thead><tr><th style="width:44px">No</th><th>Pertanyaan</th><th class="th-num" style="width:80px">Nilai</th><th style="width:120px">Kategori</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div style="margin-top:14px"><h4 class="card-title">Catatan</h4>' +
      '<p class="small">' + (summ.notes ? esc(summ.notes) : '<i class="muted">Tidak ada catatan.</i>') + '</p></div>',
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Tutup</button>' +
      '<button type="button" class="btn btn-primary" id="ad-koreksi">' + icon('clipboard', 15) + ' Buka untuk Koreksi</button>',
  });
  $('#ad-koreksi').addEventListener('click', () => {
    closeModal();
    state.penilaianPid = summ.participant_id;
    navigate('penilaian');
  });
}

/* ==== BAGIAN 4 ==== */

/* ============================== VIEW SUPERADMIN ============================== */

async function adminDashboard(c, title) {
  const [users, questions, summaries] = await Promise.all([
    API.listUsers(), API.listQuestions(), API.listAssessmentSummaries(),
  ]);
  const nPeserta = users.filter(u => u.role === 'peserta').length;
  const nPewa = users.filter(u => u.role === 'pewawancara').length;
  const nAdmin = users.filter(u => u.role === 'superadmin').length;
  const nFinal = summaries.filter(s => s.status_penilaian === 'final').length;
  const nDraft = summaries.filter(s => s.status_penilaian !== 'final').length;
  const finals = summaries.filter(s => s.status_penilaian === 'final' && s.avg_nilai != null);
  const avgAll = finals.length
    ? Math.round((finals.reduce((acc, s) => acc + s.avg_nilai, 0) / finals.length) * 100) / 100
    : null;

  const recent = summaries.slice()
    .sort((a, b) => new Date(b.last_save || 0) - new Date(a.last_save || 0)).slice(0, 5);
  const rows = recent.map(r =>
    '<tr>' +
      '<td>' + esc(r.participant_name) + '</td>' +
      '<td>' + esc(r.interviewer_name) + '</td>' +
      '<td class="td-num">' + r.n_dinilai + '/25</td>' +
      '<td class="td-num">' + (r.avg_nilai != null ? r.avg_nilai : '—') + '</td>' +
      '<td>' + (r.status_penilaian === 'final'
        ? '<span class="badge badge-green">Final</span>'
        : '<span class="badge badge-orange">Draft</span>') + '</td>' +
      '<td>' + fmtDate(r.last_save) + '</td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title,
      '<button type="button" class="btn btn-outline btn-sm" id="qa-export">' + icon('download', 15) + ' Ekspor Data</button>') +
    '<div class="grid-stats">' +
      statCard('user', 'si-blue', nPeserta, 'Peserta') +
      statCard('users', 'si-navy', nPewa, 'Pewawancara') +
      statCard('user', 'si-orange', nAdmin, 'Superadmin') +
      statCard('list', 'si-green', questions.length + '/25', 'Instrumen Aktif') +
      statCard('clipboard', 'si-navy', nFinal, 'Penilaian Final') +
      statCard('chart', 'si-orange', avgAll != null ? avgAll : '-', 'Rata-rata Nilai Akhir (10-100)') +
    '</div>' +
    '<div class="card"><h2 class="card-title">Penilaian Terbaru (semua pewawancara)</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Peserta</th><th>Pewawancara</th><th class="th-num">Progres</th><th class="th-num">Nilai Akhir</th><th>Status</th><th>Terakhir Disimpan</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="6" class="muted">Belum ada penilaian.</td></tr>') + '</tbody>' +
      '</table></div>' +
      (nDraft ? '<p class="hint">' + nDraft + ' penilaian masih berstatus draf.</p>' : '') +
    '</div>' +
    '<div class="card"><h2 class="card-title">Akses Cepat</h2>' +
      '<p class="muted small">Gunakan menu di panel kiri: <b>Penilaian Wawancara</b> (pusat tunggal penilaian &amp; koreksi), ' +
      '<b>Hasil Wawancara</b> (rekapitulasi &amp; ekspor), <b>Instrumen Wawancara</b> (25 soal baku + rubrik), ' +
      'pengelolaan pengguna, penugasan unit formasi, distribusi pelamar, profil pelamar, dan ekspor data. ' +
      'Sebagai Superadmin, Anda memiliki akses penuh terhadap seluruh data.</p>' +
    '</div>';

  $('#qa-export').addEventListener('click', () => navigate('export'));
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

async function adminQuestions(c, title) {
  return instrumenView(c, title,
    'Instrumen bersifat BAKU dan tidak diubah lewat aplikasi (standardisasi). ' +
    'Superadmin dapat menilai/mengoreksi melalui menu Penilaian Wawancara.');
}

/* ============================== PENGATURAN PEWAWANCARA & UNIT FORMASI ============================== */

const AUDIT_LABEL = {
  unit_create: 'Menambah unit formasi',
  examiner_assign: 'Menetapkan penugasan pewawancara',
  examiner_status: 'Mengubah status penugasan',
  examiner_revoke: 'Mencabut penugasan pewawancara',
  applicant_move: 'Menempatkan / memindahkan pelamar',
  applicant_unassign: 'Melepas penempatan pelamar',
  assignment_save: 'Menyimpan penugasan soal (lama)',
  examiner_view_applicants: 'Mengakses daftar pelamar',
  assessment_save: 'Menyimpan penilaian wawancara',
  assessment_correct: 'Mengoreksi penilaian final',
  assessment_finalize: 'Memfinalisasi penilaian wawancara',
  assessment_reopen: 'Membuka finalisasi penilaian',
  applicant_import: 'Impor massal profil pelamar',
  result_save: 'Menyimpan hasil wawancara (lama)',
  user_create: 'Menambah pengguna',
  profile_create: 'Menambah profil pelamar',
  profile_update: 'Memperbarui profil pelamar',
  profile_delete: 'Menghapus profil pelamar',
  examiner_view_profiles: 'Mengakses profil pelamar',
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
      '<td>' + (r.n_final > 0
        ? '<span class="badge badge-green">Final · ' + r.n_final + ' penilai</span>'
        : r.n_nilai_total > 0
          ? '<span class="badge badge-orange">' + r.n_nilai_total + ' nilai terisi</span>'
          : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td>' + (r.scheduled_at ? fmtDate(r.scheduled_at) : '<span class="muted">—</span>') + '</td>' +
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
          '<thead><tr><th style="width:36px"></th><th>Pelamar</th><th>Unit Saat Ini</th><th>Penilaian</th><th>Jadwal</th><th style="width:240px">Ubah Penempatan</th></tr></thead>' +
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
      (isAdmin ? '<button type="button" class="btn btn-outline btn-sm" id="pp-photo-zip" title="Pasang pasfoto massal dari ZIP bernama nomor registrasi">' + icon('camera', 15) + ' Foto Massal (ZIP)</button>' +
        '<button type="button" class="btn btn-outline btn-sm" id="pp-bulk" title="Impor ratusan profil pelamar sekaligus dari berkas CSV">' + icon('download', 15) + ' Upload Massal CSV</button>' +
        '<button type="button" class="btn btn-primary btn-sm" id="pp-add">' + icon('plus', 15) + ' Tambah Profil</button>' : '')) +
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

  if (isAdmin) {
    $('#pp-add').addEventListener('click', () => openProfileForm(null));
    $('#pp-bulk').addEventListener('click', () => openApplicantBulkImport());
    $('#pp-photo-zip').addEventListener('click', () => openApplicantBulkPhoto());
  }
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

/* ==========================================================================
   UPLOAD MASSAL PROFIL PELAMAR DARI CSV + FOTO MASSAL ZIP (khusus Superadmin)
   - Tombol di halaman Profil Pelamar, berdampingan dengan "Tambah Profil".
   - Alur CSV: unduh template resmi -> pilih berkas -> pratinjau & validasi
     (frontend + lapisan API yang membaca keadaan DB terkini) -> pilih
     kebijakan duplikat -> konfirmasi -> impor (per baris atomik) -> laporan
     hasil yang dapat diunduh (laporan lengkap, daftar gagal, akun baru).
   - Alur ZIP: pasfoto dinamai nomor registrasi; kecocokan dibandingkan dengan
     data profil terkini; berkas tak dikenal tidak pernah dipasangkan ke
     pelamar lain; foto lama tidak tertimpa tanpa izin + konfirmasi.
   ========================================================================== */
const APPLICANT_CSV_HEADERS = [
  'nomor_registrasi', 'nama_lengkap', 'gelar_depan', 'gelar_belakang', 'nik',
  'tempat_lahir', 'tanggal_lahir', 'jenis_kelamin', 'agama', 'status_perkawinan',
  'alamat', 'nomor_hp', 'email',
  'pendidikan_terakhir', 'institusi_pendidikan', 'program_studi', 'tahun_lulus', 'ipk',
  'jenis_tenaga', 'profesi', 'jabatan', 'nomor_str', 'masa_berlaku_str',
  'pengalaman_kerja', 'riwayat_pelatihan', 'kompetensi_keahlian',
  'kode_formasi', 'nama_formasi', 'unit_penempatan', 'informasi_tambahan'
];
const APPLICANT_IMPORT_MAX_ROWS = 1000;
const APPLICANT_CSV_MAX_MB = 5;
const APPLICANT_ZIP_MAX_MB = 20;

/* Parser CSV RFC 4180: tanda kutip, koma/newline di dalam kutip, kutip ganda
   ter-escape. Setiap sel dihasilkan SEBAGAI TEKS sehingga NIK / nomor HP /
   nomor registrasi dengan angka nol di depan tidak pernah hilang. */
function csvParseRaw(text) {
  const s = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let cur = [], cell = '', inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    if (inQ) {
      if (c === '"') {
        if (i + 1 < s.length && s.charAt(i + 1) === '"') { cell += '"'; i++; }
        else inQ = false;
      } else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { cur.push(cell); cell = ''; }
    else if (c === '\n') { cur.push(cell); cell = ''; rows.push(cur); cur = []; }
    else if (c === '\r') { /* \r\n ditangani oleh \n */ }
    else cell += c;
  }
  cur.push(cell);
  rows.push(cur);
  while (rows.length && rows[rows.length - 1].every(x => String(x).trim() === '')) rows.pop();
  return rows;
}

/* Penangkal CSV formula-injection pada LAPORAN yang diunduh: sel yang diawali
   = + - @ diberi awalan petik satu agar tidak dieksekusi Excel. */
function csvCellSafe(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}
function csvBuild(header, rows) {
  const f = (v) => {
    const s = csvCellSafe(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '\uFEFF' + header.map(f).join(',') +
    '\r\n' + rows.map(r => r.map(f).join(',')).join('\r\n') + '\r\n';
}
function applicantCsvTemplate() {
  return csvBuild(APPLICANT_CSV_HEADERS, []);
}

/* Validasi format satu baris di sisi frontend — cerminan aturan form manual
   dan lapisan API. Lapisan API tetap memvalidasi ulang (otoritas akhir). */
function csvRowClientCheck(row) {
  const g = k => String(row[k] === undefined || row[k] === null ? '' : row[k]).trim();
  const nama = g('nama_lengkap');
  if (!nama) return 'Nama lengkap belum diisi.';
  if (nama.length < 3) return 'Nama minimal 3 karakter.';
  const nik = g('nik');
  if (nik && !/^\d{16}$/.test(nik)) return 'NIK tidak valid (harus tepat 16 digit angka).';
  const email = g('email');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return 'Email tidak valid.';
  const hp = g('nomor_hp');
  if (hp && (hp.match(/\d/g) || []).length < 8) return 'No. HP minimal 8 digit angka.';
  const dmy = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + 'T00:00:00').getTime());
  const lahir = g('tanggal_lahir');
  if (lahir && !dmy(lahir)) return 'Format tanggal lahir salah (gunakan YYYY-MM-DD).';
  if (lahir && new Date(lahir + 'T00:00:00').getTime() > Date.now()) return 'Tanggal lahir tidak boleh di masa depan.';
  const lulus = g('tahun_lulus');
  if (lulus && !/^\d{4}$/.test(lulus)) return 'Tahun lulus harus 4 digit angka.';
  const ipk = g('ipk');
  if (ipk && (Number.isNaN(Number(ipk.replace(',', '.'))) || Number(ipk.replace(',', '.')) < 0 || Number(ipk.replace(',', '.')) > 4)) {
    return 'IPK harus angka 0-4 (mis. 3.75).';
  }
  const pick = (v, OPTS, label) => {
    if (!v) return '';
    return OPTS.some(o => o.toLowerCase() === v.toLowerCase())
      ? '' : label + ' "' + v + '" tidak sesuai pilihan (' + OPTS.join(', ') + ').';
  };
  let e = pick(g('jenis_kelamin'), JENIS_KELAMIN_OPTS, 'Jenis kelamin') ||
         pick(g('agama'), AGAMA_OPTS, 'Agama') ||
         pick(g('status_perkawinan'), STATUS_KAWIN_OPTS, 'Status perkawinan') ||
         pick(g('pendidikan_terakhir'), PENDIDIKAN_OPTS, 'Pendidikan terakhir') ||
         pick(g('jenis_tenaga'), JENIS_TENAGA_OPTS, 'Jenis tenaga');
  return e || null;
}

/* Pembaca ZIP minimalis (tanpa pustaka eksternal): mem-parse central
   directory ZIP; metode 0 (disimpan) dan 8 (deflate) didedompresi memakai
   DecompressionStream bawaan peramban modern. Hanya berkas gambar. */
async function zipReadImageEntries(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Berkas bukan arsip ZIP yang valid.');
  const nEntries = dv.getUint16(eocd + 10, true);
  let ptr = dv.getUint32(eocd + 16, true);
  const dec = typeof DecompressionStream !== 'undefined'
    ? new DecompressionStream('deflate-raw') : null;
  const out = [];
  for (let n = 0; n < nEntries; n++) {
    if (ptr + 46 > u8.length || dv.getUint32(ptr, true) !== 0x02014b50) break;
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commLen = dv.getUint16(ptr + 32, true);
    const localOff = dv.getUint32(ptr + 42, true);
    const name = new TextDecoder().decode(u8.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commLen;
    if (name.endsWith('/')) continue;
    if (!/\.(jpe?g|png)$/i.test(name)) continue;
    if (localOff + 30 > u8.length || dv.getUint32(localOff, true) !== 0x04034b50) continue;
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const comp = u8.subarray(dataStart, dataStart + compSize);
    let bytes = null;
    if (method === 0) bytes = comp;
    else if (method === 8 && dec) {
      const stream = new Blob([comp]).stream().pipeThrough(dec);
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    out.push({ name: name, bytes: bytes });
  }
  return out;
}

function impStatCard(label, value, cls) {
  return statCard('users', cls || 'si-blue', String(value), label);
}
function impStatusBadge(status, action) {
  const map = {
    VALID:    { cls: 'badge-green',  label: 'Valid' },
    INVALID:  { cls: 'badge-red',    label: 'Tidak Valid' },
    DUPLIKAT: { cls: 'badge-orange', label: action === 'update' ? 'Duplikat (akan diperbarui)' : 'Duplikat (akan dilewati)' }
  };
  const m = map[status] || { cls: 'badge-gray', label: status };
  return '<span class="badge ' + m.cls + '">' + esc(m.label) + '</span>';
}
function impResultBadge(status) {
  const map = {
    DITAMBAHKAN: { cls: 'badge-green',  label: 'Ditambahkan' },
    DIPERBARUI:  { cls: 'badge-blue',   label: 'Diperbarui' },
    DILEWATI:    { cls: 'badge-orange', label: 'Dilewati (duplikat)' },
    GAGAL:       { cls: 'badge-red',    label: 'Gagal' }
  };
  const m = map[status] || { cls: 'badge-gray', label: status };
  return '<span class="badge ' + m.cls + '">' + esc(m.label) + '</span>';
}

/* Wizard impor CSV: langkah 1 (berkas + template + petunjuk). */
function openApplicantBulkImport() {
  const st = {
    step: 1, fileName: '', rows: [], clientErr: {},
    check: null, policy: 'skip', result: null,
  };

  const petunjukHTML = (units) =>
    '<div class="card"><p class="muted small"><b>Petunjuk pengisian CSV</b></p>' +
    '<ol class="imp-steps">' +
      '<li>Unduh <b>Template CSV Resmi</b>, isi data mulai baris kedua (jangan mengubah baris header).</li>' +
      '<li>Kolom wajib hanya <i>nama_lengkap</i>; kolom lain boleh dikosongkan. Jangan menambah/mengubah nama kolom.</li>' +
      '<li>Format tanggal <b>YYYY-MM-DD</b> (mis. 1995-03-17). Tahun lulus 4 digit, IPK 0-4.</li>' +
      '<li>NIK (16 digit), nomor HP, dan nomor registrasi tersimpan <b>sebagai teks</b> - angka nol di depan tetap utuh.</li>' +
      '<li><i>jenis_kelamin</i>, <i>agama</i>, <i>status_perkawinan</i>, <i>pendidikan_terakhir</i>, <i>jenis_tenaga</i> harus sesuai pilihan pada form (huruf besar/kecil bebas).</li>' +
      '<li><i>unit_penempatan</i> harus sama dengan nama unit formasi pada master unit' +
        (units && units.length ? ': <b>' + esc(units.join(' ; ')) + '</b>.' : ' (saat ini master unit kosong - kolom boleh dikosongkan).') + '</li>' +
      '<li>Data baru otomatis dibuatkan akun pelamar (username dari nomor registrasi + sandi sementara yang dilaporkan setelah impor). ' +
        'Data yang sudah ada dikenali dari <b>NIK</b> (utama) atau <b>nomor registrasi</b>; gelar depan &amp; belakang digabung ke kolom gelar.</li>' +
      '<li>Maksimal <b>' + APPLICANT_IMPORT_MAX_ROWS + ' baris</b> dan ' + APPLICANT_CSV_MAX_MB + ' MB per berkas.</li>' +
    '</ol></div>';

  function renderStep1(msg) {
    st.step = 1;
    openModal({
      title: 'Upload Massal Profil Pelamar (CSV)',
      wide: true,
      body:
        petunjukHTML(st.units) +
        (msg ? '<div class="imp-alert">' + esc(msg) + '</div>' : '') +
        '<div class="imp-actions">' +
          '<input type="file" id="imp-file" accept=".csv,text/csv" style="display:none">' +
          '<button type="button" class="btn btn-primary" id="imp-pick">' + icon('idcard', 15) + ' Pilih Berkas CSV</button>' +
          '<button type="button" class="btn btn-outline" id="imp-tpl">' + icon('download', 15) + ' Download Template CSV</button>' +
          '<span id="imp-fname" class="muted small">' + esc(st.fileName ? 'Terpilih: ' + st.fileName : 'Belum ada berkas dipilih') + '</span>' +
        '</div>' +
        '<p class="hint">Pratinjau &amp; validasi tampil <b>sebelum</b> ada data disimpan; impor hanya terjadi setelah konfirmasi. ' +
        'Foto pasfoto diimpor terpisah: lengkapi lewat Edit Profil (Alternatif A) atau gunakan tombol "Foto Massal (ZIP)" (Alternatif B).</p>',
      footer: '<button type="button" class="btn btn-ghost" id="imp-cancel">Batal</button>',
    });
    $('#imp-cancel').addEventListener('click', closeModal);
    $('#imp-tpl').addEventListener('click', () => {
      downloadFile('template-impor-profil-pelamar.csv', applicantCsvTemplate(), 'text/csv;charset=utf-8');
      toast('Template CSV resmi berhasil diunduh.', 'success');
    });
    $('#imp-pick').addEventListener('click', () => $('#imp-file').click());
    $('#imp-file').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) handleFile(f);
    });
  }

  async function loadUnits() {
    if (st.units) return;
    try {
      const res = await NeonDB.query(
        'SELECT name FROM ' + DB_SCHEMA + '.units WHERE is_active = TRUE ORDER BY name');
      st.units = res.rows.map(r => r.name);
    } catch (e) { st.units = []; }
  }

  async function handleFile(f) {
    if (!/\.csv$/i.test(f.name) && f.type !== 'text/csv') {
      renderStep1('Berkas ditolak: hanya berkas .csv yang diterima.');
      return;
    }
    if (f.size > APPLICANT_CSV_MAX_MB * 1024 * 1024) {
      renderStep1('Berkas ditolak: ukuran maksimal ' + APPLICANT_CSV_MAX_MB + ' MB.');
      return;
    }
    let text = '';
    try { text = await f.text(); }
    catch (e) { renderStep1('Berkas tidak dapat dibaca. Coba lagi.'); return; }

    const parsed = csvParseRaw(text);
    if (!parsed.length) { renderStep1('Berkas CSV kosong.'); return; }

    // Header harus sama persis dengan template (urutan bebas).
    const head = parsed[0].map(h => h.trim().toLowerCase());
    const missing = APPLICANT_CSV_HEADERS.filter(h => head.indexOf(h) === -1);
    const unknown = head.filter(h => h && APPLICANT_CSV_HEADERS.indexOf(h) === -1);
    if (missing.length || unknown.length) {
      renderStep1('Header CSV tidak sesuai template resmi.' +
        (missing.length ? ' Kolom kurang: ' + missing.join(', ') + '.' : '') +
        (unknown.length ? ' Kolom tidak dikenal: ' + unknown.join(', ') + '.' : '') +
        ' Unduh ulang template, salin data Anda ke dalamnya, lalu unggah kembali.');
      return;
    }
    const rows = [];
    for (let i = 1; i < parsed.length; i++) {
      const cells = parsed[i];
      if (cells.every(c => String(c).trim() === '')) continue;
      const row = {};
      APPLICANT_CSV_HEADERS.forEach(h => {
        row[h] = head.indexOf(h) > -1 ? String(cells[head.indexOf(h)] || '').trim() : '';
      });
      rows.push({ line_no: i + 1, row: row });
    }
    if (!rows.length) { renderStep1('Tidak ada baris data di dalam berkas (hanya header).'); return; }
    if (rows.length > APPLICANT_IMPORT_MAX_ROWS) {
      renderStep1('Berkas berisi ' + rows.length + ' baris data - melebihi batas ' + APPLICANT_IMPORT_MAX_ROWS + ' baris per impor. Pecah menjadi beberapa berkas.');
      return;
    }
    const badLen = [];
    for (let i = 1; i < parsed.length; i++) {
      if (parsed[i].length > head.length) badLen.push(i + 1);
    }
    st.fileName = f.name;
    st.rows = rows;
    st.clientErr = {};
    // Validasi format di frontend (aturan sama dengan lapisan API).
    for (const r of rows) {
      const msg = csvRowClientCheck(r.row);
      if (msg) st.clientErr[r.line_no] = msg;
    }
    renderStep2(badLen.length
      ? 'Perhatian: ' + badLen.length + ' baris memiliki jumlah kolom melebihi header (baris ' +
        badLen.slice(0, 8).join(', ') + (badLen.length > 8 ? '...' : '') + ') dan akan ditandai tidak valid.'
      : '');
  }

  function renderStep2(checkMsg) {
    st.step = 2;
    openModal({
      title: 'Pratinjau & Validasi Impor - ' + st.rows.length + ' baris',
      wide: true,
      body: '<div id="imp-check-body">' + emptyState('clipboard', 'Memeriksa data', 'Validasi berkas dan kecocokan data dijalankan...') + '</div>',
      footer:
        '<button type="button" class="btn btn-ghost" id="imp-back">Kembali</button>' +
        '<button type="button" class="btn btn-primary" id="imp-go" disabled>' + icon('check', 15) + ' Impor Data</button>',
    });
    $('#imp-back').addEventListener('click', () => renderStep1());
    $('#imp-go').addEventListener('click', doImport);
    runCheck(checkMsg);
  }

  async function runCheck(serverMsg) {
    const box = $('#imp-check-body');
    try {
      st.check = await API.applicantImportCheck(st.rows, st.policy);
      renderCheckResult(serverMsg);
    } catch (err) {
      box.innerHTML = '<div class="imp-alert">' + esc(err.message || 'Pemeriksaan gagal.') + '</div>' +
        '<div class="imp-actions"><button type="button" class="btn btn-outline" id="imp-recheck">Coba Periksa Ulang</button></div>';
      $('#imp-recheck').addEventListener('click', () => { box.innerHTML = ''; runCheck(); });
    }
  }

  function renderCheckResult(serverMsg) {
    const box = $('#imp-check-body');
    if (!box || st.step !== 2) return;
    // Gabungkan validasi frontend + API (API sebagai otoritas akhir); ringkasan
    // dihitung dari hasil gabungan agar selalu cocok dengan tabel di layar.
    const drows = (st.check.rows || []).map(r => {
      const ce = st.clientErr[r.line_no];
      if (ce && r.status === 'VALID') {
        return Object.assign({}, r, { status: 'INVALID', action: 'invalid', reason: ce });
      }
      return r;
    });
    const cnt = { total: drows.length, insert: 0, update: 0, skip: 0, invalid: 0 };
    drows.forEach(r => {
      if (r.status === 'VALID') cnt.insert++;
      else if (r.status === 'INVALID') cnt.invalid++;
      else if (r.action === 'update') cnt.update++;
      else cnt.skip++;
    });
    const actionable = cnt.insert + cnt.update;
    const shown = drows.slice(0, 50);
    const tbl = '<div class="table-wrap imp-preview"><table class="table"><thead><tr>' +
      '<th>Baris</th><th>Status</th><th>Nama Lengkap</th><th>NIK</th><th>No. Registrasi</th><th>Keterangan</th>' +
      '</tr></thead><tbody>' +
      shown.map(r =>
        '<tr' + (r.status === 'INVALID' || r.status === 'GAGAL' ? ' class="imp-bad"' : '') + '>' +
        '<td>' + r.line_no + '</td>' +
        '<td>' + impStatusBadge(r.status, r.action) + '</td>' +
        '<td>' + esc(r.full_name || '-') + '</td>' +
        '<td>' + esc(r.nik || '-') + '</td>' +
        '<td>' + esc(r.no_registrasi || '-') + '</td>' +
        '<td class="imp-reason">' + esc(r.reason || (r.status === 'VALID' ? 'Siap diimpor.' : '-')) + '</td>' +
        '</tr>').join('') +
      '</tbody></table></div>' +
      (drows.length > shown.length
        ? '<p class="hint">Menampilkan 50 dari ' + drows.length + ' baris. Laporan lengkap tersedia setelah impor.</p>' : '');

    box.innerHTML =
      (serverMsg ? '<div class="imp-alert">' + esc(serverMsg) + '</div>' : '') +
      '<div class="grid-stats">' +
        impStatCard('Total Data', cnt.total, 'si-blue') +
        impStatCard('Valid / Siap Impor', cnt.insert, 'si-green') +
        impStatCard('Duplikat', cnt.skip, 'si-orange') +
        impStatCard('Tidak Valid', cnt.invalid, 'si-red') +
        (cnt.update ? impStatCard('Duplikat Akan Diperbarui', cnt.update, 'si-navy') : '') +
      '</div>' +
      '<div class="field"><label>Kebijakan Data Duplikat</label>' +
        '<select id="imp-policy" class="input select-filter">' +
          '<option value="skip"' + (st.policy === 'skip' ? ' selected' : '') + '>Lewati data duplikat (data lama tidak diubah)</option>' +
          '<option value="update"' + (st.policy === 'update' ? ' selected' : '') + '>Perbarui data yang sudah ada (foto tidak disentuh)</option>' +
        '</select>' +
        '<p class="hint">Data sudah ada dikenali dari NIK (utama) atau nomor registrasi. Duplikat di dalam berkas selalu dilewati. ' +
        'Baris tidak valid tidak diimpor dan dilaporkan per baris.</p>' +
      '</div>' +
      tbl;

    $('#imp-policy').addEventListener('change', (e) => {
      st.policy = e.target.value;
      box.innerHTML = '';
      runCheck();
    });
    const go = $('#imp-go');
    if (go) {
      go.disabled = actionable === 0;
      go.innerHTML = icon('check', 15) + ' Impor ' + actionable + ' Data Baru/Perubahan';
    }
  }

  async function doImport() {
    if (!st.check || st.check.policy !== st.policy) return; // pemeriksaan ulang masih berjalan
    const cnt = { insert: 0, update: 0, skip: 0, invalid: 0 };
    (st.check.rows || []).forEach(r => {
      const ce = st.clientErr[r.line_no];
      if (ce && r.status === 'VALID') { cnt.invalid++; return; }
      if (r.status === 'VALID') cnt.insert++;
      else if (r.status === 'INVALID') cnt.invalid++;
      else if (r.action === 'update') cnt.update++;
      else cnt.skip++;
    });
    const go = $('#imp-go');
    const okBtn = go;
    okBtn.disabled = true;
    okBtn.innerHTML = icon('clock', 15) + ' Mengimpor...';
    openModal({
      title: 'Konfirmasi Impor Data',
      body: '<p class="small">Impor <b>' + (cnt.insert + cnt.update) + ' data</b> (' + cnt.insert + ' baru, ' + cnt.update +
        ' diperbarui, ' + cnt.skip + ' duplikat dilewati, ' + cnt.invalid + ' tidak valid) ke database?' +
        '<br><br>Data baru otomatis dibuatkan akun pelamar dengan sandi sementara (dilaporkan setelah impor). ' +
        'Data yang sudah ada tidak ditimpa kecuali kebijakan "Perbarui" dipilih. Impor tercatat pada Audit Log.</p>',
      footer:
        '<button type="button" class="btn btn-ghost" id="imp-no">Batal</button>' +
        '<button type="button" class="btn btn-primary" id="imp-yes">' + icon('check', 15) + ' Ya, Impor Sekarang</button>',
    });
    $('#imp-no').addEventListener('click', () => {
      closeModal();
      renderStep2();
    });
    $('#imp-yes').addEventListener('click', async () => {
      closeModal();
      openModal({
        title: 'Mengimpor Data...', body: emptyState('clock', 'Memproses', st.rows.length + ' baris sedang diimpor satu per satu...'),
        footer: '<button type="button" class="btn btn-ghost" id="imp-hide">Sembunyikan</button>',
      });
      $('#imp-hide').addEventListener('click', () => { closeModal(); renderView(); });
      try {
        st.result = await API.applicantImport(st.rows, st.policy);
        renderResult();
      } catch (err) {
        closeModal();
        toast(err.message || 'Impor gagal.', 'error');
        renderStep2();
      }
    });
  }

  function renderResult() {
    const r = st.result;
    const s = r.summary;
    const rows = r.rows || [];
    const failRows = rows.filter(x => x.status === 'GAGAL');
    const shown = rows.slice(0, 80);
    st.step = 4;
    openModal({
      title: 'Laporan Hasil Impor Profil Pelamar',
      wide: true,
      body:
        '<div class="imp-alert imp-ok">Impor selesai pada ' + esc(r.imported_at) + ' oleh ' + esc(state.user ? state.user.name : '') +
        '. Data langsung muncul pada daftar kartu Profil Pelamar dan tetap tersimpan setelah halaman direfresh.</div>' +
        '<div class="grid-stats">' +
          impStatCard('Total Baris CSV', s.total, 'si-blue') +
          impStatCard('Berhasil Ditambahkan', s.inserted, 'si-green') +
          impStatCard('Berhasil Diperbarui', s.updated, 'si-navy') +
          impStatCard('Dilewati (Duplikat)', s.skipped, 'si-orange') +
          impStatCard('Gagal Diimpor', s.failed, 'si-red') +
        '</div>' +
        '<div class="table-wrap imp-preview"><table class="table"><thead><tr>' +
          '<th>Baris</th><th>Hasil</th><th>Nama Lengkap</th><th>Akun Baru</th><th>Keterangan</th>' +
        '</tr></thead><tbody>' +
        shown.map(x =>
          '<tr' + (x.status === 'GAGAL' ? ' class="imp-bad"' : '') + '>' +
          '<td>' + x.line_no + '</td>' +
          '<td>' + impResultBadge(x.status) + '</td>' +
          '<td>' + esc(x.full_name || '-') + '</td>' +
          '<td>' + esc(x.username || '-') + '</td>' +
          '<td class="imp-reason">' + esc(x.reason || '-') + '</td>' +
          '</tr>').join('') +
        '</tbody></table></div>' +
        (rows.length > shown.length ? '<p class="hint">Menampilkan 80 dari ' + rows.length + ' baris - unduh laporan untuk daftar lengkap.</p>' : ''),
      footer:
        '<button type="button" class="btn btn-ghost" id="imp-done">Kembali ke Profil Pelamar</button>' +
        (failRows.length ? '<button type="button" class="btn btn-outline" id="imp-dl-fail">' + icon('download', 15) + ' Download Daftar Data Gagal</button>' : '') +
        (r.accounts && r.accounts.length ? '<button type="button" class="btn btn-outline" id="imp-dl-acc">' + icon('download', 15) + ' Download Akun Baru</button>' : '') +
        '<button type="button" class="btn btn-primary" id="imp-dl-report">' + icon('download', 15) + ' Download Laporan Hasil Impor</button>',
    });
    const stamp = new Date().toISOString().slice(0, 10);
    $('#imp-done').addEventListener('click', () => { closeModal(); renderView(); });
    $('#imp-dl-report').addEventListener('click', () => {
      const csv = csvBuild(
        ['baris_csv', 'hasil', 'nama_lengkap', 'nik', 'nomor_registrasi', 'akun_baru', 'keterangan'],
        rows.map(x => [x.line_no, {
          DITAMBAHKAN: 'Ditambahkan', DIPERBARUI: 'Diperbarui', DILEWATI: 'Dilewati (duplikat)', GAGAL: 'Gagal',
        }[x.status] || x.status, x.full_name || '', x.nik || '', x.no_registrasi || '', x.username || '', x.reason || '']));
      downloadFile('laporan-impor-profil-pelamar-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    });
    const dlF = $('#imp-dl-fail');
    if (dlF) dlF.addEventListener('click', () => {
      const csv = csvBuild(
        ['baris_csv', 'nama_lengkap', 'nik', 'nomor_registrasi', 'alasan_gagal'],
        failRows.map(x => [x.line_no, x.full_name || '', x.nik || '', x.no_registrasi || '', x.reason || '']));
      downloadFile('daftar-gagal-impor-profil-pelamar-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    });
    const dlA = $('#imp-dl-acc');
    if (dlA) dlA.addEventListener('click', () => {
      const csv = csvBuild(
        ['username', 'password_sementara', 'nama_lengkap', 'nomor_registrasi'],
        (r.accounts || []).map(a => [a.username, a.password, a.full_name, a.no_registrasi]));
      downloadFile('akun-baru-impor-profil-pelamar-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    });
  }

  // Muat daftar master unit untuk petunjuk (read-only; gagal = petunjuk tanpa daftar).
  loadUnits().then(() => { if (st.step === 1) renderStep1(); });
  renderStep1();
}

/* Wizard foto massal via ZIP (Alternatif B): nama berkas = nomor registrasi.
   Kecocokan dibandingkan dengan data profil terkini (Superadmin); berkas tak
   dikenal tidak pernah dipasangkan ke pelamar lain; foto lama tidak tertimpa
   kecuali Superadmin mencentang izin ganti lalu mengonfirmasi. */
function openApplicantBulkPhoto() {
  const st = { step: 1, zipName: '', entries: [], profiles: null, overwrite: false, results: null };

  function renderStep1(msg) {
    st.step = 1;
    openModal({
      title: 'Foto Massal Profil Pelamar (ZIP)',
      body:
        '<div class="card"><p class="muted small"><b>Petunjuk foto massal</b></p>' +
        '<ol class="imp-steps">' +
          '<li>Kumpulkan pasfoto ke dalam <b>satu berkas ZIP</b> (maksimal ' + APPLICANT_ZIP_MAX_MB + ' MB; JPG/JPEG/PNG, maksimal 2 MB per foto).</li>' +
          '<li>Nama setiap berkas foto <b>harus sama dengan nomor registrasi</b> profil pelamar, mis. <i>REG-2026-0001.jpg</i>.</li>' +
          '<li>Sistem mencocokkan berkas dengan profil berdasarkan nomor registrasi. Berkas yang tidak menemukan profilnya <b>tidak akan dipasangkan</b> ke pelamar lain dan dilaporkan.</li>' +
          '<li>Foto otomatis dipotong rasio 4×6 cm (sama dengan unggah manual). Foto lama TIDAK diganti kecuali Anda mencentang izin ganti lalu mengonfirmasi.</li>' +
        '</ol></div>' +
        (msg ? '<div class="imp-alert">' + esc(msg) + '</div>' : '') +
        '<div class="imp-actions">' +
          '<input type="file" id="zimp-file" accept=".zip,application/zip" style="display:none">' +
          '<button type="button" class="btn btn-primary" id="zimp-pick">' + icon('camera', 15) + ' Pilih Berkas ZIP</button>' +
          '<span id="zimp-fname" class="muted small">' + esc(st.zipName ? 'Terpilih: ' + st.zipName : 'Belum ada berkas dipilih') + '</span>' +
        '</div>',
      footer: '<button type="button" class="btn btn-ghost" id="zimp-cancel">Batal</button>',
    });
    $('#zimp-cancel').addEventListener('click', closeModal);
    $('#zimp-pick').addEventListener('click', () => $('#zimp-file').click());
    $('#zimp-file').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) handleZip(f);
    });
  }

  async function handleZip(f) {
    if (!/\.zip$/i.test(f.name) && f.type !== 'application/zip') {
      renderStep1('Berkas ditolak: hanya berkas .zip yang diterima.');
      return;
    }
    if (f.size > APPLICANT_ZIP_MAX_MB * 1024 * 1024) {
      renderStep1('Berkas ditolak: ukuran maksimal ' + APPLICANT_ZIP_MAX_MB + ' MB.');
      return;
    }
    openModal({
      title: 'Foto Massal Profil Pelamar (ZIP)',
      body: emptyState('clock', 'Memproses', 'Membaca arsip dan mencocokkan nomor registrasi...'),
      footer: '',
    });
    let profiles;
    try {
      profiles = await API.listApplicantProfiles(); // keadaan profil terkini (Superadmin)
    } catch (err) {
      renderStep1(err.message || 'Gagal memuat data profil.');
      return;
    }
    st.profiles = profiles;
    let entries;
    try {
      entries = await zipReadImageEntries(await f.arrayBuffer());
    } catch (err) {
      renderStep1('ZIP gagal dibaca: ' + (err.message || 'format tidak didukung') +
        '. Gunakan peramban versi terbaru (Chrome/Edge/Firefox).');
      return;
    }
    if (!entries.length) {
      renderStep1('Tidak ada berkas foto (JPG/JPEG/PNG) di dalam ZIP.');
      return;
    }
    const unsupported = entries.filter(x => !x.bytes).length;
    entries = entries.filter(x => x.bytes);
    if (!entries.length) {
      renderStep1('Seluruh berkas di ZIP memakai metode kompresi yang tidak didukung peramban. Kompres ulang ZIP (standar) lalu coba lagi.');
      return;
    }
    // Pencocokan: nama berkas (tanpa ekstensi) = nomor registrasi profil.
    const byReg = new Map();
    profiles.forEach(p => {
      const reg = (p.no_registrasi || '').trim();
      if (reg && !byReg.has(reg.toLowerCase())) byReg.set(reg.toLowerCase(), p);
    });
    const seen = new Set();
    st.entries = entries.map(x => {
      const reg = x.name.replace(/\/.*\//, '').replace(/\.[^.]+$/, '').trim();
      const dupFile = seen.has(reg.toLowerCase());
      seen.add(reg.toLowerCase());
      return { name: x.name, bytes: x.bytes, reg: reg, dupFile: dupFile,
        profile: byReg.get(reg.toLowerCase()) || null };
    });
    st.zipName = f.name;
    if (unsupported) toast(unsupported + ' berkas dilewati (metode kompresi tidak didukung).', 'info');
    renderStep2();
  }

  function renderStep2() {
    st.step = 2;
    const matched = st.entries.filter(x => x.profile && !x.dupFile);
    const withPhoto = matched.filter(x => x.profile.photo);
    const unmatched = st.entries.filter(x => !x.profile || x.dupFile);
    st.overwrite = false;
    const eligible = () => st.overwrite ? matched.length : matched.length - withPhoto.length;

    const mTbl = matched.length
      ? '<div class="table-wrap imp-preview"><table class="table"><thead><tr>' +
        '<th>Berkas Foto</th><th>Dicocokkan Ke</th><th>Status Foto Lama</th>' +
        '</tr></thead><tbody>' +
        matched.map(x =>
          '<tr><td>' + esc(x.name.replace(/\/.*\//, '')) + '</td>' +
          '<td>' + esc(x.profile.full_name || x.profile.applicant_name || '-') + '</td>' +
          '<td>' + (x.profile.photo
            ? '<span class="badge badge-orange">Sudah ada' + (st.overwrite ? ' - akan diganti' : ' - dilewati') + '</span>'
            : '<span class="badge badge-gray">Belum ada foto</span>') + '</td></tr>').join('') +
        '</tbody></table></div>'
      : '';
    const uTbl = unmatched.length
      ? '<div class="table-wrap imp-preview"><table class="table"><thead><tr>' +
        '<th>Berkas Foto</th><th>Alasan Tidak Dicocokkan</th>' +
        '</tr></thead><tbody>' +
        unmatched.map(x =>
          '<tr class="imp-bad"><td>' + esc(x.name) + '</td><td>' +
          esc(x.dupFile
            ? 'Duplikat: nomor registrasi sama dengan berkas lain di ZIP.'
            : 'Nomor registrasi "' + x.reg + '" tidak ditemukan pada data profil pelamar.') +
          '</td></tr>').join('') +
        '</tbody></table></div>'
      : '';

    openModal({
      title: 'Pencocokan Foto Massal - ' + matched.length + ' cocok, ' + unmatched.length + ' tidak cocok',
      wide: true,
      body:
        '<div class="grid-stats">' +
          impStatCard('Berkas Foto di ZIP', st.entries.length, 'si-blue') +
          impStatCard('Cocok dengan Profil', matched.length, 'si-green') +
          impStatCard('Sudah Punya Foto', withPhoto.length, 'si-orange') +
          impStatCard('Tidak Cocok', unmatched.length, unmatched.length ? 'si-red' : 'si-blue') +
        '</div>' +
        '<p class="hint">Berkas yang cocok akan diunggah sebagai foto profil (dipotong rasio 4×6 otomatis). Foto lama ' +
        (withPhoto.length ? 'akan <b>dilewati</b> kecuali Anda mengizinkan di bawah.' : 'tidak ada.') + '</p>' +
        (withPhoto.length
          ? '<div class="field"><label class="imp-check"><input type="checkbox" id="zimp-overwrite"> ' +
            'Izinkan mengganti ' + withPhoto.length + ' foto yang sudah ada (wajib konfirmasi setelahnya)</label></div>'
          : '') +
        mTbl + uTbl,
      footer:
        '<button type="button" class="btn btn-ghost" id="zimp-back">Kembali</button>' +
        '<button type="button" class="btn btn-primary" id="zimp-go"' + (eligible() === 0 ? ' disabled' : '') + '>' +
        icon('check', 15) + ' Unggah ' + eligible() + ' Foto</button>',
    });
    $('#zimp-back').addEventListener('click', () => renderStep1());
    const ov = $('#zimp-overwrite');
    if (ov) ov.addEventListener('change', (e) => {
      st.overwrite = e.target.checked;
      renderStep2();
    });
    const go = $('#zimp-go');
    if (go) go.addEventListener('click', uploadAll);
  }

  async function uploadAll() {
    const matched = st.entries.filter(x => x.profile && !x.dupFile);
    const targets = st.overwrite ? matched : matched.filter(x => !x.profile.photo);
    const replaceCount = targets.filter(x => x.profile.photo).length;
    openModal({
      title: 'Konfirmasi Unggah Foto',
      body: '<p class="small">Unggah <b>' + targets.length + ' foto</b> ke profil pelamar' +
        (replaceCount ? ' (mengganti ' + replaceCount + ' foto lama)' : '') + '? Lanjutkan?</p>',
      footer:
        '<button type="button" class="btn btn-ghost" id="zimp-no">Batal</button>' +
        '<button type="button" class="btn btn-primary" id="zimp-yes">' + icon('check', 15) + ' Ya, Unggah Sekarang</button>',
    });
    $('#zimp-no').addEventListener('click', () => renderStep2());
    $('#zimp-yes').addEventListener('click', async () => {
      closeModal();
      openModal({
        title: 'Mengunggah Foto...',
        body: emptyState('clock', 'Memproses', '0/' + targets.length + ' foto terunggah...'),
        footer: '<button type="button" class="btn btn-ghost" id="zimp-hide">Sembunyikan</button>',
      });
      $('#zimp-hide').addEventListener('click', () => { closeModal(); renderView(); });
      st.results = [];
      for (let i = 0; i < targets.length; i++) {
        const x = targets[i];
        const p = x.profile;
        try {
          // Blob dari ZIP dipotong rasio 4×6 memakai fungsi yang sama dengan
          // unggah manual, lalu profil disimpan lewat API yang sama (upsert).
          const dataURL = await cropProfilePhoto(new Blob([x.bytes], { type: /\.png$/i.test(x.name) ? 'image/png' : 'image/jpeg' }));
          await API.saveApplicantProfile(Object.assign({}, p, { applicant_id: p.applicant_id, photo: dataURL }));
          st.results.push({ name: x.name, ok: true, profile: p.full_name || p.applicant_name || '', reason: '' });
        } catch (err) {
          st.results.push({ name: x.name, ok: false, profile: p ? (p.full_name || '') : '', reason: (err && err.message) || 'Gagal mengunggah foto.' });
        }
      }
      renderPhotoResult();
    });
  }

  function renderPhotoResult() {
    const okRows = st.results.filter(r => r.ok);
    const failRows = st.results.filter(r => !r.ok);
    st.step = 3;
    openModal({
      title: 'Hasil Unggah Foto Massal',
      wide: true,
      body:
        '<div class="grid-stats">' +
          impStatCard('Foto Diunggah', st.results.length, 'si-blue') +
          impStatCard('Berhasil', okRows.length, 'si-green') +
          impStatCard('Gagal', failRows.length, failRows.length ? 'si-red' : 'si-blue') +
        '</div>' +
        '<div class="table-wrap imp-preview"><table class="table"><thead><tr>' +
          '<th>Berkas Foto</th><th>Profil</th><th>Hasil</th><th>Keterangan</th>' +
        '</tr></thead><tbody>' +
        st.results.map(r =>
          '<tr' + (r.ok ? '' : ' class="imp-bad"') + '><td>' + esc(r.name) + '</td>' +
          '<td>' + esc(r.profile || '-') + '</td>' +
          '<td>' + (r.ok ? '<span class="badge badge-green">Berhasil</span>' : '<span class="badge badge-red">Gagal</span>') + '</td>' +
          '<td class="imp-reason">' + esc(r.reason || '-') + '</td></tr>').join('') +
        '</tbody></table></div>',
      footer:
        '<button type="button" class="btn btn-ghost" id="zimp-done">Kembali ke Profil Pelamar</button>' +
        (failRows.length ? '<button type="button" class="btn btn-outline" id="zimp-dl">' + icon('download', 15) + ' Download Daftar Foto Gagal</button>' : ''),
    });
    $('#zimp-done').addEventListener('click', () => { closeModal(); renderView(); });
    const dl = $('#zimp-dl');
    if (dl) dl.addEventListener('click', () => {
      const csv = csvBuild(['berkas_foto', 'profil', 'alasan_gagal'],
        failRows.map(r => [r.name, r.profile || '', r.reason || '']));
      downloadFile('daftar-gagal-foto-massal-' + new Date().toISOString().slice(0, 10) + '.csv', csv, 'text/csv;charset=utf-8');
    });
  }

  renderStep1();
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
  const [users, summaries] = await Promise.all([
    API.listUsers(), API.listAssessmentSummaries(),
  ]);
  const peserta = users.filter(u => u.role === 'peserta');

  if (!peserta.length) {
    c.innerHTML = pageHead(title) + emptyState('users', 'Belum ada peserta',
      'Tambahkan akun peserta melalui menu "Kelola Pengguna" atau "Distribusi Pelamar".');
    return;
  }

  const cards = peserta.map(p => {
    const mine = summaries.filter(s => s.participant_id === p.id);
    const nPenilai = mine.length;
    const nFinal = mine.filter(s => s.status_penilaian === 'final').length;
    const bestN = mine.length ? Math.max(...mine.map(s => s.n_dinilai)) : 0;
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
        '<span class="chip">Progres tertinggi ' + bestN + '/25</span>' +
        (nPenilai
          ? '<span class="chip">' + nPenilai + ' penilai · ' + nFinal + ' final</span>'
          : '<span class="badge badge-gray">Belum dinilai</span>') +
      '</div>' +
    '</div>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="card"><p class="muted small">Menampilkan seluruh akun peserta beserta biodata dan progres penilaian ' +
    '(dari seluruh pewawancara). Penilaian dilakukan melalui menu Penilaian Wawancara.</p></div>' +
    '<div class="grid-cards">' + cards + '</div>';
}

/* ---------- Hasil & Rekapitulasi Wawancara (Superadmin) ----------
   Rekap penilaian per (peserta × pewawancara) dari sistem baru (skala 10-100).
   Superadmin dapat: melihat nilai individual (detail per soal + kategori),
   memantau progres setiap pewawancara, membuka finalisasi untuk koreksi
   (audit log), dan mengekspor rekapitulasi. Data penilaian lama (pra-migrasi)
   tetap tersimpan di database dan dapat diekspor dari menu Ekspor Data. */
async function adminResults(c, title) {
  const summaries = await API.listAssessmentSummaries();
  const q = ($('#r-search') ? $('#r-search').value.trim().toLowerCase() : '');
  const statusFilter = ($('#r-status') ? $('#r-status').value : 'all');

  const filtered = summaries
    .filter(s => statusFilter === 'all' || s.status_penilaian === statusFilter)
    .filter(s => {
      if (!q) return true;
      return s.participant_name.toLowerCase().includes(q) ||
        s.interviewer_name.toLowerCase().includes(q);
    })
    .sort((a, b) => new Date(b.last_save || 0) - new Date(a.last_save || 0));

  const rows = filtered.map(s => {
    const kat = scoreCategory(s.avg_nilai);
    return '<tr>' +
      '<td><div class="cell-user">' + avatarHTML({ photo: s.participant_photo, name: s.participant_name }, 32) +
        '<div><div class="cu-name">' + esc(s.participant_name) + '</div>' +
        '<div class="cu-sub">@' + esc(s.participant_username) + '</div></div></div></td>' +
      '<td>' + esc(s.interviewer_name) + '</td>' +
      '<td>' + (s.status_penilaian === 'final'
        ? '<span class="badge badge-green">Final</span>'
        : '<span class="badge badge-orange">Draft</span>') + '</td>' +
      '<td>' + (s.n_dinilai === 25
        ? '<span class="badge badge-green">25/25</span>'
        : '<span class="badge ' + (s.n_dinilai > 0 ? 'badge-orange' : 'badge-gray') + '">' + s.n_dinilai + '/25</span>') + '</td>' +
      '<td class="td-num">' + s.total_nilai + '</td>' +
      '<td class="td-num">' + (s.avg_nilai != null ? s.avg_nilai : '—') + '</td>' +
      '<td>' + (kat ? '<span class="badge ' + kat.cls + '">' + esc(kat.label) + '</span>' : '—') + '</td>' +
      '<td>' + fmtDate(s.last_save) + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-rview="' + s.participant_id + '|' + s.interviewer_id + '">' + icon('eye', 14) + ' Detail</button>' +
        (s.status_penilaian === 'final'
          ? '<button type="button" class="btn btn-danger btn-sm" data-reopen="' + s.participant_id + '|' + s.interviewer_id + '" title="Buka finalisasi untuk koreksi">' + icon('edit', 14) + '</button>'
          : '') +
      '</div></td>' +
    '</tr>';
  }).join('');

  c.innerHTML = pageHead(title,
      '<button type="button" class="btn btn-outline btn-sm" id="r-export">' + icon('download', 15) + ' Ekspor Rekapitulasi</button>') +
    '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="r-search" class="input search-input" placeholder="Cari peserta / pewawancara..." value="' + esc(q) + '">' +
        '</div>' +
        '<select id="r-status" class="input select-filter">' +
          '<option value="all"' + (statusFilter === 'all' ? ' selected' : '') + '>Semua Status</option>' +
          '<option value="draft"' + (statusFilter === 'draft' ? ' selected' : '') + '>Draft</option>' +
          '<option value="final"' + (statusFilter === 'final' ? ' selected' : '') + '>Final</option>' +
        '</select>' +
      '</div>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th>Peserta</th><th>Pewawancara</th><th>Status</th><th>Progres</th><th class="th-num">Total</th><th class="th-num">Nilai Akhir</th><th>Kategori</th><th>Terakhir Disimpan</th><th style="width:170px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('clipboard', 'Belum ada penilaian',
          'Penilaian dibuat melalui menu Penilaian Wawancara (oleh pewawancara atau Superadmin).')) +
      '<p class="hint">Nilai akhir = total ÷ 25 (skala 10-100). Penilaian setiap pewawancara tersimpan independen. ' +
      'Buka finalisasi hanya untuk koreksi — seluruh perubahan tercatat pada Audit Log.</p>' +
    '</div>';

  $('#r-export').addEventListener('click', exportRekapPenilaian);
  $('#r-search').addEventListener('input', () => renderView());
  $('#r-status').addEventListener('change', () => renderView());
  $$('button[data-rview]', c).forEach(b =>
    b.addEventListener('click', async () => {
      const [pid, iid] = b.dataset.rview.split('|');
      const s = summaries.find(x => x.participant_id === pid && x.interviewer_id === iid);
      if (s) await openAssessmentDetail(s);
    }));
  $$('button[data-reopen]', c).forEach(b =>
    b.addEventListener('click', async () => {
      const [pid, iid] = b.dataset.reopen.split('|');
      const s = summaries.find(x => x.participant_id === pid && x.interviewer_id === iid);
      if (!s) return;
      confirmDialog({
        title: 'Buka Finalisasi (Koreksi)',
        message: 'Buka finalisasi penilaian <b>' + esc(s.participant_name) + '</b> oleh <b>' +
          esc(s.interviewer_name) + '</b>? Status kembali menjadi draf sehingga dapat dikoreksi. ' +
          'Tindakan ini tercatat pada Audit Log.',
        okLabel: 'Buka Finalisasi',
        onOk: async () => {
          try {
            await API.reopenAssessment(pid, iid);
            toast('Finalisasi dibuka untuk koreksi.', 'success');
            renderView();
          } catch (err) {
            toast(err.message || 'Gagal membuka finalisasi.', 'error');
          }
        },
      });
    }));
}

/* Ekspor rekapitulasi hasil penilaian (CSV): rekap per penilai + detail per soal */
async function exportRekapPenilaian() {
  const summaries = await API.listAssessmentSummaries();
  const stamp = new Date().toISOString().slice(0, 10);
  const rekap = csvBuild(
    ['peserta', 'username', 'pewawancara', 'progres_dinilai', 'total_nilai', 'nilai_akhir_rata2',
     'kategori', 'status', 'waktu_finalisasi'],
    summaries.map(s => {
      const kat = scoreCategory(s.avg_nilai);
      return [s.participant_name, s.participant_username, s.interviewer_name,
        s.n_dinilai + '/25', s.total_nilai, s.avg_nilai != null ? s.avg_nilai : '',
        kat ? kat.label : '', s.status_penilaian === 'final' ? 'Final' : 'Draft',
        s.finalized_at || ''];
    }));
  downloadFile('rekap-penilaian-wawancara-' + stamp + '.csv', rekap, 'text/csv;charset=utf-8');

  const detailRows = [];
  for (const s of summaries) {
    try {
      const a = await API.getAssessment(s.participant_id, s.interviewer_id);
      a.questions.forEach((q, i) => {
        const v = a.scores[q.id];
        const kat = scoreCategory(v);
        detailRows.push([s.participant_name, s.interviewer_name, i + 1, q.text,
          typeof v === 'number' ? v : '', kat ? kat.label : '']);
      });
    } catch (e) { /* lewati baris yang tidak dapat dibuka */ }
  }
  const detail = csvBuild(
    ['peserta', 'pewawancara', 'no_soal', 'pertanyaan', 'nilai', 'kategori'],
    detailRows);
  downloadFile('detail-nilai-wawancara-' + stamp + '.csv', detail, 'text/csv;charset=utf-8');
  toast('Rekapitulasi (rekap + detail per soal) berhasil diunduh.', 'success');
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
    '<p class="muted small">Fitur unduhan hanya tersedia untuk Superadmin. Penilaian aktif tersimpan pada tabel ' +
    'wawancara_scores dan wawancara_assessments; data penilaian lama (pra-migrasi instrumen) tetap tersimpan pada ' +
    'tabel results sebagai arsip historis.</p></div>' +
    '<div class="grid-export">' +
      '<div class="card export-card"><h2 class="card-title">' + icon('download', 16) + ' Backup JSON (lengkap)</h2>' +
        '<p class="muted small">Seluruh tabel (users, questions, assignments, results historis, wawancara_scores, ' +
        'wawancara_assessments) dalam satu berkas JSON.</p>' +
        '<button type="button" class="btn btn-primary btn-sm" id="exp-json">Unduh testint-backup.json</button></div>' +
      '<div class="card export-card"><h2 class="card-title">' + icon('users', 16) + ' CSV Pengguna</h2>' +
        '<p class="muted small">Seluruh akun: nama, username, role, email, status biodata.</p>' +
        '<button type="button" class="btn btn-outline btn-sm" id="exp-users">Unduh users.csv</button></div>' +
      '<div class="card export-card"><h2 class="card-title">' + icon('list', 16) + ' CSV Instrumen Wawancara</h2>' +
        '<p class="muted small">25 pertanyaan baku beserta kelompoknya.</p>' +
        '<button type="button" class="btn btn-outline btn-sm" id="exp-questions">Unduh questions.csv</button></div>' +
      '<div class="card export-card"><h2 class="card-title">' + icon('clipboard', 16) + ' CSV Rekapitulasi Penilaian</h2>' +
        '<p class="muted small">Rekap per (peserta × pewawancara): progres, total, nilai akhir, kategori, status final — plus detail nilai per pertanyaan.</p>' +
        '<button type="button" class="btn btn-outline btn-sm" id="exp-rekap">Unduh rekap-penilaian.csv</button></div>' +
      '<div class="card export-card"><h2 class="card-title">' + icon('chart', 16) + ' CSV Hasil Lama (historis)</h2>' +
        '<p class="muted small">Arsip penilaian pra-migrasi instrumen (tabel results) — untuk dokumentasi.</p>' +
        '<button type="button" class="btn btn-outline btn-sm" id="exp-results">Unduh results-lama.csv</button></div>' +
    '</div>';

  $('#exp-json').addEventListener('click', async () => {
    const data = {
      exported_at: nowISO(),
      users: await API.listUsers(),
      questions: await API.listQuestions(),
      assignments: await API.listAssignments(),
      results_legacy: await API.listResults(),
      wawancara_assessments: await API.listAssessmentSummaries(),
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
      ['no', 'id', 'kelompok', 'aspek', 'pertanyaan'],
      questions.map(q => {
        const it = INSTR_MAP[q.id];
        return [INSTRUMEN_25.findIndex(x => x.id === q.id) + 1, q.id,
          it ? INSTRUMEN_KELOMPOK[it.kelompok] : '', it ? it.aspek : q.category, q.text];
      }));
    downloadFile('testint-instrumen-wawancara-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    toast('CSV instrumen wawancara diunduh.', 'success');
  });

  $('#exp-rekap').addEventListener('click', exportRekapPenilaian);

  $('#exp-results').addEventListener('click', async () => {
    const [users, results] = await Promise.all([API.listUsers(), API.listResults()]);
    const csv = toCSV(
      ['peserta', 'pewawancara', 'jumlah_nilai', 'total', 'status', 'catatan', 'diperbarui', 'detail_nilai'],
      results.map(r => {
        const p = users.find(u => u.id === r.participant_id);
        const w = users.find(u => u.id === r.interviewer_id);
        const detail = Object.keys(r.scores || {}).map(qid =>
          qid + ' = ' + (typeof r.scores[qid] === 'number' ? r.scores[qid] : '-')).join(' | ');
        const nScored = Object.values(r.scores || {}).filter(v => typeof v === 'number').length;
        return [p ? p.name : '(terhapus)', w ? w.name : '(terhapus)', nScored,
          r.total != null ? r.total : '', STATUS_LABEL[r.status] || r.status,
          r.notes || '', r.updated_at, detail];
      }));
    downloadFile('testint-results-lama-' + stamp + '.csv', csv, 'text/csv;charset=utf-8');
    toast('CSV hasil lama (historis) diunduh.', 'success');
  });
}

/* ============================== MODAL, KONFIRMASI & TOAST ============================== */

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
