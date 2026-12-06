// Menjalankan aplikasi di komputer sendiri: npm start
const { app, ready, db } = require('./app');
const port = process.env.PORT || 3000;
ready
  .then(() => app.listen(port, () => {
    console.log('Database: ' + (db.kind === 'turso' ? 'Turso (online)' : 'SQLite lokal (palasena.db)'));
    console.log('Jalan di http://localhost:' + port);
  }))
  .catch((e) => { console.error('Gagal memulai:', e.message); process.exit(1); });
