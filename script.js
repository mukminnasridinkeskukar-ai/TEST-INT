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

  const n = (await this.query('SELECT count(*)::int AS n FROM ' + T + 'users')).rows[0].n;
  if (n > 0) return;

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
};

/* ============================== API (query SQL ke Neon) ============================== */

const API = {
  /* AUTH: verifikasi kredensial (demo: password polos; produksi → hash di server) */
  async authenticate(username, password) {
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.users WHERE lower(username) = lower($1) LIMIT 1',
      [String(username).trim()]);
    const u = res.rows[0] ? mapUser(res.rows[0]) : null;
    if (!u || u.password !== password) {
      throw new Error('Username atau password salah.');
    }
    return u;
  },

  /* USERS */
  async listUsers() {
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.users ORDER BY created_at DESC');
    return res.rows.map(mapUser);
  },

  async getUser(id) {
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.users WHERE id = $1', [id]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  },

  async createUser(p) {
    try {
      const res = await NeonDB.query(
        'INSERT INTO ' + DB_SCHEMA + '.users ' +
        '(id, username, password, role, name, email, photo, biodata_completed, created_at, updated_at) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,NULL,FALSE,NOW(),NOW()) RETURNING *',
        [uid(), p.username.trim(), p.password, p.role, p.name.trim(), p.email || '']);
      return mapUser(res.rows[0]);
    } catch (err) {
      if (err && err.code === '23505') throw new Error('Username sudah digunakan.');
      throw err;
    }
  },

  async updateUser(id, patch) {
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
    await NeonDB.query('DELETE FROM ' + DB_SCHEMA + '.users WHERE id = $1', [id]);
  },

  /* QUESTIONS */
  async listQuestions() {
    const res = await NeonDB.query(
      'SELECT * FROM ' + DB_SCHEMA + '.questions ORDER BY created_at, id');
    return res.rows.map(mapQuestion);
  },

  async createQuestion(p) {
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.questions (id, text, category, created_at) ' +
      'VALUES ($1,$2,$3,NOW()) RETURNING *',
      [uid(), p.text.trim(), p.category || 'Umum']);
    return mapQuestion(res.rows[0]);
  },

  async updateQuestion(id, patch) {
    const res = await NeonDB.query(
      'UPDATE ' + DB_SCHEMA + '.questions SET text = $1, category = $2 WHERE id = $3 RETURNING *',
      [patch.text, patch.category || 'Umum', id]);
    if (!res.rows[0]) throw new Error('Pertanyaan tidak ditemukan.');
    return mapQuestion(res.rows[0]);
  },

  /* Hapus pertanyaan + bersihkan referensinya di penugasan & hasil */
  async deleteQuestion(id) {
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

  /* ASSIGNMENTS (satu baris per peserta → upsert) */
  async listAssignments() {
    const res = await NeonDB.query('SELECT * FROM ' + DB_SCHEMA + '.assignments');
    return res.rows.map(mapAssignment);
  },

  async saveAssignment({ participant_id, interviewer_id, question_ids }) {
    const res = await NeonDB.query(
      'INSERT INTO ' + DB_SCHEMA + '.assignments ' +
      '(id, participant_id, interviewer_id, question_ids, created_at, updated_at) ' +
      'VALUES ($1,$2,$3,$4::jsonb,NOW(),NOW()) ' +
      'ON CONFLICT (participant_id) DO UPDATE SET ' +
      'interviewer_id = EXCLUDED.interviewer_id, question_ids = EXCLUDED.question_ids, ' +
      'updated_at = NOW() RETURNING *',
      [uid(), participant_id, interviewer_id, JSON.stringify(question_ids)]);
    return mapAssignment(res.rows[0]);
  },

  /* RESULTS (satu baris per peserta → upsert) */
  async listResults() {
    const res = await NeonDB.query('SELECT * FROM ' + DB_SCHEMA + '.results');
    return res.rows.map(mapResult);
  },

  async saveResult({ participant_id, interviewer_id, assignment_id, scores, total, notes, status }) {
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
    return mapResult(res.rows[0]);
  },

  async deleteResult(id) {
    await NeonDB.query('DELETE FROM ' + DB_SCHEMA + '.results WHERE id = $1', [id]);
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

function setSession(user) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({
    user_id: user.id,
    role: user.role,
    login_at: nowISO(),
  }));
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

async function restoreSession() {
  const s = getSession();
  if (!s) return null;
  const user = await API.getUser(s.user_id);
  return user || null; // akun mungkin sudah dihapus superadmin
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
    { id: 'master',    label: 'Daftar Pertanyaan', icon: 'list',      title: 'Daftar Pertanyaan (Master)' },
    { id: 'penilaian', label: 'Hasil Uji',         icon: 'clipboard', title: 'Hasil Uji' },
  ],
  superadmin: [
    { id: 'dashboard',    label: 'Dashboard',         icon: 'dashboard', title: 'Dashboard Superadmin' },
    { id: 'users',        label: 'Kelola Pengguna',   icon: 'users',     title: 'Kelola Pengguna' },
    { id: 'questions',    label: 'Kelola Pertanyaan', icon: 'list',      title: 'Kelola Pertanyaan' },
    { id: 'participants', label: 'Data Peserta',      icon: 'user',      title: 'Data Peserta' },
    { id: 'results',      label: 'Hasil Wawancara',   icon: 'clipboard', title: 'Hasil Wawancara' },
    { id: 'export',       label: 'Ekspor Data',       icon: 'download',  title: 'Ekspor Data' },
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
    if (v === 'master')    return pcMaster(c, item.title);
    if (v === 'penilaian') return pcPenilaian(c, item.title);
  } else if (r === 'superadmin') {
    if (v === 'dashboard')    return adminDashboard(c, item.title);
    if (v === 'users')        return adminUsers(c, item.title);
    if (v === 'questions')    return adminQuestions(c, item.title);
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
      const user = await API.authenticate(username, password);
      setSession(user);
      enterApp(user);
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
  const [assignments, questions, users] = await Promise.all([
    API.listAssignments(), API.listQuestions(), API.listUsers(),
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

  const interviewer = users.find(u => u.id === myAsg.interviewer_id);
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
  const [assignments, results, questions, users] = await Promise.all([
    API.listAssignments(), API.listResults(), API.listQuestions(), API.listUsers(),
  ]);
  const myAsg = assignments.find(a => a.participant_id === me.id);
  const res = results.find(r => r.participant_id === me.id);

  if (!res) {
    c.innerHTML = pageHead(title) + emptyState('chart', 'Hasil belum tersedia',
      'Hasil tes akan tampil di sini setelah pewawancara melakukan penilaian.');
    return;
  }

  const interviewer = users.find(u => u.id === res.interviewer_id);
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

async function pcDashboard(c, title) {
  const [users, assignments, results] = await Promise.all([
    API.listUsers(), API.listAssignments(), API.listResults(),
  ]);
  const peserta = users.filter(u => u.role === 'peserta');
  const assigned = assignments.filter(a => a.question_ids.length);
  const scored = results.filter(r => r.status !== 'menunggu');
  const avgAll = avgOf(results.map(r => r.total).filter(v => v != null));

  const rows = peserta.map(p => {
    const asg = assignments.find(a => a.participant_id === p.id);
    const res = results.find(r => r.participant_id === p.id);
    return '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 36) + '<div><div class="cu-name">' + esc(p.name) + '</div>' +
      '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td>' + (asg && asg.question_ids.length ? asg.question_ids.length + ' soal' : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (res ? statusBadge(res.status) : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (res && res.total != null ? res.total : '—') + '</td>' +
    '</tr>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="grid-stats">' +
      statCard('users', 'si-blue', peserta.length, 'Total Peserta') +
      statCard('list', 'si-navy', assigned.length, 'Peserta Ditugaskan') +
      statCard('clipboard', 'si-orange', scored.length, 'Hasil Dinilai') +
      statCard('chart', 'si-green', avgAll != null ? avgAll : '-', 'Rata-rata Nilai') +
    '</div>' +
    '<div class="card"><h2 class="card-title">Ringkasan Penugasan & Penilaian</h2>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Peserta</th><th>Pertanyaan</th><th>Status Penilaian</th><th class="th-num">Nilai</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="4" class="muted">Belum ada peserta.</td></tr>') + '</tbody>' +
      '</table></div></div>';
}

async function pcPeserta(c, title) {
  const [users, assignments, results] = await Promise.all([
    API.listUsers(), API.listAssignments(), API.listResults(),
  ]);
  const peserta = users.filter(u => u.role === 'peserta');

  if (!peserta.length) {
    c.innerHTML = pageHead(title) + emptyState('users', 'Belum ada peserta',
      'Akun peserta dibuat oleh Superadmin pada menu "Kelola Pengguna".');
    return;
  }

  const rows = peserta.map(p => {
    const asg = assignments.find(a => a.participant_id === p.id);
    const res = results.find(r => r.participant_id === p.id);
    return '<tr>' +
      '<td><div class="cell-user">' + avatarHTML(p, 36) + '<div><div class="cu-name">' + esc(p.name) + '</div>' +
      '<div class="cu-sub">@' + esc(p.username) + '</div></div></div></td>' +
      '<td>' + (p.biodata_completed
        ? '<span class="badge badge-green">Lengkap</span>'
        : '<span class="badge badge-orange">Belum</span>') + '</td>' +
      '<td>' + (asg && asg.question_ids.length ? asg.question_ids.length + ' soal' : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (res ? statusBadge(res.status) : '<span class="badge badge-gray">Belum dinilai</span>') + '</td>' +
      '<td class="td-num">' + (res && res.total != null ? res.total : '—') + '</td>' +
      '<td><button type="button" class="btn btn-outline btn-sm" data-manage="' + p.id + '">' +
        icon('edit', 14) + ' Kelola Soal</button></td>' +
    '</tr>';
  }).join('');

  c.innerHTML = pageHead(title) +
    '<div class="card">' +
      '<h2 class="card-title">Data Peserta Tes</h2>' +
      '<p class="muted small">Klik <b>Kelola Soal</b> untuk memilih (mencentang) daftar pertanyaan yang diujikan ke peserta. ' +
      'Pertanyaan yang dicentang langsung tampil pada dashboard peserta.</p>' +
      '<div class="table-wrap"><table class="table">' +
      '<thead><tr><th>Peserta</th><th>Biodata</th><th>Pertanyaan</th><th>Status Hasil</th><th class="th-num">Nilai</th><th style="width:150px">Aksi</th></tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
    '</div>';

  $$('button[data-manage]', c).forEach(btn =>
    btn.addEventListener('click', () => openAssignmentModal(btn.dataset.manage)));
}

async function openAssignmentModal(pid) {
  const [users, questions, assignments] = await Promise.all([
    API.listUsers(), API.listQuestions(), API.listAssignments(),
  ]);
  const p = users.find(u => u.id === pid);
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
          'Centang pertanyaan yang akan diujikan, lalu simpan.</p>' +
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
    await API.saveAssignment({
      participant_id: pid,
      interviewer_id: state.user.id,
      question_ids: qids,
    });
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

/* ==== BAGIAN 5 ==== */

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

function openModal({ title, body, footer, wide }) {
  const root = $('#modal-root');
  root.innerHTML =
    '<div class="modal-overlay" id="modal-overlay">' +
      '<div class="modal' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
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
  splashStatus('Menghubungkan ke database Neon...');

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
  splashStatus('Terhubung ke Neon. Memuat halaman login...');
  const wait = Math.max(0, 3000 - (Date.now() - t0));
  __splashTimer = setTimeout(() => {
    __splashTimer = null;
    showLogin();
  }, wait);
}

document.addEventListener('DOMContentLoaded', init);
