# TEST-INT — Sistem Tes Wawancara

Aplikasi web multi-user untuk pelaksanaan tes wawancara dengan 3 role:
**Peserta**, **Pewawancara**, dan **Superadmin**.

Dibuat dengan **HTML + CSS + JavaScript vanilla (tanpa framework)** — siap
di-deploy ke **GitHub Pages** — dan **terhubung langsung ke database
PostgreSQL serverless Neon** dari browser (driver resmi Neon di-vendor lokal).
Semua data (akun, pertanyaan, penugasan, hasil) disimpan di Neon; browser
hanya menyimpan sesi login di `localStorage`.

## Struktur File

| File | Keterangan |
| --- | --- |
| `index.html` | Halaman utama (landing/splash, login, shell dashboard) |
| `style.css` | Seluruh styling (navy + putih + aksen hijau/oranye, responsif) |
| `script.js` | Seluruh logika: modul `NeonDB` (koneksi + skema otomatis), `API` berbasis SQL, auth, router, semua view |
| `vendor/neon-serverless.mjs` | Driver resmi `@neondatabase/serverless` (bundle ESM, di-vendor agar tidak bergantung CDN) |
| `schema.sql` | Struktur tabel di schema `testint` (`users`, `questions`, `question_categories`, `assignments`, `results`, `interviewer_panel`, `interview_sessions`, `interview_scores`, `units`, `examiner_unit_assignments`, `applicant_unit_assignments`, `applicant_profiles`, `audit_log`, `sessions`) — dibuat otomatis oleh aplikasi; file ini untuk dokumentasi/setup manual |
| `migrations/001_penilaian_multi_pewawancara.sql` | Migrasi database modul penilaian multi-pewawancara + master kategori/pertanyaan (idempoten, aman dijalankan berulang) |
| `migrations/002_rls_policies.sql` | Kebijakan Row Level Security pada tabel penilaian (lapisan pertahanan kedua) |
| `README.md` | Dokumen ini |

## Cara Menjalankan (Lokal)

1. Simpan semua file di satu folder (jaga `vendor/` tetap sejajar dengan
   `index.html`).
2. Jalankan server statis (direkomendasikan):
   ```bash
   npx serve .        # atau: python3 -m http.server 8080
   ```
   Membuka `index.html` langsung dari file:// juga bisa, tetapi beberapa
   browser membatasi dynamic import modul dari file://.
3. Saat dibuka, splash menampilkan status **"Menghubungkan ke database
   Neon..."**. Saat pertama kali terhubung:
   - schema `testint` + keempat tabel dibuat otomatis (idempoten),
   - data dummy di-seed bila tabel masih kosong,
   - lalu halaman login tampil.
4. Indikator koneksi selalu terlihat di kanan atas topbar: titik **hijau**
   (terhubung), **oranye** (menyambung), **merah** (gagal + tombol *Coba
   Lagi* di splash).

Bila koneksi gagal (offline / kredensial berubah), splash menampilkan pesan
error database dan tombol **Coba Lagi** — aplikasi sengaja tidak menjalankan
mode offline, agar data selalu konsisten dengan Neon.

## Koneksi Neon

- Connection string ada di `script.js` → konstanta `NEON_CONNECTION_STRING`.
  Ganti di satu tempat tersebut bila pindah project/branch Neon.
- Aplikasi memakai **schema `testint`** pada database `neondb` — database ini
  juga berisi tabel aplikasi lain di schema `public`; keduanya tidak saling
  mengganggu. Jangan menghapus schema `public` milik aplikasi lain.
- Dua mode koneksi (otomatis):
  1. **HTTP** — `neon()` driver mengirim query lewat HTTPS ke proxy Neon
     (tanpa koneksi tetap, cocok untuk serverless/static hosting).
  2. **WebSocket** — fallback bila HTTP gagal (mis. CORS): protokol
     PostgreSQL berjalan di atas `wss://` via `Pool` driver.
- Skema & seed otomatis dibuat idempoten (ID dummy deterministik +
  `ON CONFLICT DO NOTHING`), sehingga aman dibuka dari banyak browser sekaligus.

> **PERINGATAN KEAMANAN (penting untuk produksi):** connection string
> tertanam di `script.js` yang berjalan di browser — setiap pengunjung halaman
> dapat membacanya, artinya dapat membaca/mengubah seluruh data. Untuk
> produksi: (1) letakkan REST API kecil (serverless function) sebagai proxy
> dan simpan kredensial di environment variable, (2) buat role Neon dengan hak
> terbatas, (3) hash password (bcrypt/argon2) dan verifikasi di server.
> Setup saat ini hanya untuk demo/testing.

## Akun Demo

| Role | Username | Password | Keterangan |
| --- | --- | --- | --- |
| Superadmin | `admin` | `admin123` | Akses penuh + CRUD semua data + ekspor |
| Pewawancara | `siti` | `siti123` | Memiliki penugasan & hasil untuk Andi |
| Pewawancara | `budi` | `budi123` | Memiliki penugasan untuk Dewi |
| Peserta | `andi` | `andi123` | Biodata lengkap, sudah dinilai (lulus) |
| Peserta | `rina` | `rina123` | Biodata kosong — untuk uji validasi & upload foto |
| Peserta | `dewi` | `dewi123` | Sudah ditugaskan 4 soal, belum dinilai |

## Alur Aplikasi

1. **Landing page** tampil saat membuka aplikasi: splash menampilkan progres
   koneksi database, lalu (untuk pengunjung baru) tetap tampil sampai total
   3 detik sebelum pindah ke halaman login.
2. Login (divalidasi terhadap tabel `users` di Neon) → token sesi disimpan di
   `localStorage`; selama sesi ada, buka ulang aplikasi langsung masuk ke
   dashboard (validasi ulang akun ke Neon; akun yang dihapus tidak bisa lagi
   masuk).
3. **Logout** tersedia di topbar setiap dashboard.

### Fitur per Role

- **Peserta** — Dashboard ringkas; formulir **Biodata wajib foto profil**
  (dikompresi otomatis di browser, validasi nama/email/telepon/alamat/
  pendidikan); **Daftar Pertanyaan** (hanya soal yang dicentang pewawancara);
  **Hasil Wawancara** (nilai per soal, total, catatan, status lulus/tidak
  lulus). Tidak ada tombol Download/Upload/Print di halaman peserta
  (satu-satunya upload adalah foto profil, sesuai kebutuhan biodata).
- **Pewawancara** — Dashboard statistik; **Peserta Tes** (data peserta +
  centang soal yang diujikan beserta **jadwal wawancara** opsional → tersimpan
  sebagai *assignment* di Neon); **Profil Pelamar** (read-only: kartu profil
  pasfoto 4×6 + popup biodata lengkap, hanya pelamar pada unit formasi
  penugasan aktifnya); **Daftar Pertanyaan** master (read-only);
  **Hasil Uji** (nilai per soal 0–100, total otomatis, catatan, status
  Lulus/Tidak Lulus/Menunggu). Tidak ada tombol Download/Upload/Print di
  halaman pewawancara.
- **Superadmin** — Dashboard statistik; CRUD penuh **Pengguna** (semua role,
  proteksi hapus diri sendiri & superadmin terakhir), CRUD **Pertanyaan**,
  **Pengaturan Pewawancara** (penugasan per unit formasi), **Distribusi
  Pelamar** (penempatan individual & massal per unit formasi), **Profil
  Pelamar** (tambah/edit/hapus profil, unggah & ganti pasfoto 4×6, pratinjau
  sebelum simpan, pencarian & filter), **Data Peserta** (foto profil tampil
  penuh), **Hasil Wawancara** (detail & hapus), dan **Ekspor Data** (JSON
  backup + CSV users/questions/results).

## Menu Profil Pelamar (Pewawancara & Superadmin)

Menu baru **Profil Pelamar** untuk pengelolaan biodata lengkap pelamar
(pasfoto rasio 4×6 cm, identitas, pendidikan, profesi/STR, formasi).

### Hak akses

- **Superadmin** — kelola penuh: tambah, edit, hapus (dengan konfirmasi),
  unggah/ganti/hapus foto, pratinjau profil sebelum menyimpan.
- **Pewawancara** — hanya melihat (read-only), dan hanya profil pelamar pada
  **unit formasi penugasan aktifnya** — pembatasan diterapkan **di dalam SQL**
  (JOIN `examiner_unit_assignments` aktif × `applicant_unit_assignments`),
  sehingga aman terhadap manipulasi browser/URL. Perubahan penugasan oleh
  Superadmin langsung mengubah daftar profil yang dapat diakses.
- **Peserta** — menu tidak tampil dan seluruh endpoint profil menolak aksesnya.
- Foto & data profil hanya berpindah melalui API yang memvalidasi sesi +
  role + penugasan pada setiap permintaan; tidak ada endpoint publik dan tidak
  ada data profil yang disimpan di `localStorage`.

### Relasi data (tanpa duplikasi)

- Tabel `testint.applicant_profiles` — satu baris per pelamar
  (`UNIQUE(applicant_id)`, `ON DELETE CASCADE` ke `users`). Profil **wajib**
  terhubung ke akun pelamar (data pendaftaran) yang sama dengan modul
  wawancara, sehingga tidak ada daftar pelamar terpisah.
- Unit penempatan **tidak disalin** ke profil — selalu dibaca langsung dari
  `applicant_unit_assignments`, sehingga perubahan di menu *Distribusi
  Pelamar* otomatis tampil di profil dan otomatis mengubah akses pewawancara.
- Pasfoto (rasio 2:3, crop otomatis dengan bias ke atas agar wajah tidak
  terpotong, kompresi JPEG ≤ 600px) tersimpan sebagai data URL di kolom
  `photo` — pola yang sama dengan foto profil akun — dan tetap tampil setelah
  logout/login/refresh. Bila Superadmin belum mengunggah pasfoto, kartu
  memakai foto biodata akun pelamar; bila keduanya kosong, tampil placeholder.

### Fitur tampilan

- **Daftar kartu** responsif: foto pasfoto, nama + gelar, profesi, formasi
  yang dilamar, unit penempatan.
- **Pencarian**: nama, NIK, profesi, kode formasi, unit penempatan.
- **Filter**: profesi, formasi, unit penempatan (opsi dibangun dari data nyata).
- **Popup detail**: foto besar rasio 4:6 + biodata terstruktur dalam 4 kelompok
  (A. Identitas & Biodata, B. Pendidikan, C. Informasi Profesi, D. Pendaftaran
  & Penempatan); ditutup via tombol, klik area luar, atau Esc; pada ponsel
  tampil hampir penuh layar dengan area scroll.
- **Form Superadmin**: pemilihan akun pelamar yang belum punya profil,
  unggah/ganti/hapus foto, pratinjau sebelum simpan, validasi NIK (16 digit),
  email, no. HP, tahun lulus, dan IPK.

## Pengaturan Pewawancara & Distribusi Pelamar (per Unit Formasi)

### Manajemen Pewawancara — menu Superadmin "Pengaturan Pewawancara"

- Unit formasi tersimpan di tabel `units` (contoh bawaan: **RSUD Aji Muhammad
  Idris, RSUD Dayaku Raja, UPTD Puskesmas, PSC 119** — nama unik, sistem
  menolak duplikasi; Superadmin dapat menambah unit baru).
- Superadmin menetapkan akun pewawancara ke unit formasi (tabel
  `examiner_unit_assignments`): satu unit boleh **banyak pewawancara** dan
  satu pewawancara boleh **banyak unit** (`UNIQUE(examiner_id, unit_id)`
  mencegah duplikat). Tampilan tabel relasi *Unit Formasi × Pewawancara*.
- Penugasan dapat **diubah** (ganti unit/pewawancara), **dicabut** (hapus),
  dan **diaktifkan/dinonaktifkan** (kolom `status`) — semua perubahan langsung
  berlaku pada akses pewawancara tanpa perlu re-deploy.

### Manajemen Distribusi Pelamar — menu Superadmin "Distribusi Pelamar"

- Seluruh pelamar + unit penempatan + status pelaksanaan wawancara (Belum /
  Sedang / Sudah diwawancarai) + jadwal + status hasil, dalam satu tabel.
- Penempatan **individual** (pilih unit per baris) maupun **massal**
  (centang banyak pelamar → terapkan ke satu unit). Pelamar juga bisa dilepas
  kembali menjadi "belum ditempatkan".
- Kartu jumlah pelamar per unit tampil di bagian atas; penempatan tersimpan
  di tabel `applicant_unit_assignments` (`UNIQUE(applicant_id)` — satu pelamar
  satu unit; "pindahkan" = perbarui baris yang sama).

### Pembatasan akses pewawancara (di lapisan data, bukan hanya UI)

- Setiap query pelamar milik pewawancara **difilter di dalam SQL** lewat JOIN
  `examiner_unit_assignments (status='aktif') × applicant_unit_assignments` —
  pewawancara hanya menerima baris unit penugasan aktifnya.
- Filter unit pada UI pewawancara juga divalidasi (minta unit di luar
  penugasan → ditolak), `saveAssignment`/`saveResult` memvalidasi unit pelamar
  dan memaksa `interviewer_id` = sesi aktif, dan seluruh endpoint manajemen
  (unit, penugasan pewawancara, distribusi, log) hanya untuk Superadmin.
- Status pelaksanaan: belum ada penugasan soal = **Belum**; sudah ditugaskan
  soal namun belum dinilai = **Sedang**; sudah ada hasil = **Sudah**.

### Audit log

Aktivitas penting dicatat di tabel `audit_log` (pengguna, aksi, waktu, data
yang berubah dalam JSONB): login, pembuatan/cabut/perubahan penugasan
pewawancara, penempatan/perpindahan pelamar, akses daftar pelamar oleh
pewawancara, penyimpanan hasil wawancara. 25 entri terbaru tampil pada menu
Pengaturan Pewawancara (khusus Superadmin).

### Sesi login server-side

Login membuat baris di tabel `sessions`: browser menyimpan **token acak**
sedangkan database menyimpan **SHA-256 token** (kedaluwarsa 7 hari). Sesi
tidak dapat dipalsukan dengan mengedit localStorage; logout menghapus sesi.

### Catatan desain data

- `assignments` dan `results` satu baris per peserta → `UNIQUE(participant_id)`
  dengan upsert `INSERT ... ON CONFLICT (participant_id) DO UPDATE`.
- Hapus peserta → penugasan & hasil ikut terhapus (`ON DELETE CASCADE`).
- Hapus pertanyaan → id-nya dibersihkan dari `assignments.question_ids`
  (filter jsonb) dan `results.scores` (operator `scores - id`), lalu total
  dihitung ulang di aplikasi.
- Foto profil disimpan sebagai data URL (kolom `photo` TEXT) — praktis untuk
  demo; untuk produksi sebaiknya disimpan di object storage dan database hanya
  menyimpan URL-nya.

## Penilaian Wawancara Multi-Pewawancara (modul utama)

Setiap pelamar dinilai secara **independen oleh maksimal 3 pewawancara**. Data
penilaian ketiga pewawancara tersimpan terpisah dan tidak saling terlihat.

### Alur singkat

1. **Superadmin** menetapkan panel melalui menu **Panel Wawancara**: pilih
   maksimal 3 pewawancara untuk setiap pelamar (batas dijaga trigger database
   `trg_panel_max3`; pewawancara juga wajib memiliki penugasan unit aktif).
2. Setiap **pewawancara** membuka menu **Penilaian Wawancara**: hanya pelamar
   yang ditugaskan kepadanya yang tampil. Form menampilkan seluruh pertanyaan
   aktif dikelompokkan per kategori, lengkap dengan indikator, bobot, rentang
   skor, kolom nilai, dan kolom catatan per pertanyaan.
3. Tombol **Simpan Sementara** (plus autosave berkala) menyimpan draft — nilai
   dapat dilanjutkan kapan saja tanpa duplikasi (`UNIQUE(applicant_id,
   examiner_id, question_id)` + upsert). Tombol **Finalisasi** mengunci
   penilaian: semua pertanyaan wajib bernilai dan rekomendasi wajib dipilih.
4. Sistem menghitung otomatis: **nilai akhir pewawancara** = Σ(nilai × bobot) ÷
   Σ(bobot) (bobot seragam = rata-rata), **total** = P1+P2+P3, dan **rata-rata**
   = total ÷ 3 — ditetapkan hanya setelah ketiga pewawancara final; pewawancara
   yang belum menilai tidak dianggap nol (status rekap "Belum Lengkap").
5. Setelah lengkap, hasil gabungan ditulis otomatis ke tabel `results`
   sehingga **Hasil Wawancara peserta**, **Data Peserta**, dan status
   pelaksanaan di modul lama tetap berfungsi tanpa duplikasi data.

### Privasi antar-pewawancara

- Nilai, catatan, rekomendasi, dan total milik pewawancara lain **tidak pernah
  dikirim** ke halaman pewawancara — `API.getScoringData` hanya mengembalikan
  sesi & skor milik sesi aktif (identitas diambil dari token sesi di database).
- Setiap query penilaian pewawancara memvalidasi **di dalam SQL**: keanggotaan
  panel + penugasan unit aktif + `examiner_id = sesi aktif`; penulisan atas
  nama pewawancara lain, skor untuk pertanyaan nonaktif, dan nilai di luar
  rentang ditolak di server.
- Menu Rekapitulasi, Panel Wawancara, buka-kembali penilaian, dan audit log
  hanya untuk Superadmin (divalidasi per permintaan, bukan sekadar menu).
- Keamanan level database: constraint `UNIQUE` anti-duplikat, trigger batas
  3 pewawancara, FK cascade, dan kebijakan **RLS** (`migrations/002`) untuk
  deployment dengan role database per-pengguna (pola `auth.uid()` bila
  dimigrasikan ke Supabase).

### Master Kategori & Pertanyaan (menu Kelola Pertanyaan)

- Dua tab: **Kategori** (kode, nama, deskripsi/tujuan, urutan, aktif/nonaktif —
  seed 15 kategori KAT-01..KAT-15) dan **Pertanyaan** (kode otomatis Q-0001..,
  isi pertanyaan, indikator jawaban, bobot, rentang skor minimal–maksimal,
  urutan ↑/↓, pindah kategori, target profesi "semua" atau profesi tertentu,
  aktif/nonaktif, serta **tambah beberapa pertanyaan sekaligus** satu baris
  per pertanyaan).
- Pertanyaan khusus profesi hanya tampil pada penilaian pelamar dengan profesi
  yang sesuai; pertanyaan nonaktif tidak muncul pada penilaian baru dan tidak
  menerima nilai baru (divalidasi di server). Fitur penugasan soal lama tetap
  berjalan untuk halaman Daftar Pertanyaan peserta.

### Rekapitulasi & Laporan (Superadmin)

- Tabel rekap per pelamar: formasi, unit, **nilai terpisah Pewawancara 1/2/3**,
  total, rata-rata, status Lengkap/Belum Lengkap/Belum Ditugaskan.
- Filter unit penempatan, profesi/formasi, status penilaian; pencarian nama.
- **Ekspor Excel** (.xls) dan **Cetak/PDF** (jendela cetak browser, termasuk
  cetak per pelamar dengan rincian nilai per kategori per pewawancara).
- Superadmin dapat **membuka kembali** penilaian final dengan **alasan wajib**
  (tercatat di kolom `reopened_*` dan audit log); skor pewawancara dipertahankan
  sebagai draft untuk dikoreksi lalu difinalisasi ulang.

### Wawancara Terpandu — penilaian cepat pilih-opsi (modul penilaian mudah)

Alur menilai yang lebih ringan, diakses dari tombol **Wawancara Terpandu** pada
menu **Peserta Tes** (atau tombol **Terpandu** pada menu Penilaian Wawancara):

1. **Pilih soal** — preset **Set Inti** (16 soal: 1 soal terbaik per kategori
   KAT-01..KAT-15 + soal khusus profesi pelamar) atau **Semua Soal Aktif**;
   boleh juga centang sendiri. Urutan sesi disusun mengalir dalam 6 tahap:
   Pembukaan → Motivasi/Komunikasi → Kompetensi Profesi → Pemecahan Masalah →
   Sikap Kerja → Penutup.
2. **Sesi terpandu** — satu pertanyaan per layar beserta indikator jawaban;
   pewawancara cukup memilih **1 dari 5 opsi rubrik** (Sangat Baik 95, Baik 85,
   Cukup 75, Kurang 65, Sangat Kurang 50 — deskripsi opsi disesuaikan indikator
   tiap soal, tersimpan di kolom `questions.rubric_options` dan dibuat oleh
   `migrations/003_rubric_terpandu.sql`). Nilai ditetapkan otomatis dan
   **tersimpan otomatis** (debounce 1,2 detik, indikator "Tersimpan HH:MM").
3. **Ringkasan & finalisasi** — subtotal per kategori, nilai akhir pratinjau,
   rekomendasi disarankan otomatis (≥ 75 → Lulus, tetap bisa diubah), daftar
   soal yang belum bernilai dapat diisi langsung dari halaman ringkasan, lalu
   **Simpan Sementara** atau **Finalisasi** (konfirmasi + kunci).
- Penyimpanan memakai `saveScoreDraft` / `finalizeSession` yang sama dengan
  form klasik → tabel, anti-duplikasi, audit log, dan sinkronisasi hasil
  identik. Finalisasi kini menerima **set soal pilihan pewawancara** (minimal
  1 soal bernilai); total dihitung dari soal yang dinilai, sehingga form
  klasik (wajib semua soal) dan mode terpandu (boleh set inti) bisa
  dipakai bergantian oleh pewawancara yang berbeda.
- Rubrik juga tersedia untuk **penilaian final (read-only)** dan tampilan
  ponsel (tanpa scroll horizontal pada lebar 390 px).

## Deploy ke GitHub Pages

1. Buat repository GitHub, mis. `test-int`.
2. Push seluruh isi folder ini (`index.html`, `style.css`, `script.js`,
   `vendor/`, dan opsional `schema.sql` + `README.md`) ke branch `main`.
3. GitHub → **Settings → Pages → Build and deployment**: Source *Deploy from
   a branch*, Branch `main`, folder `/ (root)` → Save.
4. Buka `https://<username>.github.io/test-int/` — aplikasi langsung terhubung
   ke Neon yang sama, data antar-browser konsisten.

## Endpoint REST (referensi bila nanti memakai backend proxy)

Bila ingin menutup kredensial dari klien, buat REST API kecil yang membaca
`DATABASE_URL` Neon (isi SQL-nya sudah ada di tiap fungsi `API.*` pada
`script.js`) lalu ganti isi `API.*` dengan `fetch()` — kode UI tidak perlu
diubah karena selalu memanggil `API` secara `await`:

```
POST   /api/login                  { username, password } → { user }
GET    /api/users                  → users[]
POST   /api/users                  { name, username, password, role, email }
GET    /api/users/:id              → user
PUT    /api/users/:id              { patch }   → user
DELETE /api/users/:id              (cascade penugasan & hasil)

GET    /api/questions              → questions[]
POST   /api/questions              { text, category }
PUT    /api/questions/:id          { text, category }
DELETE /api/questions/:id

GET    /api/assignments            → assignments[]
POST   /api/assignments            { participant_id, interviewer_id, question_ids }  (upsert)

GET    /api/results                → results[]
POST   /api/results                { participant_id, interviewer_id, assignment_id, scores, total, notes, status } (upsert)
DELETE /api/results/:id
```
