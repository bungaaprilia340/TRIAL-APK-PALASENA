'use strict';
// Lapisan database async.
//  - Produksi (Vercel): Turso / libSQL, aktif jika TURSO_DATABASE_URL diisi.
//  - Lokal: SQLite bawaan Node (node:sqlite) -> file palasena.db, tanpa akun apa pun.
// Semua kode aplikasi memakai 4 fungsi yang sama: get, all, run, exec.
const path = require('path');

const toBuffer = (v) => (v == null ? null : Buffer.isBuffer(v) ? v : Buffer.from(v));
const isUnique = (e) => /UNIQUE|constraint/i.test(String((e && e.message) || e));

function turso() {
  const { createClient } = require('@libsql/client');
  const client = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
  const rows = (rs) => rs.rows.map((r) => { const o = {}; rs.columns.forEach((c, i) => { o[c] = r[i]; }); return o; });
  return {
    kind: 'turso',
    all: async (sql, args = []) => rows(await client.execute({ sql, args })),
    get: async (sql, args = []) => rows(await client.execute({ sql, args }))[0],
    run: async (sql, args = []) => {
      const rs = await client.execute({ sql, args });
      return { changes: rs.rowsAffected, lastInsertRowid: Number(rs.lastInsertRowid ?? 0) };
    },
    exec: async (sql) => { await client.executeMultiple(sql); },
  };
}

function local() {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'palasena.db'));
  return {
    kind: 'lokal',
    all: async (sql, args = []) => db.prepare(sql).all(...args).map((r) => ({ ...r })),
    get: async (sql, args = []) => { const r = db.prepare(sql).get(...args); return r ? { ...r } : undefined; },
    run: async (sql, args = []) => {
      const r = db.prepare(sql).run(...args);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    exec: async (sql) => { db.exec(sql); },
  };
}

const impl = process.env.TURSO_DATABASE_URL ? turso() : local();
module.exports = { ...impl, toBuffer, isUnique };
