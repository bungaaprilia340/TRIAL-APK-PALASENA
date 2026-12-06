'use strict';
// Aplikasi Express (dipakai server.js untuk lokal dan api/index.js untuk Vercel).
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const db = require('./db');
const { buildNotulensiPdf } = require('./pdf');

const PROD = process.env.NODE_ENV === 'production';
const ON_VERCEL = !!process.env.VERCEL;
const SECRET = process.env.JWT_SECRET || 'ganti-rahasia-ini';
if (!process.env.JWT_SECRET) console.warn('PERINGATAN: JWT_SECRET belum diatur. Hanya boleh untuk percobaan lokal.');

const PENGURUS = ['ketum', 'sekretaris', 'bendahara', 'pembina'];
const ASSIGNABLE = ['anggota', ...PENGURUS];
const INTERNAL = ['admin', ...PENGURUS];
const MANAGE_ROLES = ['admin', 'ketum'];

// ---------------------------------------------------------------- utilitas
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; this.isHttp = true; } }
const A = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);   // tangkap error async
const str = (v) => (typeof v === 'string' ? v : '');
const val = (v, max) => str(v).trim().slice(0, max) || null;
const jsonOr = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const DUMMY = '$2a$10$chfSvkgMOyDiJFRuWX5fLOMir97h55zAESYvzhtOrkcdSLWZ8VUvG';
const okPw = (pw) => pw.length > 0 && Buffer.byteLength(pw) <= 72;   // batas bcrypt
const ipOf = (req) => (ON_VERCEL && String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim()) || req.ip;

// ---------------------------------------------------------------- skema database
const SCHEMA = '2';
async function init() {
  if (PROD && (!process.env.JWT_SECRET || SECRET.length < 16)) throw new Error('JWT_SECRET belum diatur (minimal 16 karakter acak).');
  await db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
  const m = await db.get("SELECT v FROM meta WHERE k='schema'");
  if (m && m.v === SCHEMA) return;                       // sudah mutakhir: lewati agar start cepat

  await db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nama TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'anggota',
  status TEXT NOT NULL DEFAULT 'aktif',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS notulensi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  judul TEXT NOT NULL,
  forum TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  keterangan TEXT,
  file_name TEXT NOT NULL,
  file_key TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  uploaded_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS notulensi_foto (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  notulensi_id INTEGER NOT NULL,
  file_key TEXT NOT NULL,
  size INTEGER NOT NULL,
  urutan INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS files (k TEXT PRIMARY KEY, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS rate (k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL);`);

  const addCols = async (table, cols) => {
    const have = (await db.all(`PRAGMA table_info(${table})`)).map((c) => c.name);
    for (const [c, t] of cols) if (!have.includes(c)) await db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${t}`);
  };
  await addCols('users', [['nama_rimba', 'TEXT'], ['kelas', 'TEXT'], ['nis', 'TEXT'], ['nisn', 'TEXT'], ['angkatan', 'INTEGER']]);
  await addCols('notulensi', [['waktu', 'TEXT'], ['lokasi', 'TEXT'], ['agenda', 'TEXT'], ['absensi', 'TEXT'], ['isi', 'TEXT']]);

  if (!(await db.get("SELECT 1 AS x FROM users WHERE role='admin'"))) {
    if (PROD && !process.env.ADMIN_PASSWORD) throw new Error('ADMIN_PASSWORD belum diatur (dibutuhkan untuk membuat akun admin pertama).');
    const u = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
    const p = process.env.ADMIN_PASSWORD || 'admin123';
    await db.run('INSERT INTO users(nama,username,password_hash,role) VALUES (?,?,?,?)', ['Administrator', u, await bcrypt.hash(p, 10), 'admin']);
    console.log(`Akun admin dibuat -> username: ${u}`);
    if (!process.env.ADMIN_PASSWORD) console.warn('PERINGATAN: ADMIN_PASSWORD belum diatur, memakai "admin123". Segera ganti!');
  }
  await db.run("INSERT INTO meta(k,v) VALUES('schema',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", [SCHEMA]);
}
let initPromise = null;
const ensureReady = () => {
  if (!initPromise) initPromise = init().catch((e) => { initPromise = null; throw e; });   // gagal -> coba lagi di permintaan berikutnya
  return initPromise;
};
const ready = ensureReady();
ready.catch((e) => console.error('Gagal menyiapkan database:', e.message));

// ---------------------------------------------------------------- pembatas percobaan (disimpan di database)
async function hit(key, windowMs) {
  const now = Date.now();
  const r = await db.get(
    `INSERT INTO rate(k,n,reset) VALUES (?,1,?)
     ON CONFLICT(k) DO UPDATE SET n = CASE WHEN rate.reset < ? THEN 1 ELSE rate.n + 1 END,
                                  reset = CASE WHEN rate.reset < ? THEN ? ELSE rate.reset END
     RETURNING n, reset`, [key, now + windowMs, now, now, now + windowMs]);
  if (Math.random() < 0.02) db.run('DELETE FROM rate WHERE reset < ?', [now]).catch(() => {});
  return r;
}
const secsLeft = (c) => Math.max(1, Math.ceil((c.reset - Date.now()) / 1000));
const tooMany = (res, s) => res.status(429).json({ error: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(s / 60)} menit.` });

// ---------------------------------------------------------------- app & middleware
const app = express();
app.disable('x-powered-by');
if (PROD) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  if (PROD) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
});
app.use((req, res, next) => ensureReady().then(() => next(), (e) => { console.error('Database belum siap:', e.message); next(e); }));
app.use(cookieParser());

const setCookie = (res, user) => {
  const token = jwt.sign({ id: user.id }, SECRET, { algorithm: 'HS256', expiresIn: '7d' });
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 7 * 864e5, secure: PROD });
};
// User dari database (atau null). Hasilnya disimpan per-request agar tidak query berulang.
async function getUser(req) {
  if (req._u !== undefined) return req._u;
  let u = null;
  try {
    const { id } = jwt.verify(req.cookies.token, SECRET, { algorithms: ['HS256'] });
    u = (await db.get('SELECT id,nama,username,role,status FROM users WHERE id=?', [id])) || null;
  } catch { u = null; }
  req._u = u;
  return u;
}

const smallJson = express.json({ limit: '10kb' });
const bigJson = express.json({ limit: '3mb' });            // isi notulensi bisa sangat panjang (batas Vercel 4,5 MB)
app.use(A(async (req, res, next) => {
  const big = req.path.startsWith('/api/notulensi') && req.method !== 'GET' && (await getUser(req));
  (big ? bigJson : smallJson)(req, res, next);
}));
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

const auth = A(async (req, res, next) => {
  const u = await getUser(req);
  if (!u) return res.status(401).json({ error: 'Belum login' });
  req.user = u; next();
});
const internalOnly = (req, res, next) =>
  INTERNAL.includes(req.user.role) ? next() : res.status(403).json({ error: 'Khusus pengurus' });
const manageOnly = (req, res, next) =>
  MANAGE_ROLES.includes(req.user.role) ? next() : res.status(403).json({ error: 'Hanya admin atau Ketua Umum' });

// Halaman terlindungi (folder views/) hanya dikirim jika sudah login
const PAGES = {
  '/dashboard.html': () => fs.readFileSync(path.join(__dirname, 'views', 'dashboard.html')),
  '/anggota.html': () => fs.readFileSync(path.join(__dirname, 'views', 'anggota.html')),
  '/profil.html': () => fs.readFileSync(path.join(__dirname, 'views', 'profil.html')),
  '/notulensi.html': () => fs.readFileSync(path.join(__dirname, 'views', 'notulensi.html')),
};
app.get(Object.keys(PAGES), A(async (req, res) => {
  if (!(await getUser(req))) return res.redirect('/');
  res.set('Cache-Control', 'no-store').type('html').send(PAGES[req.path]());
}));
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------- akun
const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;
const USERNAME_MSG = 'Username 3-20 karakter: huruf kecil, angka, titik, atau underscore';

app.post('/api/register', A(async (req, res) => {
  const c = await hit('reg:' + ipOf(req), 3600e3);
  if (c.n > 10) return tooMany(res, secsLeft(c));
  const nama = str(req.body?.nama).trim();
  const un = str(req.body?.username).trim().toLowerCase();
  const pw = str(req.body?.password);
  if (nama.length < 2) return res.status(400).json({ error: 'Nama lengkap wajib diisi' });
  if (!USERNAME_RE.test(un)) return res.status(400).json({ error: USERNAME_MSG });
  if (pw.length < 6) return res.status(400).json({ error: 'Password minimal 6 karakter' });
  if (!okPw(pw)) return res.status(400).json({ error: 'Password terlalu panjang (maksimal 72 karakter)' });
  try {
    const r = await db.run("INSERT INTO users(nama,username,password_hash,role,status) VALUES (?,?,?, 'anggota','aktif')",
      [nama.slice(0, 60), un, await bcrypt.hash(pw, 10)]);
    setCookie(res, { id: r.lastInsertRowid });
    res.json({ ok: true });
  } catch (e) {
    if (db.isUnique(e)) return res.status(409).json({ error: 'Username sudah dipakai' });
    throw e;
  }
}));

app.post('/api/login', A(async (req, res) => {
  const ip = ipOf(req);
  const un = str(req.body?.username).trim().toLowerCase().slice(0, 40);
  const pw = str(req.body?.password);
  const key = 'fail:' + ip + '|' + un;

  const all = await hit('ip:' + ip, 15 * 60e3);                    // semua percobaan dari 1 IP
  if (all.n > 30) return tooMany(res, secsLeft(all));
  const f = await db.get('SELECT n,reset FROM rate WHERE k=?', [key]);   // gagal berulang untuk username yang sama
  if (f && f.reset > Date.now() && f.n >= 5) return tooMany(res, secsLeft(f));

  const u = await db.get('SELECT * FROM users WHERE username=?', [un]);
  // Selalu jalankan bcrypt (juga saat akun tidak ada) agar waktu respons sama
  const match = await bcrypt.compare(okPw(pw) ? pw : 'x', u ? u.password_hash : DUMMY);
  if (!u || !okPw(pw) || !match) {
    await hit(key, 15 * 60e3);
    return res.status(401).json({ error: 'Username atau password salah' });
  }
  await db.run('DELETE FROM rate WHERE k=?', [key]);
  setCookie(res, u);
  res.json({ ok: true });
}));

app.post('/api/logout', (req, res) => { res.clearCookie('token', { path: '/' }); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json(req.user));

app.get('/api/dashboard', auth, A(async (req, res) => {
  const [s, arsip] = await Promise.all([
    db.get(`SELECT COALESCE(SUM(role='anggota' AND status='aktif'),0) AS aktif,
                   COALESCE(SUM(role='anggota' AND status='nonaktif'),0) AS non,
                   COALESCE(SUM(role IN ('ketum','sekretaris','bendahara','pembina')),0) AS pengurus FROM users`),
    db.get('SELECT COUNT(*) AS c FROM notulensi'),
  ]);
  const data = { user: req.user, stats: { anggotaAktif: s.aktif, anggotaNonaktif: s.non, pengurus: s.pengurus }, arsip: { notulensi: arsip.c } };
  if (INTERNAL.includes(req.user.role)) {
    data.canManageRoles = MANAGE_ROLES.includes(req.user.role);
    data.users = await db.all('SELECT id,nama,username,role,status,nama_rimba,kelas,nis,nisn,angkatan FROM users ORDER BY nama');
  }
  res.json(data);
}));

app.patch('/api/users/:id/status', auth, internalOnly, A(async (req, res) => {
  const { status } = req.body || {};
  if (!['aktif', 'nonaktif'].includes(status)) return res.status(400).json({ error: 'Status tidak valid' });
  await db.run("UPDATE users SET status=? WHERE id=? AND role!='admin'", [status, Number(req.params.id)]);
  res.json({ ok: true });
}));

app.patch('/api/users/:id/role', auth, manageOnly, A(async (req, res) => {
  const { role } = req.body || {};
  const id = Number(req.params.id);
  if (!ASSIGNABLE.includes(role)) return res.status(400).json({ error: 'Jabatan tidak valid' });
  if (id === req.user.id) return res.status(400).json({ error: 'Tidak bisa mengubah jabatan sendiri' });
  const r = await db.run("UPDATE users SET role=? WHERE id=? AND role!='admin'", [role, id]);
  if (!r.changes) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- anggota
const JABATAN_ORDER = "CASE role WHEN 'ketum' THEN 1 WHEN 'sekretaris' THEN 2 WHEN 'bendahara' THEN 3 WHEN 'pembina' THEN 4 ELSE 5 END";

// Daftar anggota aktif. NIS & NISN hanya dikirim ke pengurus/admin; username hanya ke yang boleh mengedit.
app.get('/api/anggota', auth, A(async (req, res) => {
  const internal = INTERNAL.includes(req.user.role);
  const canEdit = MANAGE_ROLES.includes(req.user.role);
  const rows = await db.all(
    `SELECT id,nama,username,role,nama_rimba,kelas,nis,nisn,angkatan FROM users
     WHERE status='aktif' AND role!='admin' ORDER BY ${JABATAN_ORDER}, nama COLLATE NOCASE`);
  res.json({
    meId: req.user.id,
    canEdit,
    anggota: rows.map((r) => {
      const o = { ...r };
      if (!internal) { o.nis = null; o.nisn = null; }
      if (!canEdit) delete o.username;
      return o;
    }),
  });
}));

// Validasi data anggota -> { error } atau nilai yang sudah bersih
function parseMember(b) {
  const nama = str(b.nama).trim();
  if (nama.length < 2) return { error: 'Nama lengkap wajib diisi' };
  const nis = val(b.nis, 20), nisn = val(b.nisn, 20);
  if (nis && !/^[0-9/.\-]+$/.test(nis)) return { error: 'NIS hanya boleh berisi angka dan tanda / . -' };
  if (nisn && !/^\d+$/.test(nisn)) return { error: 'NISN hanya boleh berisi angka' };
  let angkatan = null;
  const ang = String(b.angkatan ?? '').trim();
  if (ang !== '') {
    angkatan = Number(ang);
    if (!Number.isInteger(angkatan) || angkatan < 1 || angkatan > 99) return { error: 'Angkatan harus angka 1-99' };
  }
  return { nama: nama.slice(0, 60), nama_rimba: val(b.nama_rimba, 40), kelas: val(b.kelas, 20), nis, nisn, angkatan };
}

app.post('/api/anggota', auth, manageOnly, A(async (req, res) => {
  const b = req.body || {};
  const m = parseMember(b);
  if (m.error) return res.status(400).json({ error: m.error });
  const un = str(b.username).trim().toLowerCase();
  if (!USERNAME_RE.test(un)) return res.status(400).json({ error: USERNAME_MSG });
  const pw = str(b.password);
  if (pw.length < 6) return res.status(400).json({ error: 'Password minimal 6 karakter' });
  if (!okPw(pw)) return res.status(400).json({ error: 'Password terlalu panjang (maksimal 72 karakter)' });
  let role = 'anggota';
  if (b.role !== undefined && b.role !== '') {
    if (!ASSIGNABLE.includes(b.role)) return res.status(400).json({ error: 'Jabatan tidak valid' });
    role = b.role;
  }
  try {
    await db.run("INSERT INTO users(nama,username,password_hash,role,status,nama_rimba,kelas,nis,nisn,angkatan) VALUES (?,?,?,?, 'aktif',?,?,?,?,?)",
      [m.nama, un, await bcrypt.hash(pw, 10), role, m.nama_rimba, m.kelas, m.nis, m.nisn, m.angkatan]);
  } catch (e) {
    if (db.isUnique(e)) return res.status(409).json({ error: 'Username sudah dipakai' });
    throw e;
  }
  res.json({ ok: true });
}));

app.patch('/api/anggota/:id', auth, manageOnly, A(async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const m = parseMember(b);
  if (m.error) return res.status(400).json({ error: m.error });
  const target = await db.get("SELECT id,role,username FROM users WHERE id=? AND role!='admin'", [id]);
  if (!target) return res.status(404).json({ error: 'Anggota tidak ditemukan' });

  let un = target.username;
  if (b.username !== undefined) {
    un = str(b.username).trim().toLowerCase();
    if (!USERNAME_RE.test(un)) return res.status(400).json({ error: USERNAME_MSG });
  }
  let role = target.role;
  if (b.role !== undefined && b.role !== target.role) {
    if (!ASSIGNABLE.includes(b.role)) return res.status(400).json({ error: 'Jabatan tidak valid' });
    if (id === req.user.id) return res.status(400).json({ error: 'Tidak bisa mengubah jabatan sendiri' });
    role = b.role;
  }
  const pw = str(b.password);
  let hash = null;                       // kosong = password tidak diubah
  if (pw !== '') {
    if (pw.length < 6) return res.status(400).json({ error: 'Password minimal 6 karakter' });
    if (!okPw(pw)) return res.status(400).json({ error: 'Password terlalu panjang (maksimal 72 karakter)' });
    hash = await bcrypt.hash(pw, 10);
  }
  try {
    await db.run('UPDATE users SET nama=?,username=?,nama_rimba=?,kelas=?,nis=?,nisn=?,angkatan=?,role=?,password_hash=COALESCE(?,password_hash) WHERE id=?',
      [m.nama, un, m.nama_rimba, m.kelas, m.nis, m.nisn, m.angkatan, role, hash, id]);
  } catch (e) {
    if (db.isUnique(e)) return res.status(409).json({ error: 'Username sudah dipakai' });
    throw e;
  }
  res.json({ ok: true });
}));

app.delete('/api/anggota/:id', auth, manageOnly, A(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'Tidak bisa menghapus akun sendiri' });
  const r = await db.run("DELETE FROM users WHERE id=? AND role!='admin'", [id]);
  if (!r.changes) return res.status(404).json({ error: 'Anggota tidak ditemukan' });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- profil sendiri
app.get('/api/profile', auth, A(async (req, res) => {
  res.json(await db.get('SELECT id,nama,username,role,status,nama_rimba,kelas,nis,nisn,angkatan FROM users WHERE id=?', [req.user.id]));
}));

app.patch('/api/profile', auth, A(async (req, res) => {
  const b = req.body || {};
  const un = str(b.username).trim().toLowerCase();
  if (!USERNAME_RE.test(un)) return res.status(400).json({ error: USERNAME_MSG });
  try {
    if (req.user.role === 'admin') {
      const nama = str(b.nama).trim();
      if (nama.length < 2) return res.status(400).json({ error: 'Nama lengkap wajib diisi' });
      await db.run('UPDATE users SET nama=?,username=? WHERE id=?', [nama.slice(0, 60), un, req.user.id]);
    } else {
      const m = parseMember(b);
      if (m.error) return res.status(400).json({ error: m.error });
      await db.run('UPDATE users SET nama=?,username=?,nama_rimba=?,kelas=?,nis=?,nisn=?,angkatan=? WHERE id=?',
        [m.nama, un, m.nama_rimba, m.kelas, m.nis, m.nisn, m.angkatan, req.user.id]);
    }
  } catch (e) {
    if (db.isUnique(e)) return res.status(409).json({ error: 'Username sudah dipakai' });
    throw e;
  }
  res.json({ ok: true });
}));

app.post('/api/profile/password', auth, A(async (req, res) => {
  const c = await hit('pw:' + req.user.id, 15 * 60e3);
  if (c.n > 10) return tooMany(res, secsLeft(c));
  const cur = str(req.body?.current), pw = str(req.body?.password);
  const u = await db.get('SELECT password_hash FROM users WHERE id=?', [req.user.id]);
  if (!okPw(cur) || !(await bcrypt.compare(cur, u.password_hash))) return res.status(400).json({ error: 'Password saat ini salah' });
  if (pw.length < 6) return res.status(400).json({ error: 'Password baru minimal 6 karakter' });
  if (!okPw(pw)) return res.status(400).json({ error: 'Password terlalu panjang (maksimal 72 karakter)' });
  await db.run('UPDATE users SET password_hash=? WHERE id=?', [await bcrypt.hash(pw, 10), req.user.id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- arsip notulensi (form -> PDF otomatis)
const ARSIP_ROLES = ['admin', 'ketum', 'sekretaris'];   // boleh buat / edit / hapus (semua yang login boleh melihat)
const FORUM = ['Rapat Pengurus', 'Rapat Anggota', 'Rapat Koordinasi', 'Forum Calon Anggota', 'Musyawarah', 'Forum Lainnya'];
const FILE_TYPES = {
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text', txt: 'text/plain; charset=utf-8',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
};
const INLINE_OK = ['pdf', 'jpg', 'jpeg', 'png'];
const MAX_FOTO = 4 * 1024 * 1024, MAX_FOTO_COUNT = 12;                       // foto sudah dikecilkan browser (~100-300 KB)
const MAX_PDF = ON_VERCEL ? 4.2 * 1024 * 1024 : 50 * 1024 * 1024;           // Vercel membatasi respons fungsi 4,5 MB
const KOP = () => fs.readFileSync(path.join(__dirname, 'assets', 'kop.jpg')); // ganti file ini untuk kop surat lain
const ROLE_LABEL = { admin: 'Admin', ketum: 'Ketua Umum', sekretaris: 'Sekretaris', bendahara: 'Bendahara', pembina: 'Pembina', anggota: 'Anggota' };
const LEGACY_DIR = path.join(__dirname, 'uploads');                          // file unggahan versi lama (lokal)

const extOf = (name) => (str(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
const imgExt = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' ? 'png' : null);
const cleanName = (n) => str(n).replace(/[\\/\r\n"]/g, '_').slice(0, 120) || 'dokumen';
const arsipOnly = (req, res, next) =>
  ARSIP_ROLES.includes(req.user.role) ? next() : res.status(403).json({ error: 'Hanya admin, Ketua Umum, atau Sekretaris' });
const rawImg = express.raw({ type: () => true, limit: MAX_FOTO });

// File (PDF & foto) disimpan di database, tabel `files`
async function putFile(buf, ext) {
  const key = crypto.randomBytes(16).toString('hex') + '.' + ext;
  await db.run('INSERT INTO files(k,data) VALUES (?,?)', [key, buf]);
  return key;
}
async function getFile(key) {
  const r = await db.get('SELECT data FROM files WHERE k=?', [key]);
  if (r) return db.toBuffer(r.data);
  try { return fs.readFileSync(path.join(LEGACY_DIR, path.basename(key))); } catch { return null; }   // unggahan versi lama
}
async function delFile(key) {
  if (!key) return;
  await db.run('DELETE FROM files WHERE k=?', [key]);
  try { fs.unlinkSync(path.join(LEGACY_DIR, path.basename(key))); } catch {}
}

function parseNotulensi(b) {
  const judul = str(b.judul).trim();
  if (judul.length < 3) return { error: 'Nama forum minimal 3 karakter' };
  if (!FORUM.includes(b.forum)) return { error: 'Jenis forum tidak valid' };
  const tanggal = str(b.tanggal);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || isNaN(Date.parse(tanggal))) return { error: 'Tanggal tidak valid' };
  const isi = str(b.isi).replace(/\r\n?/g, '\n').trim();
  if (!isi) return { error: 'Isi notulensi wajib diisi' };
  if (isi.length > 1000000) return { error: 'Isi notulensi terlalu panjang' };
  const absensi = (Array.isArray(b.absensi) ? b.absensi : []).slice(0, 20)
    .map((r) => ({ label: str(r && r.label).trim().slice(0, 40), names: str(r && r.names).replace(/\r\n?/g, '\n').trim().slice(0, 20000) }))
    .filter((r) => r.label && r.names);
  return { judul: judul.slice(0, 120), forum: b.forum, tanggal, waktu: val(b.waktu, 60), lokasi: val(b.lokasi, 120), agenda: val(b.agenda, 300), isi, absensi: JSON.stringify(absensi) };
}

// Buat ulang PDF dari data + foto, lalu ganti file lama
async function regenPdf(id) {
  const n = await db.get('SELECT n.*, u.nama AS pembuat, u.role AS pembuat_role FROM notulensi n LEFT JOIN users u ON u.id=n.uploaded_by WHERE n.id=?', [id]);
  if (!n) return;
  const fotos = [];
  for (const f of await db.all('SELECT file_key FROM notulensi_foto WHERE notulensi_id=? ORDER BY urutan,id', [id])) {
    const b = await getFile(f.file_key);
    if (b) fotos.push(b);
  }
  const notulis = n.pembuat ? `${n.pembuat}${ROLE_LABEL[n.pembuat_role] ? ' (' + ROLE_LABEL[n.pembuat_role] + ')' : ''}` : '';
  const buf = await buildNotulensiPdf({ ...n, absensi: jsonOr(n.absensi, []), fotos, notulis }, KOP());
  if (buf.length > MAX_PDF) throw new HttpError(400, `PDF melebihi ${(MAX_PDF / 1048576).toFixed(1)} MB. Kurangi jumlah foto dokumentasi lalu simpan lagi.`);
  const key = await putFile(buf, 'pdf');
  const old = n.file_key;
  await db.run('UPDATE notulensi SET file_name=?,file_key=?,file_size=? WHERE id=?', [cleanName(`Notulensi ${n.judul} ${n.tanggal}.pdf`), key, buf.length, id]);
  await delFile(old);
}

app.get('/api/notulensi', auth, A(async (req, res) => {
  const rows = await db.all(
    `SELECT n.id,n.judul,n.forum,n.tanggal,n.waktu,n.lokasi,COALESCE(n.agenda,n.keterangan) AS agenda,n.file_name,n.file_size,n.created_at,
            (n.isi IS NOT NULL) AS dari_form, u.nama AS pengunggah,
            (SELECT COUNT(*) FROM notulensi_foto f WHERE f.notulensi_id=n.id) AS jml_foto
     FROM notulensi n LEFT JOIN users u ON u.id=n.uploaded_by ORDER BY n.tanggal DESC, n.id DESC`);
  res.json({
    canManage: ARSIP_ROLES.includes(req.user.role),
    forum: FORUM,
    notulensi: rows.map((r) => ({ ...r, dari_form: !!r.dari_form, inline: INLINE_OK.includes(extOf(r.file_name)) })),
  });
}));

app.get('/api/notulensi/:id', auth, A(async (req, res) => {          // detail lengkap (untuk form edit)
  const n = await db.get('SELECT id,judul,forum,tanggal,waktu,lokasi,agenda,absensi,isi FROM notulensi WHERE id=?', [Number(req.params.id)]);
  if (!n) return res.status(404).json({ error: 'Notulensi tidak ditemukan' });
  const fotos = (await db.all('SELECT id FROM notulensi_foto WHERE notulensi_id=? ORDER BY urutan,id', [n.id])).map((f) => f.id);
  res.json({ ...n, absensi: jsonOr(n.absensi, []), fotos });
}));

app.get('/api/notulensi/:id/file', auth, A(async (req, res) => {      // PDF (atau file lama hasil unggahan)
  const n = await db.get('SELECT file_name,file_key FROM notulensi WHERE id=?', [Number(req.params.id)]);
  const buf = n && n.file_key ? await getFile(n.file_key) : null;
  if (!buf) return res.status(404).json({ error: 'File tidak ditemukan' });
  const ext = extOf(n.file_name);
  const inline = req.query.inline === '1' && INLINE_OK.includes(ext);
  res.set({
    'Content-Type': FILE_TYPES[ext] || 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(cleanName(n.file_name))}`,
    'Content-Security-Policy': "frame-ancestors 'none'",   // agar penampil PDF di browser tidak terblokir
    'Cache-Control': 'private, no-store',
  });
  res.send(buf);
}));

app.post('/api/notulensi', auth, arsipOnly, A(async (req, res) => {
  const m = parseNotulensi(req.body || {});
  if (m.error) return res.status(400).json({ error: m.error });
  const r = await db.run("INSERT INTO notulensi(judul,forum,tanggal,waktu,lokasi,agenda,absensi,isi,file_name,file_key,file_size,uploaded_by) VALUES (?,?,?,?,?,?,?,?, '', '', 0, ?)",
    [m.judul, m.forum, m.tanggal, m.waktu, m.lokasi, m.agenda, m.absensi, m.isi, req.user.id]);
  const id = r.lastInsertRowid;
  try { await regenPdf(id); } catch (e) { await db.run('DELETE FROM notulensi WHERE id=?', [id]); throw e; }
  res.json({ ok: true, id });
}));

app.patch('/api/notulensi/:id', auth, arsipOnly, A(async (req, res) => {
  const id = Number(req.params.id);
  const cur = await db.get('SELECT isi FROM notulensi WHERE id=?', [id]);
  if (!cur) return res.status(404).json({ error: 'Notulensi tidak ditemukan' });
  if (cur.isi == null) return res.status(400).json({ error: 'Notulensi lama (file unggahan) tidak bisa diedit, hapus lalu buat baru' });
  const m = parseNotulensi(req.body || {});
  if (m.error) return res.status(400).json({ error: m.error });
  await db.run('UPDATE notulensi SET judul=?,forum=?,tanggal=?,waktu=?,lokasi=?,agenda=?,absensi=?,isi=? WHERE id=?',
    [m.judul, m.forum, m.tanggal, m.waktu, m.lokasi, m.agenda, m.absensi, m.isi, id]);
  await regenPdf(id);
  res.json({ ok: true });
}));

app.post('/api/notulensi/:id/pdf', auth, arsipOnly, A(async (req, res) => {   // buat ulang PDF (setelah foto diunggah)
  const id = Number(req.params.id);
  if (!(await db.get('SELECT 1 AS x FROM notulensi WHERE id=? AND isi IS NOT NULL', [id]))) return res.status(404).json({ error: 'Notulensi tidak ditemukan' });
  await regenPdf(id);
  res.json({ ok: true });
}));

app.post('/api/notulensi/:id/foto', auth, arsipOnly, rawImg, A(async (req, res) => {
  const c = await hit('foto:' + req.user.id, 600e3);
  if (c.n > 150) return tooMany(res, secsLeft(c));
  const id = Number(req.params.id);
  if (!(await db.get('SELECT 1 AS x FROM notulensi WHERE id=? AND isi IS NOT NULL', [id]))) return res.status(404).json({ error: 'Notulensi tidak ditemukan' });
  if ((await db.get('SELECT COUNT(*) AS c FROM notulensi_foto WHERE notulensi_id=?', [id])).c >= MAX_FOTO_COUNT)
    return res.status(400).json({ error: `Maksimal ${MAX_FOTO_COUNT} foto dokumentasi` });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Foto kosong' });
  const ext = imgExt(req.body);
  if (!ext) return res.status(400).json({ error: 'Foto harus berformat JPG atau PNG' });
  const key = await putFile(req.body, ext);
  const urutan = (await db.get('SELECT COALESCE(MAX(urutan),0)+1 AS u FROM notulensi_foto WHERE notulensi_id=?', [id])).u;
  await db.run('INSERT INTO notulensi_foto(notulensi_id,file_key,size,urutan) VALUES (?,?,?,?)', [id, key, req.body.length, urutan]);
  res.json({ ok: true });
}));

app.get('/api/notulensi/:id/foto/:fid', auth, A(async (req, res) => {
  const f = await db.get('SELECT file_key FROM notulensi_foto WHERE id=? AND notulensi_id=?', [Number(req.params.fid), Number(req.params.id)]);
  const buf = f ? await getFile(f.file_key) : null;
  if (!buf) return res.status(404).json({ error: 'Foto tidak ditemukan' });
  res.set({ 'Content-Type': FILE_TYPES[extOf(f.file_key)] || 'image/jpeg', 'Content-Security-Policy': "frame-ancestors 'none'", 'Cache-Control': 'private, max-age=300' });
  res.send(buf);
}));

app.delete('/api/notulensi/:id/foto/:fid', auth, arsipOnly, A(async (req, res) => {
  const id = Number(req.params.id);
  const f = await db.get('SELECT id,file_key FROM notulensi_foto WHERE id=? AND notulensi_id=?', [Number(req.params.fid), id]);
  if (!f) return res.status(404).json({ error: 'Foto tidak ditemukan' });
  await db.run('DELETE FROM notulensi_foto WHERE id=?', [f.id]);
  await delFile(f.file_key);
  try { await regenPdf(id); } catch (e) {
    if (e.isHttp) return res.json({ ok: true, warning: 'Foto dihapus, tetapi ' + e.message });   // foto sudah terhapus; PDF dibuat ulang saat ukurannya muat
    throw e;
  }
  res.json({ ok: true });
}));

app.delete('/api/notulensi/:id', auth, arsipOnly, A(async (req, res) => {
  const id = Number(req.params.id);
  const n = await db.get('SELECT file_key FROM notulensi WHERE id=?', [id]);
  if (!n) return res.status(404).json({ error: 'Notulensi tidak ditemukan' });
  const fotos = await db.all('SELECT file_key FROM notulensi_foto WHERE notulensi_id=?', [id]);
  await db.run('DELETE FROM notulensi_foto WHERE notulensi_id=?', [id]);
  await db.run('DELETE FROM notulensi WHERE id=?', [id]);
  for (const f of fotos) await delFile(f.file_key);
  await delFile(n.file_key);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- penanganan error
app.use((err, req, res, next) => {
  if (err && err.isHttp) return res.status(err.status).json({ error: err.message });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Data terlalu besar' });
  if (err && err.status && err.status < 500) return res.status(400).json({ error: 'Permintaan tidak valid' });
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan di server' });
});

module.exports = { app, ready, db };
