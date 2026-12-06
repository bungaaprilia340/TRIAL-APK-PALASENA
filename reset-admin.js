// Pemakaian: node reset-admin.js <username> <passwordbaru>
// Dipakai kalau lupa username/password admin. Untuk database Turso, isi dulu
// TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN di terminal yang sama.
const bcrypt = require('bcryptjs');
const db = require('./db');

(async () => {
  const [, , user, pass] = process.argv;
  if (!user || !pass || pass.length < 6) {
    console.log('Pemakaian: node reset-admin.js <username> <passwordbaru>   (password minimal 6 karakter)');
    process.exit(1);
  }
  const admin = await db.get("SELECT id FROM users WHERE role='admin'");
  if (!admin) { console.log('Belum ada akun admin. Jalankan aplikasinya sekali dulu.'); process.exit(1); }
  try {
    await db.run('UPDATE users SET username=?, password_hash=? WHERE id=?', [user.toLowerCase(), await bcrypt.hash(pass, 10), admin.id]);
    console.log(`Akun admin diperbarui (${db.kind}). Username:`, user.toLowerCase());
  } catch (e) {
    console.log(db.isUnique(e) ? 'Gagal: username itu sudah dipakai akun lain.' : 'Gagal: ' + e.message);
    process.exit(1);
  }
})();
