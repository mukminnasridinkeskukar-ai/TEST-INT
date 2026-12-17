# TEST-INT — Sistem Tes Wawancara

Aplikasi web multi-user untuk pelaksanaan tes wawancara dengan 3 role:
**Peserta**, **Pewawancara**, dan **Superadmin**.

Dibuat dengan **HTML + CSS + JavaScript vanilla (tanpa framework)** — siap
di-deploy ke **GitHub Pages**, dan strukturnya siap dimigrasikan ke
**Neon PostgreSQL** (serverless).

## Struktur File

| File | Keterangan |
| --- | --- |
| `index.html` | Halaman utama (landing/splash, login, shell dashboard) |
| `style.css` | Seluruh styling (navy + putih + aksen hijau/oranye, responsif) |
| `script.js` | Seluruh logika: data layer (localStorage + API siap Neon), auth, router, semua view |
| `schema.sql` | Struktur tabel untuk Neon PostgreSQL (`users`, `questions`, `assignments`, `results`) |
| `README.md` | Dokumen ini |

## Cara Menjalankan (Lokal)

1. Simpan semua file di satu folder.
2. Buka `index.html` di browser, **atau** (disarankan) jalankan server statis:
   ```bash
   npx serve .        # atau: python3 -m http.server 8080
   ```
3. Aplikasi langsung berjalan dengan **data dummy** di localStorage.

> Catatan: foto profil disimpan sebagai data URL di localStorage, jadi tidak
> butuh server. Bila data terasa "macet" setelah eksperimen, jalankan di
> console browser: `localStorage.clear()` lalu refresh (data dummy dibuat ulang).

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

1. **Landing page** tampil 3 detik saat pertama membuka aplikasi (belum login),
   lalu otomatis pindah ke halaman login.
2. Login (divalidasi) → disimpan di `localStorage` sebagai sesi; selama sesi
   ada, buka ulang aplikasi langsung masuk ke dashboard (tanpa splash/login).
3. **Logout** tersedia di topbar setiap dashboard.

### Fitur per Role

- **Peserta** — Dashboard ringkas; formulir **Biodata wajib foto profil**
  (dikompresi otomatis, validasi nama/email/telepon/alamat/pendidikan);
  **Daftar Pertanyaan** (hanya soal yang dicentang pewawancara);
  **Hasil Wawancara** (nilai per soal, total, catatan, status lulus/tidak lulus).
  Tidak ada tombol Download/Upload/Print di halaman peserta (satu-satunya
  upload adalah foto profil, sesuai kebutuhan biodata).
- **Pewawancara** — Dashboard statistik; **Peserta Tes** (data peserta +
  centang soal yang diujikan → tersimpan sebagai *assignment*); **Daftar
  Pertanyaan** master (read-only); **Hasil Uji** (nilai per soal 0–100, total
  otomatis, catatan, status Lulus/Tidak Lulus/Menunggu).
  Tidak ada tombol Download/Upload/Print di halaman pewawancara.
- **Superadmin** — Dashboard statistik; CRUD penuh **Pengguna** (semua role,
  proteksi hapus diri sendiri & superadmin terakhir), CRUD **Pertanyaan**,
  **Data Peserta** (foto profil tampil penuh), **Hasil Wawancara** (detail &
  hapus), dan **Ekspor Data** (JSON backup + CSV users/questions/results).

### Catatan desain data

- `assignments` dan `results` satu baris per peserta (upsert), sama seperti
  konstanta `UNIQUE(participant_id)` pada `schema.sql`.
- Hapus peserta → penugasan & hasil ikut terhapus (cascade).
- Hapus pertanyaan → id-nya dibersihkan dari `assignments.question_ids` dan
  `results.scores`, lalu total dihitung ulang.

## Deploy ke GitHub Pages

1. Buat repository GitHub, mis. `test-int`.
2. Push keempat file aplikasi (`index.html`, `style.css`, `script.js`, dan
   opsional `schema.sql`) ke branch `main`.
3. GitHub → **Settings → Pages → Build and deployment**:
   Source: *Deploy from a branch*, Branch: `main`, folder `/ (root)` → Save.
4. Buka `https://<username>.github.io/test-int/`.

## Migrasi ke Neon PostgreSQL

1. Buat project di [neon.tech](https://neon.tech), jalankan isi `schema.sql`
   di SQL Editor.
2. Bangun REST API kecil (mis. Express/Hono pada serverless function) yang
   membaca `DATABASE_URL` Neon dan mengekspos endpoint yang sudah tercantum
   di komentar tiap fungsi pada objek `API` di `script.js`:
   - `POST /api/login`, `GET|POST /api/users`, `GET|PUT|DELETE /api/users/:id`
   - `GET|POST /api/questions`, `GET|PUT|DELETE /api/questions/:id`
   - `GET /api/assignments`, `POST /api/assignments` (upsert per peserta)
   - `GET /api/results`, `POST /api/results` (upsert per peserta), `DELETE /api/results/:id`
3. Di `script.js`, set `API_BASE = 'https://api-anda.example'` dan ganti isi
   tiap fungsi `API.*` dengan `fetch()` (contoh endpoint ada di komentar).
   **Kode UI tidak perlu diubah** karena seluruh render memanggil `API` secara
   `await`.
4. Keamanan: verifikasi login dan hashing password (`bcrypt`/`argon2`)
   dilakukan di server, bukan di frontend.

## Rencana REST API (ringkas)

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
