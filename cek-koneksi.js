// Memeriksa koneksi database: npm run cek-db
// Untuk Turso, isi TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN di terminal yang sama.
const db = require('./db');
(async () => {
  console.log('Mode database:', db.kind === 'turso' ? 'Turso (online)' : 'SQLite lokal');
  try {
    await db.get('SELECT 1 AS ok');
    const t = (await db.all("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")).map((x) => x.name);
    console.log('Koneksi BERHASIL.');
    console.log('Tabel:', t.length ? t.join(', ') : '(belum ada, akan dibuat otomatis saat aplikasi pertama dibuka)');
  } catch (e) {
    console.error('GAGAL tersambung:', e.message);
    console.error('Periksa TURSO_DATABASE_URL (awali dengan libsql://) dan TURSO_AUTH_TOKEN.');
    process.exit(1);
  }
})();
