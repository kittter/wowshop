'use strict';
/* Скидання пароля адміністратора (і вимкнення його 2FA).
   Запуск: node reset-admin.js ваша@пошта.com НовийПароль   (сервер на цей час можна зупинити) */
const path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const [email, pw] = [(process.argv[2] || '').trim().toLowerCase(), process.argv[3] || ''];
if (!email.includes('@') || pw.length < 10) { console.log('Використання: node reset-admin.js пошта пароль (пароль від 10 символів)'); process.exit(1); }
const dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'shop.db');
const { enc, idx } = require('./secure.js').init(path.dirname(dbFile));
const db = new DatabaseSync(dbFile);
const have = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
for (const [n, t] of [['email_idx', 'TEXT'], ['provider', 'TEXT'], ['provider_sub', 'TEXT'], ['totp', 'TEXT'], ['totp_on', 'INTEGER NOT NULL DEFAULT 0'], ['totp_last', 'INTEGER'], ['recovery', 'TEXT']]) if (!have.includes(n)) db.exec(`ALTER TABLE users ADD COLUMN ${n} ${t}`);
db.exec('CREATE TABLE IF NOT EXISTS login_fail(k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL DEFAULT 0)');
const salt = crypto.randomBytes(16), hash = salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
const u = db.prepare('SELECT id FROM users WHERE email_idx=?').get(idx(email));
if (u) db.prepare("UPDATE users SET pass=?, role='admin', totp=NULL, totp_on=0, totp_last=NULL, recovery=NULL WHERE id=?").run(hash, u.id);
else db.prepare("INSERT INTO users(email,email_idx,name,pass,role,created) VALUES(?,?,?,?,'admin',?)").run(enc(email), idx(email), enc('Адміністратор'), hash, Date.now());
db.prepare('DELETE FROM sessions').run(); db.prepare('DELETE FROM login_fail').run();
console.log('Готово. Адміністратор: ' + email + ' — увійдіть на /admin з цим паролем.');
