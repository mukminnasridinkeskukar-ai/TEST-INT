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
    { id: 'penilaian', label: 'Hasil Uji',         icon: 'clipboard', title: 'Hasil Uji' },
  ],
  superadmin: [
    { id: 'dashboard',    label: 'Dashboard',              icon: 'dashboard',  title: 'Dashboard Superadmin' },
    { id: 'users',        label: 'Kelola Pengguna',        icon: 'users',      title: 'Kelola Pengguna' },
    { id: 'questions',    label: 'Kelola Pertanyaan',      icon: 'list',       title: 'Kelola Pertanyaan' },
    { id: 'examiners',    label: 'Pengaturan Pewawancara', icon: 'unit',       title: 'Pengaturan Pewawancara & Unit Formasi' },
    { id: 'distribusi',   label: 'Distribusi Pelamar',     icon: 'distribusi', title: 'Distribusi Pelamar per Unit Formasi' },
    { id: 'profil',       label: 'Profil Pelamar',         icon: 'idcard',     title: 'Profil Pelamar' },
    { id: 'participants', label: 'Data Peserta',           icon: 'user',       title: 'Data Peserta' },
    { id: 'results',      label: 'Hasil Wawancara',        icon: 'clipboard',  title: 'Hasil Wawancara' },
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

  const interviewer = res ? await API.getUserName(res.interviewer_id) : null;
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
        '<p><span>Pewawancara:</span> ' + (interviewer ? esc(interviewer.name) : '-') + '</p>' +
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
  const [units, applicants] = await Promise.all([
    API.listMyUnits(), API.listMyApplicants(),
  ]);
  const belum = applicants.filter(a => a.w_status === 'belum').length;
  const sedang = applicants.filter(a => a.w_status === 'sedang').length;
  const sudah = applicants.filter(a => a.w_status === 'sudah').length;
  const lulus = applicants.filter(a => a.result_status === 'lulus').length;
  const tidak = applicants.filter(a => a.result_status === 'tidak_lulus').length;
  const menunggu = applicants.filter(a =>
    a.w_status !== 'belum' && (a.result_status == null || a.result_status === 'menunggu')).length;
  const avgAll = avgOf(applicants.map(a => a.result_total).filter(v => v != null));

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
    '<div class="card"><h2 class="card-title">Ringkasan Pelamar Unit Anda</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Pelamar</th><th>Unit Formasi</th><th>Pelaksanaan</th><th>Status Hasil</th><th class="th-num">Nilai</th></tr></thead>' +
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
      '<td>' + wStatusBadge(p.w_status) + '</td>' +
      '<td>' + (p.n_soal ? p.n_soal + ' soal' : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (p.scheduled_at ? fmtDate(p.scheduled_at) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (p.result_status ? statusBadge(p.result_status) : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (p.result_total != null ? p.result_total : '—') + '</td>' +
      '<td><div class="td-actions">' +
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

async function pcPenilaian(c, title) {
  const [users, assignments] = await Promise.all([API.listUsers(), API.listAssignments()]);
  const eligible = assignments
    .filter(a => a.question_ids.length)
    .map(a => ({ asg: a, p: users.find(u => u.id === a.participant_id) }))
    .filter(x => x.p);

  if (!eligible.length) {
    c.innerHTML = pageHead(title) + emptyState('clipboard', 'Belum ada penugasan',
      'Tetapkan pertanyaan untuk peserta pada menu "Peserta Tes" terlebih dahulu.');
    return;
  }

  c.innerHTML = pageHead(title) +
    '<div class="card"><h2 class="card-title">Pilih Peserta</h2>' +
      '<p class="muted small">Pilih peserta yang akan dinilai, lalu beri nilai 0–100 pada setiap pertanyaan.</p>' +
      '<select id="sel-peserta" class="input input-select">' +
      eligible.map(x => '<option value="' + x.p.id + '">' + esc(x.p.name) + ' (@' + esc(x.p.username) + ')</option>').join('') +
      '</select>' +
    '</div>' +
    '<div id="score-area"></div>';

  $('#sel-peserta').addEventListener('change', (e) => renderScoreForm(e.target.value));
  renderScoreForm(eligible[0].p.id);
}

async function renderScoreForm(pid) {
  const [users, assignments, results, questions] = await Promise.all([
    API.listUsers(), API.listAssignments(), API.listResults(), API.listQuestions(),
  ]);
  const p = users.find(u => u.id === pid);
  const asg = assignments.find(a => a.participant_id === pid);
  const res = results.find(r => r.participant_id === pid);
  if (!p || !asg) return;
  const qs = asg.question_ids.map(qid => questions.find(q => q.id === qid)).filter(Boolean);

  $('#score-area').innerHTML =
    '<div class="card score-card">' +
      '<div class="card-row">' +
        '<div class="cell-user">' + avatarHTML(p, 44) + '<div>' +
          '<div class="cu-name">' + esc(p.name) + '</div>' +
          '<div class="cu-sub">@' + esc(p.username) + ' · ' + qs.length + ' soal ditugaskan</div>' +
        '</div></div>' +
        (res ? '<div class="text-right"><div class="small muted">Terakhir disimpan ' + fmtDate(res.updated_at) + '</div>' +
          statusBadge(res.status) + '</div>' : '') +
      '</div>' +
      '<div class="score-list">' +
      qs.map((q, i) =>
        '<div class="score-row">' +
          '<div class="sr-text">' +
            '<div><span class="sr-no">' + (i + 1) + '</span> <span class="chip">' + esc(q.category) + '</span></div>' +
            '<p>' + esc(q.text) + '</p>' +
          '</div>' +
          '<div class="sr-input"><input type="number" min="0" max="100" inputmode="numeric" ' +
            'placeholder="0–100" data-qid="' + q.id + '" ' +
            'value="' + (res && res.scores && typeof res.scores[q.id] === 'number' ? res.scores[q.id] : '') + '"></div>' +
        '</div>').join('') +
      '</div>' +
      '<div class="total-line">Total Nilai (rata-rata): <b id="total-preview">-</b></div>' +
      '<div class="form-grid">' +
        '<div class="field field-full"><label for="score-notes">Catatan</label>' +
          '<textarea id="score-notes" rows="3" placeholder="Catatan hasil wawancara: kelebihan, kekurangan, rekomendasi...">' +
          (res ? esc(res.notes || '') : '') + '</textarea></div>' +
        '<div class="field"><label for="score-status">Status</label>' +
          '<select id="score-status">' +
            '<option value="menunggu"' + (!res || res.status === 'menunggu' ? ' selected' : '') + '>Menunggu Penilaian</option>' +
            '<option value="lulus"' + (res && res.status === 'lulus' ? ' selected' : '') + '>Lulus</option>' +
            '<option value="tidak_lulus"' + (res && res.status === 'tidak_lulus' ? ' selected' : '') + '>Tidak Lulus</option>' +
          '</select></div>' +
      '</div>' +
      '<div class="form-foot">' +
        '<button type="button" class="btn btn-primary" id="score-save">' + icon('check', 16) + ' Simpan Penilaian</button>' +
      '</div>' +
    '</div>';

  bindScoreForm(pid, asg.id);
}

function bindScoreForm(pid, asgId) {
  const area = $('#score-area');

  const preview = () => {
    const vals = $$('input[data-qid]', area)
      .map(i => i.value.trim() === '' ? null : Number(i.value))
      .filter(v => v !== null && !Number.isNaN(v));
    const avg = avgOf(vals);
    $('#total-preview').textContent = avg != null ? String(avg) : '-';
  };
  $$('input[data-qid]', area).forEach(i => i.addEventListener('input', preview));
  preview();

  $('#score-save').addEventListener('click', async () => {
    const inputs = $$('input[data-qid]', area);
    const scores = {};
    let bad = false;
    inputs.forEach(i => {
      const v = i.value.trim();
      if (v === '') { scores[i.dataset.qid] = null; return; }
      const n = Number(v);
      if (Number.isNaN(n) || n < 0 || n > 100) {
        bad = true;
        i.classList.add('invalid');
      } else {
        i.classList.remove('invalid');
        scores[i.dataset.qid] = n;
      }
    });
    if (bad) {
      toast('Nilai harus berupa angka antara 0–100.', 'error');
      return;
    }
    const filled = Object.values(scores).filter(v => typeof v === 'number');
    if (!filled.length) {
      toast('Isi minimal satu nilai sebelum menyimpan.', 'error');
      return;
    }
    const status = $('#score-status').value;
    if (status !== 'menunggu' && filled.length < inputs.length) {
      toast('Semua soal harus dinilai sebelum status Lulus / Tidak Lulus ditetapkan.', 'error');
      return;
    }
    await API.saveResult({
      participant_id: pid,
      interviewer_id: state.user.id,
      assignment_id: asgId,
      scores: scores,
      total: avgOf(filled),
      notes: $('#score-notes').value.trim(),
      status: status,
    });
    toast('Penilaian berhasil disimpan. Total: ' + avgOf(filled), 'success');
    renderScoreForm(pid);
  });
}

/* ==== BAGIAN 4 ==== */

/* ============================== VIEW SUPERADMIN ============================== */

async function adminDashboard(c, title) {
  const [users, questions, assignments, results] = await Promise.all([
    API.listUsers(), API.listQuestions(), API.listAssignments(), API.listResults(),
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
    '<div class="card"><h2 class="card-title">Hasil Wawancara Terbaru</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Peserta</th><th>Pewawancara</th><th class="th-num">Total Nilai</th><th>Status</th><th>Diperbarui</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="5" class="muted">Belum ada hasil wawancara.</td></tr>') + '</tbody>' +
      '</table></div></div>' +
    '<div class="card"><h2 class="card-title">Akses Cepat</h2>' +
      '<p class="muted small">Gunakan menu di panel kiri untuk mengelola akun pengguna, bank pertanyaan, ' +
      'melihat data lengkap seluruh peserta (termasuk foto profil), mengelola hasil wawancara, ' +
      'serta mengunduh data (JSON/CSV). Sebagai Superadmin, Anda memiliki akses penuh terhadap seluruh data.</p>' +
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
  const questions = await API.listQuestions();
  const q = ($('#q-search') ? $('#q-search').value.trim().toLowerCase() : '');

  const filtered = questions.filter(x =>
    !q || x.text.toLowerCase().includes(q) || x.category.toLowerCase().includes(q));

  const rows = filtered.map((x, i) =>
    '<tr>' +
      '<td>' + (i + 1) + '</td>' +
      '<td>' + esc(x.text) + '</td>' +
      '<td><span class="chip">' + esc(x.category) + '</span></td>' +
      '<td>' + fmtDate(x.created_at) + '</td>' +
      '<td><div class="td-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-qedit="' + x.id + '">' + icon('edit', 14) + '</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-qdel="' + x.id + '">' + icon('trash', 14) + '</button>' +
      '</div></td>' +
    '</tr>').join('');

  c.innerHTML = pageHead(title,
      '<button type="button" class="btn btn-primary btn-sm" id="btn-add-q">' + icon('plus', 15) + ' Tambah Pertanyaan</button>') +
    '<div class="card">' +
      '<div class="toolbar">' +
        '<div class="search-wrap">' + icon('search', 15) +
          '<input id="q-search" class="input search-input" placeholder="Cari pertanyaan / kategori..." value="' + esc(q) + '">' +
        '</div>' +
        '<span class="badge badge-navy">' + questions.length + ' pertanyaan</span>' +
      '</div>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="table">' +
          '<thead><tr><th style="width:48px">No</th><th>Pertanyaan</th><th style="width:150px">Kategori</th><th style="width:150px">Ditambahkan</th><th style="width:110px">Aksi</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>'
        : emptyState('list', 'Belum ada pertanyaan', 'Tambahkan pertanyaan untuk membentuk master list wawancara.')) +
    '</div>';

  $('#btn-add-q').addEventListener('click', () => openQuestionModal(null));
  $('#q-search').addEventListener('input', () => renderView());
  $$('button[data-qedit]', c).forEach(b =>
    b.addEventListener('click', () => openQuestionModal(b.dataset.qedit)));
  $$('button[data-qdel]', c).forEach(b =>
    b.addEventListener('click', () => confirmDeleteQuestion(b.dataset.qdel)));
}

async function openQuestionModal(editId) {
  const questions = await API.listQuestions();
  const q = editId ? questions.find(x => x.id === editId) : null;
  const cats = [];
  questions.forEach(x => { if (!cats.includes(x.category)) cats.push(x.category); });

  openModal({
    title: q ? 'Edit Pertanyaan' : 'Tambah Pertanyaan',
    body:
      '<div class="field"><label>Teks Pertanyaan <span class="req">*</span></label>' +
        '<textarea id="qf-text" rows="3" placeholder="Tuliskan pertanyaan wawancara...">' + (q ? esc(q.text) : '') + '</textarea>' +
        '<p class="err" id="qf-err-text"></p></div>' +
      '<div class="field"><label>Kategori</label>' +
        '<input id="qf-cat" list="qf-cat-list" value="' + (q ? esc(q.category) : '') + '" placeholder="mis. Umum, Teknis, Motivasi...">' +
        '<datalist id="qf-cat-list">' + cats.map(x => '<option value="' + esc(x) + '">').join('') + '</datalist>' +
        '<p class="hint">Kategori membantu pengelompokan; biarkan kosong untuk "Umum".</p></div>',
    footer:
      '<button type="button" class="btn btn-ghost" data-close>Batal</button>' +
      '<button type="button" class="btn btn-primary" id="qf-save">' + icon('check', 16) + ' Simpan</button>',
  });

  $('#qf-save').addEventListener('click', async () => {
    const text = $('#qf-text').value.trim();
    const cat = $('#qf-cat').value.trim() || 'Umum';
    if (!text) {
      $('#qf-err-text').textContent = 'Teks pertanyaan wajib diisi.';
      return;
    }
    if (text.length < 5) {
      $('#qf-err-text').textContent = 'Pertanyaan terlalu pendek (minimal 5 karakter).';
      return;
    }
    if (q) {
      await API.updateQuestion(q.id, { text, category: cat });
      toast('Pertanyaan diperbarui.', 'success');
    } else {
      await API.createQuestion({ text, category: cat });
      toast('Pertanyaan ditambahkan ke master list.', 'success');
    }
    closeModal();
    renderView();
  });
}

async function confirmDeleteQuestion(id) {
  const [questions, assignments] = await Promise.all([API.listQuestions(), API.listAssignments()]);
  const q = questions.find(x => x.id === id);
  if (!q) return;
  const dipakai = assignments.filter(a => a.question_ids.includes(id)).length;

  confirmDialog({
    title: 'Hapus Pertanyaan',
    message: 'Yakin menghapus pertanyaan <b>"' + esc(q.text) + '"</b>?' +
      (dipakai ? '<br><br>Pertanyaan ini terpakai pada ' + dipakai + ' penugasan peserta dan akan dihilangkan dari sana, termasuk nilainya.' : ''),
    okLabel: 'Hapus',
    onOk: async () => {
      await API.deleteQuestion(id);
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
