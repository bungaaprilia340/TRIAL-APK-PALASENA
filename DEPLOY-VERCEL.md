# Panduan Deploy ke Vercel (Vercel + Turso)

Data (anggota, notulensi, PDF, foto) disimpan di **Turso** (database SQLite online, gratis untuk skala kecil).
Vercel hanya menjalankan aplikasinya. Tidak ada layanan lain yang perlu dibuat.

Kamu butuh 3 akun gratis: **GitHub**, **Turso**, dan **Vercel**.

---

## 1. Buat database di Turso
1. Daftar di https://turso.tech lalu buat database baru (misalnya `palasena`).
   Pilih lokasi yang paling dekat dengan Indonesia yang tersedia (Singapura atau Tokyo).
2. Salin **URL database** (bentuknya `libsql://palasena-namamu.turso.io`).
3. Buat **token** untuk database itu (di dashboard: *Create Token*) dan salin.

Alternatif lewat terminal (setelah memasang Turso CLI):
```
turso auth signup
turso db create palasena
turso db show palasena --url
turso db tokens create palasena
```

## 2. Uji koneksi dari komputermu (opsional tapi disarankan)
Di PowerShell, di dalam folder proyek:
```
npm install
$env:TURSO_DATABASE_URL="libsql://palasena-namamu.turso.io"
$env:TURSO_AUTH_TOKEN="token-dari-turso"
npm run cek-db
```
Harus muncul tulisan **"Koneksi BERHASIL"**. Kalau gagal, periksa lagi URL dan token.

## 3. Unggah kode ke GitHub
Buat repository baru (boleh *private*), lalu di folder proyek:
```
git init
git add .
git commit -m "PALASENA"
git branch -M main
git remote add origin https://github.com/USERNAME/NAMA-REPO.git
git push -u origin main
```
File `.gitignore` sudah menjaga agar `node_modules`, database lokal, dan file `.env` tidak ikut terunggah.
**Jangan pernah mengunggah token Turso atau JWT_SECRET ke GitHub.**

## 4. Deploy di Vercel
1. Di https://vercel.com pilih **Add New > Project**, lalu **Import** repository tadi.
2. *Framework Preset*: **Other**. Kolom *Build Command* dan *Output Directory* biarkan kosong.
3. Buka **Environment Variables** dan isi:

| Nama | Isi |
|---|---|
| `TURSO_DATABASE_URL` | URL database dari langkah 1 |
| `TURSO_AUTH_TOKEN` | token dari langkah 1 |
| `JWT_SECRET` | teks acak panjang (lihat di bawah) |
| `ADMIN_USERNAME` | username admin pertama, misalnya `admin` |
| `ADMIN_PASSWORD` | password admin yang kuat (dipakai saat akun admin dibuat pertama kali) |

Membuat `JWT_SECRET` acak:
```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
4. Klik **Deploy**. Setelah selesai, buka alamat `https://nama-proyek.vercel.app`.
5. Login dengan `ADMIN_USERNAME` dan `ADMIN_PASSWORD`. Tabel di database dibuat otomatis pada permintaan pertama
   (permintaan pertama bisa terasa agak lambat).
6. Ganti password admin lewat menu **Akun > Profil Saya** kalau perlu.

> Mengubah Environment Variables di Vercel baru berlaku setelah **Redeploy**.

## 5. Pasang seperti aplikasi di HP
Buka alamat Vercel di Chrome HP, lalu menu titik tiga > **Install app** / **Tambahkan ke layar utama**.
HTTPS sudah otomatis dari Vercel, jadi syarat install terpenuhi.

---

## Hal yang perlu diketahui
- **Batas ukuran Vercel**: isi permintaan dan respons fungsi maksimal sekitar 4,5 MB. Karena itu foto dokumentasi
  otomatis dikecilkan di browser (maks 1200 px), dan PDF yang lebih dari 4,2 MB akan ditolak dengan pesan
  *"Kurangi jumlah foto dokumentasi"*. Dalam pemakaian normal (12 foto) PDF jauh di bawah batas itu.
- **Paket Hobby Vercel** untuk pemakaian pribadi/non-komersial. Baca syaratnya di situs Vercel.
- **Wilayah server**: `vercel.json` memakai Singapura (`sin1`). Pilih lokasi database Turso yang dekat agar cepat.
- **Kop surat PDF**: ganti file `assets/kop.jpg` (JPG) dengan kop organisasimu.
- **Lupa password admin**: isi `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` di terminal, lalu
  `node reset-admin.js admin passwordbaru`.
- **Cadangan data**: lakukan berkala lewat dashboard Turso, atau dengan CLI
  `turso db shell palasena .dump > cadangan.sql`.
- **Data dari komputer lokal tidak ikut pindah** otomatis (database lokal terpisah dari Turso).
  Isi ulang lewat aplikasi, atau minta dibuatkan skrip pemindahan.
- **Kalau muncul error 500** setelah deploy: buka Vercel > proyekmu > **Logs**. Penyebab tersering:
  variabel lingkungan belum diisi atau salah ketik, atau token Turso salah.

## Menjalankan di komputer sendiri
```
npm install
npm start
```
Tanpa variabel `TURSO_*`, aplikasi memakai database lokal `palasena.db` (tidak perlu akun apa pun).
Jika `TURSO_DATABASE_URL` diisi, aplikasi memakai Turso.
