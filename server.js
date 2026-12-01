'use strict';
/* Магазин «WOW Market». Без залежностей: потрібен лише Node.js 22.13+ */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = +process.env.PORT || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'shop.db');
const PUB = path.join(__dirname, 'public');
const SECURE = process.env.COOKIE_SECURE === '1';
const PROXY = process.env.TRUST_PROXY === '1';
const LOW = +process.env.LOW_STOCK || 5;

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const SECMOD = require('./secure.js'), SEC = SECMOD.init(path.dirname(DB_FILE)), { enc, dec, idx } = SEC, { totpCheck, newTotpSecret } = SECMOD;
const db = new DatabaseSync(DB_FILE);
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, phone TEXT DEFAULT '', pass TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, sku TEXT UNIQUE NOT NULL, name TEXT NOT NULL, cat TEXT NOT NULL, emoji TEXT DEFAULT '🎁', img TEXT DEFAULT '', descr TEXT DEFAULT '', price INTEGER NOT NULL, old_price INTEGER, tag TEXT DEFAULT '', sizes TEXT NOT NULL DEFAULT '[]', stock INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, name TEXT, phone TEXT, city TEXT, ship TEXT, addr TEXT, pay TEXT, note TEXT, total INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INTEGER REFERENCES products(id) ON DELETE SET NULL, name TEXT NOT NULL, size TEXT DEFAULT '', qty INTEGER NOT NULL, price INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock_log(id INTEGER PRIMARY KEY, product_id INTEGER REFERENCES products(id) ON DELETE CASCADE, delta INTEGER NOT NULL, reason TEXT NOT NULL, user_id INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT UNIQUE NOT NULL, icon TEXT NOT NULL DEFAULT 'box', sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS track_log(id INTEGER PRIMARY KEY, t INTEGER NOT NULL, platform TEXT, event TEXT, ok INTEGER, msg TEXT);
CREATE TABLE IF NOT EXISTS login_fail(k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL DEFAULT 0);
`);
const one = (s, ...p) => db.prepare(s).get(...p), all = (s, ...p) => db.prepare(s).all(...p), run = (s, ...p) => db.prepare(s).run(...p);
function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
const now = () => Date.now();
{
  const cols = all('PRAGMA table_info(products)').map(c => c.name);
  for (const [n, t] of [['supplier_id', 'TEXT'], ['src_price', 'INTEGER'], ['src_variants', 'TEXT'], ['auto_hid', 'INTEGER NOT NULL DEFAULT 0']]) if (!cols.includes(n)) db.exec(`ALTER TABLE products ADD COLUMN ${n} ${t}`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_products_supplier ON products(supplier_id) WHERE supplier_id IS NOT NULL');
  const oc = all('PRAGMA table_info(orders)').map(c => c.name);
  for (const [n, t] of [['sup_id', 'TEXT'], ['sup_status', 'TEXT'], ['sup_ttn', 'TEXT'], ['sup_ttn_status', 'TEXT'], ['sup_err', 'TEXT'], ['sup_sent', 'INTEGER']]) if (!oc.includes(n)) db.exec(`ALTER TABLE orders ADD COLUMN ${n} ${t}`);
  if (!all('PRAGMA table_info(order_items)').some(c => c.name === 'src_price')) db.exec('ALTER TABLE order_items ADD COLUMN src_price INTEGER');
  if (!oc.includes('utm')) db.exec('ALTER TABLE orders ADD COLUMN utm TEXT');
  const uc = all('PRAGMA table_info(users)').map(c => c.name);
  for (const [n, t] of [['email_idx', 'TEXT'], ['provider', 'TEXT'], ['provider_sub', 'TEXT'], ['totp', 'TEXT'], ['totp_on', 'INTEGER NOT NULL DEFAULT 0'], ['totp_last', 'INTEGER'], ['recovery', 'TEXT']]) if (!uc.includes(n)) db.exec(`ALTER TABLE users ADD COLUMN ${n} ${t}`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email ON users(email_idx) WHERE email_idx IS NOT NULL');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_provider ON users(provider, provider_sub) WHERE provider IS NOT NULL');
}

/* ---------- перший запуск: адміністратор і демо-товари ---------- */
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, (e, k) => e ? no(e) : ok(k)));
async function hashPw(pw) { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + (await scrypt(pw, s)).toString('hex'); }
async function checkPw(pw, st) { const [s, h] = st.split(':'); const k = await scrypt(pw, Buffer.from(s, 'hex')); return crypto.timingSafeEqual(k, Buffer.from(h, 'hex')); }
const S5 = ['S', 'M', 'L', 'XL', 'XXL'];
const SEED = [
  ['NY-001', 'Ялинка штучна 150 см', 'ny', '🎄', 'Пухнаста, з металевою підставкою. Збирається за 5 хвилин.', 2490, 2990, 'Хіт', [], 15],
  ['NY-002', 'Гірлянда LED 10 м', 'ny', '💡', '200 теплих діодів, 8 режимів, для дому та вулиці.', 390, null, '', [], 60],
  ['NY-003', 'Набір куль 24 шт.', 'ny', '🔮', 'Небиткі, матові та глянцеві, червоний і золотий.', 520, 650, '', [], 40],
  ['NY-004', 'Подарунковий набір «Затишок»', 'ny', '🎁', 'Плед, чашка та свічка в гарній коробці.', 890, null, '', [], 25],
  ['NY-005', 'Шкарпетки новорічні, 3 пари', 'ny', '🧦', 'М’яка бавовна, подарункове пакування.', 240, null, '', [], 80],
  ['NY-006', 'Вінок на двері', 'ny', '🌲', 'Діаметр 35 см, із шишками та бантом.', 420, null, '', [], 20],
  ['TH-001', 'Термобілизна чоловіча, комплект', 'thermal', '🧥', 'Кофта і штани. Гріє до −25 °C, не стискає рухів.', 790, 990, '−20%', S5, 50],
  ['TH-002', 'Термобілизна жіноча, комплект', 'thermal', '👚', 'Безшовна, м’яка, з флісовою підкладкою.', 760, null, '', ['S', 'M', 'L', 'XL'], 40],
  ['TH-003', 'Термобілизна дитяча, комплект', 'thermal', '🧒', 'Бавовна з еластаном. Для школи та прогулянок.', 560, null, '', ['104', '116', '128', '140', '152'], 40],
  ['TH-004', 'Термошкарпетки', 'thermal', '🧦', 'Посилені п’ята й носок, відводять вологу.', 180, null, '', ['36–40', '41–45'], 100],
  ['TH-005', 'Термобалаклава', 'thermal', '🧣', 'Захищає шию й обличчя від вітру. Один розмір.', 290, null, '', [], 30],
  ['TH-006', 'Терморукавички', 'thermal', '🧤', 'Тонкі, під звичайні рукавички або окремо.', 230, null, '', ['S/M', 'L/XL'], 45],
];
/*RU-OLD-BEGIN*/
const OLD_RU = { 'NY-001': 'Ёлка искусственная 150 см', 'NY-002': 'Гирлянда LED 10 м', 'NY-003': 'Набор шаров 24 шт.', 'NY-004': 'Подарочный набор «Уют»', 'NY-005': 'Носки новогодние, 3 пары', 'NY-006': 'Венок на дверь', 'TH-001': 'Термобельё мужское, комплект', 'TH-002': 'Термобельё женское, комплект', 'TH-003': 'Термобельё детское, комплект', 'TH-004': 'Термоноски', 'TH-005': 'Термобалаклава', 'TH-006': 'Термоперчатки' };
/*RU-OLD-END*/
async function bootstrap() {
  encryptLegacy();
  if (!one('SELECT id FROM categories LIMIT 1')) {
    run('INSERT INTO categories(slug,name,icon,sort) VALUES(?,?,?,?)', 'ny', 'Новий рік', 'gift', 1);
    run('INSERT INTO categories(slug,name,icon,sort) VALUES(?,?,?,?)', 'thermal', 'Термобілизна', 'therm', 2);
  }
  /* оновлення старої (російської) демо-бази */
  /*RU-OLD-BEGIN*/ run('UPDATE categories SET name=? WHERE slug=? AND name=?', 'Новий рік', 'ny', 'Новый год');
  run('UPDATE categories SET name=? WHERE slug=? AND name=?', 'Термобілизна', 'thermal', 'Термобельё'); /*RU-OLD-END*/
  for (const r of SEED) { const old = OLD_RU[r[0]]; if (old) run('UPDATE products SET name=?,descr=?,tag=? WHERE sku=? AND name=?', r[1], r[4], r[7], r[0], old); }
  if (!one('SELECT id FROM users LIMIT 1')) {
    const email = (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
    const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    run('INSERT INTO users(email,email_idx,name,pass,role,created) VALUES(?,?,?,?,?,?)', enc(email), idx(email), enc('Адміністратор'), await hashPw(pw), 'admin', now());
    console.log(`\n=== Створено адміністратора ===\nEmail: ${email}\nПароль: ${process.env.ADMIN_PASSWORD ? '(з ADMIN_PASSWORD)' : pw}\nЗмініть пароль і задайте ADMIN_EMAIL/ADMIN_PASSWORD у налаштуваннях хостингу.\n`);
  }
  if (!one('SELECT id FROM products LIMIT 1')) {
    tx(() => SEED.forEach(s => {
      const r = run('INSERT INTO products(sku,name,cat,emoji,descr,price,old_price,tag,sizes,stock,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)', s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], JSON.stringify(s[8]), s[9], now());
      run('INSERT INTO stock_log(product_id,delta,reason,created) VALUES(?,?,?,?)', r.lastInsertRowid, s[9], 'initial', now());
    }));
  }
  run('DELETE FROM sessions WHERE exp<?', now());
}

/* ---------- утиліти ---------- */
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = m => new HttpError(400, m);
const hits = new Map();
function limited(ip, key, max, win) { const k = key + ip, t = now(), a = (hits.get(k) || []).filter(x => t - x < win); a.push(t); hits.set(k, a); return a.length > max; }
setInterval(() => { const t = now(); for (const [k, a] of hits) if (!a.some(x => t - x < 3600e3)) hits.delete(k); }, 600e3).unref();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const int = (v, min, max) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) return null; return n; };
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function readBody(req) {
  return new Promise((ok, no) => {
    if (req.method === 'GET') return ok({});
    if (!(req.headers['content-type'] || '').startsWith('application/json')) return no(new HttpError(415, 'Потрібен JSON'));
    let d = '', n = 0;
    req.on('data', c => { n += c.length; if (n > 100e3) { no(new HttpError(413, 'Занадто великий запит')); req.destroy(); } else d += c; });
    req.on('end', () => { req.rawBody = d; try { ok(d ? JSON.parse(d) : {}); } catch { no(bad('Невірний JSON')); } });
  });
}
function getUser(req) {
  const m = /(?:^|;\s*)(?:__Host-)?sid=([a-f0-9]{64})/.exec(req.headers.cookie || ''); if (!m) return null;
  const u = one('SELECT u.id,u.email,u.name,u.phone,u.role,u.totp_on FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.exp>?', sha(m[1]), now());
  return u ? { id: u.id, email: dec(u.email), name: dec(u.name), phone: dec(u.phone), role: u.role, totp_on: !!u.totp_on } : null;
}
function startSession(res, uid, role) {
  const tok = crypto.randomBytes(32).toString('hex'), ttl = role === 'admin' || role === 'moderator' ? 12 * 3600 : 30 * 86400;
  run('INSERT INTO sessions(hash,user_id,exp) VALUES(?,?,?)', sha(tok), uid, now() + ttl * 1000);
  res.setHeader('Set-Cookie', `${SECURE ? '__Host-sid' : 'sid'}=${tok}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ttl}${SECURE ? '; Secure' : ''}`);
}
const needUser = c => { if (!c.u) throw new HttpError(401, 'Увійдіть в акаунт'); return c.u; };
const needStaff = c => { if (!needUser(c) || !['admin', 'moderator'].includes(c.u.role)) throw new HttpError(403, 'Недостатньо прав'); if (process.env.REQUIRE_2FA === '1' && !c.u.totp_on) throw new HttpError(403, 'Увімкніть двофакторний захист у вкладці «Безпека»'); };
const needAdmin = c => { if (!needUser(c) || c.u.role !== 'admin') throw new HttpError(403, 'Лише для адміністратора'); if (process.env.REQUIRE_2FA === '1' && !c.u.totp_on) throw new HttpError(403, 'Увімкніть двофакторний захист у вкладці «Безпека»'); };

/* ---------- товари ---------- */
const pub = p => ({ id: p.id, cat: p.cat, e: p.emoji, img: p.img, n: p.name, d: p.descr, p: p.price, old: p.old_price || undefined, tag: p.tag || undefined, sizes: JSON.parse(p.sizes), stock: p.stock });
const full = p => ({ ...pub(p), sku: p.sku, hidden: !!p.hidden, old: p.old_price || '' });
function cleanProduct(b) {
  const o = { sku: str(b.sku, 40), name: str(b.n, 300), cat: b.cat, emoji: str(b.e, 8) || '🎁', img: str(b.img, 500), descr: str(b.d, 5000), tag: str(b.tag, 20) };
  if (!o.sku) throw bad('Вкажіть артикул'); if (!o.name) throw bad('Вкажіть назву');
  if (!one('SELECT 1 x FROM categories WHERE slug=?', String(o.cat))) throw bad('Оберіть категорію');
  if (o.img && !/^(https:\/\/|\/(?!\/))/.test(o.img)) throw bad('Посилання на фото має починатися з https://');
  o.price = int(b.p, 0, 1e7); if (o.price === null) throw bad('Невірна ціна');
  o.old = b.old === '' || b.old == null ? null : int(b.old, 0, 1e7); if (b.old !== '' && b.old != null && o.old === null) throw bad('Невірна стара ціна');
  o.stock = int(b.stock, 0, 1e6); if (o.stock === null) throw bad('Невірний залишок');
  const sz = (Array.isArray(b.sizes) ? b.sizes : []).map(s => str(s, 20)).filter(Boolean).slice(0, 15);
  o.sizes = JSON.stringify(sz); o.hidden = b.hidden ? 1 : 0;
  return o;
}
const logStock = (pid, delta, reason, uid) => delta && run('INSERT INTO stock_log(product_id,delta,reason,user_id,created) VALUES(?,?,?,?,?)', pid, delta, reason, uid || null, now());
const uniq = e => { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'Такий артикул уже існує'); throw e; };

/* ---------- тексти головної сторінки (редагуються в адмінці) ---------- */
const SITE = [
  ['brand', 'Загальне', 'Назва магазину', 'WOW Market'],
  ['seo_title', 'Загальне', 'Заголовок вкладки браузера', 'WOW Market — новорічні товари та термобілизна'],
  ['nav_catalog', 'Меню', 'Пункт меню: каталог', 'Каталог'],
  ['nav_delivery', 'Меню', 'Пункт меню: доставка', 'Доставка'],
  ['nav_contacts', 'Меню', 'Пункт меню: контакти', 'Контакти'],
  ['hero_pill', 'Головний банер', 'Мітка над заголовком', 'Новорічна колекція'],
  ['hero_title1', 'Головний банер', 'Заголовок, перша частина', 'Свято починається'],
  ['hero_title2', 'Головний банер', 'Заголовок, виділене слово (переливається)', 'з тепла'],
  ['hero_text', 'Головний банер', 'Текст під заголовком', 'Ялинки, гірлянди, іграшки та подарункові набори. А для зимових прогулянок — термобілизна, яка гріє й не заважає рухатись.', 1],
  ['hero_btn1', 'Головний банер', 'Кнопка 1 (відкриває категорію «Новий рік»)', 'Новий рік'],
  ['hero_btn2', 'Головний банер', 'Кнопка 2 (відкриває категорію «Термобілизна»)', 'Термобілизна'],
  ['perk1_t', 'Переваги', 'Перевага 1: заголовок', 'Відправка за 1–2 дні'],
  ['perk1_s', 'Переваги', 'Перевага 1: підпис', 'Нова пошта та Укрпошта'],
  ['perk2_t', 'Переваги', 'Перевага 2: заголовок', 'Оплата при отриманні'],
  ['perk2_s', 'Переваги', 'Перевага 2: підпис', 'Або переказом на картку'],
  ['perk3_t', 'Переваги', 'Перевага 3: заголовок', 'Обмін 14 днів'],
  ['perk3_s', 'Переваги', 'Перевага 3: підпис', 'Якщо не підійшов розмір'],
  ['perk4_t', 'Переваги', 'Перевага 4: заголовок', 'Залишки онлайн'],
  ['perk4_s', 'Переваги', 'Перевага 4: підпис', 'Видно, скільки залишилось'],
  ['cat_title', 'Каталог', 'Заголовок розділу', 'Каталог'],
  ['cat_sub', 'Каталог', 'Підзаголовок', 'Оберіть розмір і додайте товар до кошика.'],
  ['del_title', 'Доставка й оплата', 'Заголовок розділу', 'Доставка й оплата'],
  ['del_sub', 'Доставка й оплата', 'Підзаголовок', 'Усе просто і без передоплати.'],
  ['info1_t', 'Доставка й оплата', 'Блок 1: заголовок', 'Доставка'],
  ['info1_list', 'Доставка й оплата', 'Блок 1: пункти (кожен з нового рядка)', 'Нова пошта — у відділення або кур’єром\nУкрпошта — у відділення\nСамовивіз — за домовленістю', 1],
  ['info2_t', 'Доставка й оплата', 'Блок 2: заголовок', 'Оплата'],
  ['info2_list', 'Доставка й оплата', 'Блок 2: пункти (кожен з нового рядка)', 'Післяплата при отриманні\nПереказ на картку', 1],
  ['info3_t', 'Доставка й оплата', 'Блок 3: заголовок', 'Обмін і повернення'],
  ['info3_text', 'Доставка й оплата', 'Блок 3: текст', 'Термобілизна не надіта, бирки збережено — обміняємо або повернемо гроші протягом 14 днів.', 1],
  ['foot_hours', 'Підвал і контакти', 'Години роботи', 'Працюємо щодня, 9:00–20:00'],
  ['phone', 'Підвал і контакти', 'Телефон', '+380 00 000 00 00'],
  ['telegram', 'Підвал і контакти', 'Telegram (нік без @)', 'your_username'],
  ['foot_copy', 'Підвал і контакти', 'Рядок авторських прав', '© 2026 WOW Market'],
];
const SITE_DEF = Object.fromEntries(SITE.map(f => [f[0], f[3]]));
function siteVals() { const v = { ...SITE_DEF }; for (const r of all('SELECT key,value FROM settings')) if (r.key in v && r.value !== '') v[r.key] = r.value; return v; }
const escH = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function renderIndex(html) {
  const v = siteVals(), tg = v.telegram.replace(/^@/, '').trim();
  const extra = { phone_href: 'tel:' + v.phone.replace(/[^\d+]/g, ''), tg_href: 'https://t.me/' + encodeURIComponent(tg), tg_label: '@' + tg };
  return html.replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (k in extra) return escH(extra[k]); if (!(k in v)) return m;
    if (k.endsWith('_list')) return v[k].split('\n').map(x => x.trim()).filter(Boolean).map(x => '<li>' + escH(x) + '</li>').join('');
    if (k.startsWith('hero_title')) return escH(v[k]).replace(/(^|\s)(\S{1,2})\s+/g, '$1$2\u00a0');
    return escH(v[k]);
  });
}

/* ---------- маршрути ---------- */
const routes = [];
const R = (m, p, h) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h });
const ST = ['new', 'confirmed', 'shipped', 'done', 'cancelled'];

R('GET', '/api/me', c => ({ user: c.u }));
R('POST', '/api/register', async c => {
  if (limited(c.ip, 'reg', 10, 3600e3)) throw new HttpError(429, 'Забагато спроб, спробуйте пізніше');
  const b = c.body, email = str(b.email, 120).toLowerCase(), name = str(b.name, 80), phone = str(b.phone, 30), pw = String(b.password || '');
  if (!emailRe.test(email)) throw bad('Невірний email'); if (!name) throw bad('Вкажіть ім’я');
  if (pw.length < 10 || pw.length > 100) throw bad('Пароль: від 10 символів');
  if (WEAK.has(pw.toLowerCase()) || pw.toLowerCase() === email) throw bad('Занадто простий пароль. Придумайте інший');
  if (one('SELECT id FROM users WHERE email_idx=?', idx(email))) throw new HttpError(409, 'Цей email уже зареєстровано');
  const r = run('INSERT INTO users(email,email_idx,name,phone,pass,created) VALUES(?,?,?,?,?,?)', enc(email), idx(email), enc(name), enc(phone), await hashPw(pw), now());
  startSession(c.res, r.lastInsertRowid, 'customer');
  return { user: pubUser(one('SELECT * FROM users WHERE id=?', r.lastInsertRowid)) };
});
R('POST', '/api/login', async c => {
  if (limited(c.ip, 'login', 10, 600e3)) throw new HttpError(429, 'Забагато спроб, спробуйте через 10 хвилин');
  const key = idx(str(c.body.email, 120)); lockCheck(key);
  const u = one('SELECT * FROM users WHERE email_idx=?', key);
  const okPw = u && u.pass !== '!' ? await checkPw(String(c.body.password || ''), u.pass) : (await scrypt('x', 'y'), false);
  if (!okPw) { failAdd(key); throw new HttpError(401, 'Невірний email або пароль'); }
  failClear(key);
  if (u.totp_on) return { need2fa: true, ticket: makeTicket(u.id) };
  startSession(c.res, u.id, u.role); return { user: pubUser(u) };
});
R('POST', '/api/logout', c => {
  const m = /sid=([a-f0-9]{64})/.exec(c.req.headers.cookie || ''); if (m) run('DELETE FROM sessions WHERE hash=?', sha(m[1]));
  c.res.setHeader('Set-Cookie', ['sid=; HttpOnly; Path=/; Max-Age=0', '__Host-sid=; HttpOnly; Secure; Path=/; Max-Age=0']); return { ok: true };
});
R('GET', '/api/products', () => ({ products: all('SELECT * FROM products WHERE hidden=0 ORDER BY id').map(pub), categories: all('SELECT slug,name,icon FROM categories ORDER BY sort,id') }));

R('POST', '/api/orders', c => {
  const u = needUser(c), b = c.body, items = Array.isArray(b.items) ? b.items.slice(0, 50) : [];
  const utmClean = cleanUtm(b.trk && b.trk.utm);
  const o = { name: str(b.name, 80), phone: str(b.phone, 30), city: str(b.city, 80), ship: str(b.ship, 60), addr: str(b.addr, 200), pay: str(b.pay, 40), note: str(b.note, 500) };
  if (!o.name || o.name.split(/\s+/).length < 2 || o.phone.replace(/\D/g, '').length < 10 || !o.city) throw bad('Вкажіть прізвище та ім’я, телефон (не менше 10 цифр) і місто');
  if (!items.length) throw bad('Кошик порожній');
  const id = tx(() => {
    const need = new Map(), lines = [];
    for (const it of items) {
      const p = one('SELECT * FROM products WHERE id=? AND hidden=0', +it.id), q = int(it.q, 1, 99);
      if (!p || q === null) throw bad('Товар недоступний');
      const sizes = JSON.parse(p.sizes), size = str(it.s, 20);
      if (sizes.length && !sizes.includes(size)) throw bad(`Оберіть розмір: ${p.name}`);
      need.set(p.id, (need.get(p.id) || 0) + q); lines.push({ p, size: sizes.length ? size : '', q });
    }
    for (const [pid, q] of need) { const p = one('SELECT name,stock FROM products WHERE id=?', pid); if (p.stock < q) throw new HttpError(409, `«${p.name}»: в наявності лише ${p.stock}`); }
    const total = lines.reduce((a, l) => a + l.p.price * l.q, 0);
    const oid = run('INSERT INTO orders(user_id,name,phone,city,ship,addr,pay,note,total,created,utm) VALUES(?,?,?,?,?,?,?,?,?,?,?)', u.id, enc(o.name), enc(o.phone), enc(o.city), o.ship, enc(o.addr), o.pay, enc(o.note), total, now(), Object.keys(utmClean).length ? JSON.stringify(Object.fromEntries(Object.entries(utmClean).filter(([k]) => k.startsWith('utm_')))) : null).lastInsertRowid;
    for (const l of lines) run('INSERT INTO order_items(order_id,product_id,name,size,qty,price,src_price) VALUES(?,?,?,?,?,?,?)', oid, l.p.id, l.p.name, l.size, l.q, l.p.price, l.p.src_price);
    for (const [pid, q] of need) { run('UPDATE products SET stock=stock-? WHERE id=?', q, pid); logStock(pid, -q, 'order #' + oid, u.id); }
    return oid;
  });
  notify(id);
  trackPurchase(c, id, b.trk).catch(() => {});
  if (supCfg().sendMode === 'auto' && apiKey()) supSend(id, false).catch(() => {});
  return { id, eventId: 'purchase-' + id };
});
R('GET', '/api/my-orders', c => {
  const u = needUser(c);
  return { orders: all('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50', u.id).map(o => ({ id: o.id, status: o.status, created: o.created, total: o.total, ttn: o.sup_ttn || '', items: all('SELECT name,size,qty,price FROM order_items WHERE order_id=?', o.id) })) };
});

/* адмінка */
R('GET', '/api/admin/products', c => { needStaff(c); return { products: all('SELECT * FROM products ORDER BY id DESC').map(full), low: LOW, categories: all('SELECT slug,name,icon,sort FROM categories ORDER BY sort,id') }; });
R('POST', '/api/admin/products', c => {
  needStaff(c); const o = cleanProduct(c.body);
  try {
    return tx(() => {
      const r = run('INSERT INTO products(sku,name,cat,emoji,img,descr,price,old_price,tag,sizes,stock,hidden,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', o.sku, o.name, o.cat, o.emoji, o.img, o.descr, o.price, o.old, o.tag, o.sizes, o.stock, o.hidden, now());
      logStock(r.lastInsertRowid, o.stock, 'initial', c.u.id); return { id: r.lastInsertRowid };
    });
  } catch (e) { uniq(e); }
});
R('PUT', '/api/admin/products/:id', c => {
  needStaff(c); const id = +c.params.id, p = one('SELECT * FROM products WHERE id=?', id); if (!p) throw new HttpError(404, 'Не знайдено');
  const o = cleanProduct(c.body);
  try {
    tx(() => {
      run('UPDATE products SET sku=?,name=?,cat=?,emoji=?,img=?,descr=?,price=?,old_price=?,tag=?,sizes=?,stock=?,hidden=? WHERE id=?', o.sku, o.name, o.cat, o.emoji, o.img, o.descr, o.price, o.old, o.tag, o.sizes, o.stock, o.hidden, id);
      logStock(id, o.stock - p.stock, 'manual', c.u.id);
    });
  } catch (e) { uniq(e); }
  return { ok: true };
});
R('POST', '/api/admin/products/:id/stock', c => {
  needStaff(c); const id = +c.params.id, d = int(c.body.delta, -1e5, 1e5), p = one('SELECT stock FROM products WHERE id=?', id);
  if (!p) throw new HttpError(404, 'Не знайдено'); if (d === null || d === 0) throw bad('Невірне число');
  if (p.stock + d < 0) throw bad('Залишок не може бути меншим за нуль');
  tx(() => { run('UPDATE products SET stock=stock+? WHERE id=?', d, id); logStock(id, d, str(c.body.reason, 40) || 'manual', c.u.id); });
  return { stock: p.stock + d };
});
R('POST', '/api/admin/products/bulk-delete', c => {
  needAdmin(c); const ids = (Array.isArray(c.body.ids) ? c.body.ids : []).map(Number).filter(Number.isInteger).slice(0, 500);
  if (!ids.length) throw bad('Нічого не обрано');
  return tx(() => { let n = 0; for (const id of ids) n += Number(run('DELETE FROM products WHERE id=?', id).changes); return { deleted: n }; });
});
R('DELETE', '/api/admin/products/:id', c => { needAdmin(c); run('DELETE FROM products WHERE id=?', +c.params.id); return { ok: true }; });
R('GET', '/api/admin/stock-log', c => { needStaff(c); return { log: all('SELECT l.*,p.name,p.sku,u.name AS who FROM stock_log l LEFT JOIN products p ON p.id=l.product_id LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100') }; });
R('GET', '/api/admin/orders', c => {
  needStaff(c);
  return { orders: all('SELECT o.*,u.email FROM orders o LEFT JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 200').map(o => ({ ...decOrder(o), email: dec(o.email), items: all('SELECT i.*,p.sku,p.supplier_id FROM order_items i LEFT JOIN products p ON p.id=i.product_id WHERE order_id=?', o.id) })) };
});
R('PUT', '/api/admin/orders/:id', c => {
  needStaff(c); const o = one('SELECT * FROM orders WHERE id=?', +c.params.id), s = c.body.status;
  if (!o) throw new HttpError(404, 'Не знайдено'); if (!ST.includes(s)) throw bad('Невірний статус');
  if (s === o.status) return { ok: true };
  tx(() => {
    const items = all('SELECT * FROM order_items WHERE order_id=? AND product_id IS NOT NULL', o.id);
    if (s === 'cancelled') for (const i of items) { run('UPDATE products SET stock=stock+? WHERE id=?', i.qty, i.product_id); logStock(i.product_id, i.qty, 'cancel #' + o.id, c.u.id); }
    else if (o.status === 'cancelled') for (const i of items) {
      const p = one('SELECT stock,name FROM products WHERE id=?', i.product_id);
      if (p.stock < i.qty) throw new HttpError(409, `Не вистачає на складі: ${p.name}`);
      run('UPDATE products SET stock=stock-? WHERE id=?', i.qty, i.product_id); logStock(i.product_id, -i.qty, 'restore #' + o.id, c.u.id);
    }
    run('UPDATE orders SET status=? WHERE id=?', s, o.id);
  });
  if (apiKey()) {
    if (s === 'confirmed' && !o.sup_id && supCfg().sendMode === 'confirm') supSend(o.id, false).catch(() => {});
    if (s === 'cancelled' && o.sup_id && ['new', 'confirmed'].includes(o.sup_status || 'new')) supHttp('POST', 'orders/' + encodeURIComponent(o.sup_id) + '/cancel', {}).then(() => supRefresh(o.id)).catch(e => run('UPDATE orders SET sup_err=? WHERE id=?', 'Не вдалося скасувати в постачальника: ' + String(e.message).slice(0, 200), o.id));
  }
  return { ok: true };
});
/* категорії */
const ICONS = ['gift', 'therm', 'tree', 'snow', 'box', 'spark', 'heart', 'star', 'home', 'shirt'];
function cleanCat(b) {
  const name = str(b.name, 40); if (!name) throw bad('Вкажіть назву категорії');
  const sort = b.sort === '' || b.sort == null ? null : int(b.sort, 0, 9999); if (b.sort !== '' && b.sort != null && sort === null) throw bad('Невірний порядок');
  return { name, icon: ICONS.includes(b.icon) ? b.icon : 'box', sort };
}
const catDup = e => { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'Така категорія вже існує'); throw e; };
R('GET', '/api/admin/categories', c => { needStaff(c); return { icons: ICONS, categories: all('SELECT c.id,c.slug,c.name,c.icon,c.sort,(SELECT COUNT(*) FROM products WHERE cat=c.slug) AS n FROM categories c ORDER BY c.sort,c.id') }; });
R('POST', '/api/admin/categories', c => {
  needStaff(c); const o = cleanCat(c.body);
  try {
    return tx(() => {
      const sort = o.sort ?? ((one('SELECT MAX(sort) m FROM categories').m || 0) + 1);
      const r = run('INSERT INTO categories(slug,name,icon,sort) VALUES(?,?,?,?)', 't' + crypto.randomBytes(6).toString('hex'), o.name, o.icon, sort);
      run('UPDATE categories SET slug=? WHERE id=?', 'c' + r.lastInsertRowid, r.lastInsertRowid); return { id: r.lastInsertRowid };
    });
  } catch (e) { catDup(e); }
});
R('PUT', '/api/admin/categories/:id', c => {
  needStaff(c); const id = +c.params.id, cur = one('SELECT * FROM categories WHERE id=?', id); if (!cur) throw new HttpError(404, 'Не знайдено');
  const o = cleanCat(c.body);
  try { run('UPDATE categories SET name=?,icon=?,sort=? WHERE id=?', o.name, o.icon, o.sort ?? cur.sort, id); } catch (e) { catDup(e); }
  return { ok: true };
});
R('DELETE', '/api/admin/categories/:id', c => {
  needAdmin(c); const cur = one('SELECT * FROM categories WHERE id=?', +c.params.id); if (!cur) throw new HttpError(404, 'Не знайдено');
  const n = one('SELECT COUNT(*) n FROM products WHERE cat=?', cur.slug).n;
  if (n && !c.body.withProducts) throw bad(`У категорії ${n} товарів. Видаліть їх або перенесіть в іншу категорію`);
  tx(() => { run('DELETE FROM products WHERE cat=?', cur.slug); run('DELETE FROM categories WHERE id=?', cur.id); });
  return { ok: true, deleted: n };
});
R('GET', '/api/admin/site', c => { needStaff(c); const v = siteVals(); return { fields: SITE.map(f => ({ key: f[0], group: f[1], label: f[2], def: f[3], multi: !!f[4], value: v[f[0]] })) }; });
R('PUT', '/api/admin/site', c => {
  needStaff(c); const b = c.body.values && typeof c.body.values === 'object' ? c.body.values : {};
  tx(() => {
    for (const f of SITE) {
      if (!(f[0] in b)) continue;
      const val = String(b[f[0]] == null ? '' : b[f[0]]).replace(/\r/g, '').trim().slice(0, f[4] ? 800 : 200);
      if (!val || val === f[3]) run('DELETE FROM settings WHERE key=?', f[0]);
      else run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', f[0], val);
    }
  });
  return { ok: true };
});
R('GET', '/api/admin/users', c => { needAdmin(c); return { users: all('SELECT u.id,u.email,u.name,u.phone,u.role,u.created,u.provider,u.totp_on,(SELECT COUNT(*) FROM orders WHERE user_id=u.id) AS orders FROM users u ORDER BY u.id DESC').map(u => ({ ...u, email: dec(u.email), name: dec(u.name), phone: dec(u.phone) })) }; });
R('PUT', '/api/admin/users/:id', c => {
  needAdmin(c); const id = +c.params.id, role = c.body.role;
  if (!['customer', 'moderator', 'admin'].includes(role)) throw bad('Невірна роль');
  if (id === c.u.id) throw bad('Не можна змінювати власну роль');
  run('UPDATE users SET role=? WHERE id=?', role, id); run('DELETE FROM sessions WHERE user_id=?', id); return { ok: true };
});
R('GET', '/api/admin/stats', c => {
  needAdmin(c);
  const t = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) rev FROM orders WHERE status!='cancelled'`);
  const day = 864e5, from = new Date().setHours(0, 0, 0, 0) - 13 * day, byDay = new Map();
  for (const r of all(`SELECT date(created/1000,'unixepoch','localtime') d, COUNT(*) n, SUM(total) rev FROM orders WHERE status!='cancelled' AND created>=? GROUP BY d`, from)) byDay.set(r.d, r);
  const days = []; for (let i = 0; i < 14; i++) { const d = new Date(from + i * day), k = d.toLocaleDateString('sv'); days.push({ d: k, n: byDay.get(k)?.n || 0, rev: byDay.get(k)?.rev || 0 }); }
  return {
    orders: t.n, revenue: t.rev, profit: one("SELECT COALESCE(SUM((i.price-i.src_price)*i.qty),0) p FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.status!='cancelled' AND i.src_price IS NOT NULL").p, avg: t.n ? Math.round(t.rev / t.n) : 0,
    customers: one(`SELECT COUNT(*) n FROM users WHERE role='customer'`).n, products: one('SELECT COUNT(*) n FROM products').n,
    stockValue: one('SELECT COALESCE(SUM(stock*price),0) v FROM products').v,
    byStatus: all('SELECT status,COUNT(*) n FROM orders GROUP BY status'),
    top: all(`SELECT i.name, SUM(i.qty) qty, SUM(i.qty*i.price) rev FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.status!='cancelled' GROUP BY i.name ORDER BY qty DESC LIMIT 5`),
    byCat: all(`SELECT p.cat, COALESCE(c.name,p.cat) AS name, SUM(i.qty) qty, SUM(i.qty*i.price) rev FROM order_items i JOIN orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id LEFT JOIN categories c ON c.slug=p.cat WHERE o.status!='cancelled' GROUP BY p.cat`),
    low: all('SELECT id,sku,name,stock FROM products WHERE stock<=? ORDER BY stock LIMIT 20', LOW), days,
  };
});

/* сповіщення в Telegram (необов’язково) */
function notify(oid) {
  const T = process.env.TELEGRAM_BOT_TOKEN, C = process.env.TELEGRAM_CHAT_ID; if (!T || !C) return;
  const o = decOrder(one('SELECT * FROM orders WHERE id=?', oid)), it = all('SELECT name,size,qty FROM order_items WHERE order_id=?', oid);
  const text = `Нове замовлення #${oid}\n${it.map(i => `• ${i.name}${i.size ? ' (' + i.size + ')' : ''} × ${i.qty}`).join('\n')}\nРазом: ${o.total}\n${o.name}, ${o.phone}\n${o.city}, ${o.ship} ${o.addr}\nОплата: ${o.pay}`;
  fetch(`https://api.telegram.org/bot${T}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: C, text }) }).catch(() => {});
}

/* ---------- сервер ---------- */
/* ---------- постачальник (XML-фід) ---------- */
const SUP_DEF = { url: '', markup: 0, interval: 6, hideOut: true, autoAdd: false, defStock: 10, syncPrice: true, cats: [], target: 'auto', apiKey: '', sendMode: 'confirm' };
function supCfg() { let v = {}; try { v = JSON.parse(dec(one("SELECT value FROM settings WHERE key='sup_cfg'")?.value) || '{}'); } catch {} return { ...SUP_DEF, ...v }; }
const kvSave = (k, v, secret) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, secret ? enc(JSON.stringify(v)) : JSON.stringify(v));
function supLast() { try { return JSON.parse(one("SELECT value FROM settings WHERE key='sup_last'")?.value || 'null'); } catch { return null; } }
let FEED = null, SYNCING = false;

const ents = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => { e = e.toLowerCase(); if (e[0] === '#') { const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1); try { return String.fromCodePoint(n); } catch { return ''; } } return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[e]; });
const xtxt = s => { const m = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(s); return m ? m[1] : ents(s); };
const TAGRE = {};
const xtag = (b, n) => { const re = TAGRE[n] || (TAGRE[n] = new RegExp('<' + n + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + n + '>', 'i')); const m = re.exec(b); return m ? xtxt(m[1]).trim() : ''; };
const xattr = (s, n) => { const m = new RegExp('(?:^|\\s)' + n + '\\s*=\\s*"([^"]*)"', 'i').exec(s); return m ? ents(m[1]) : ''; };
const htmlText = h => ents(String(h).replace(/<\s*(?:br|\/p|\/li|\/div|\/h\d|\/tr)\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, '')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

function parseFeed(xml) {
  const cats = new Map(); let m;
  const reC = /<category\s+([^>]*?)>([\s\S]*?)<\/category>/gi;
  while ((m = reC.exec(xml))) { const id = xattr(m[1], 'id'); if (id) cats.set(id, { id, parent: xattr(m[1], 'parentId'), name: xtxt(m[2]).trim(), n: 0 }); }
  const groups = new Map(), reO = /<offer\s+([^>]*?)>([\s\S]*?)<\/offer>/gi;
  while ((m = reO.exec(xml))) {
    const a = m[1], b = m[2], id = xattr(a, 'id'); if (!id) continue;
    const g = xattr(a, 'group_id'), key = g ? 'g' + g : 'o' + id;
    const qraw = xtag(b, 'quantity_in_stock') || xtag(b, 'stock_quantity') || xtag(b, 'quantity');
    let size = '', pm; const reP = /<param\s+([^>]*?)>([\s\S]*?)<\/param>/gi;
    while ((pm = reP.exec(b))) if (/розм|размер|size/i.test(xattr(pm[1], 'name'))) { size = xtxt(pm[2]).trim().slice(0, 20); break; }
    const v = { id, size, avail: !/^(false|0|no)$/i.test(xattr(a, 'available') || 'true'), qty: qraw !== '' && !isNaN(+qraw) ? Math.max(0, Math.floor(+qraw)) : null, price: parseFloat(xtag(b, 'price').replace(',', '.')) || 0 };
    let it = groups.get(key);
    if (!it) {
      const pic = xtag(b, 'picture').replace(/^http:\/\//i, 'https://');
      it = { key, cat: xtag(b, 'categoryId'), name: xtag(b, 'name_ua') || xtag(b, 'name'), desc: htmlText(xtag(b, 'description_ua') || xtag(b, 'description')).slice(0, 5000), pic, code: xtag(b, 'vendorCode'), vars: [] };
      groups.set(key, it);
    }
    it.vars.push(v);
  }
  const items = [...groups.values()]; for (const it of items) { const c = cats.get(it.cat); if (c) c.n++; }
  return { cats, items };
}
async function loadFeed(cfg) {
  if (!cfg.url) throw bad('Вкажіть посилання на фід');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 180e3);
  try {
    const r = await fetch(cfg.url, { signal: ctl.signal, headers: { 'User-Agent': 'WOWMarket/1.0' } });
    if (!r.ok) throw new Error('Постачальник відповів помилкою ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 300e6) throw new Error('Фід завеликий');
    const enc = (/^<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(buf.subarray(0, 200).toString('latin1')) || [])[1] || 'utf-8';
    let xml; try { xml = new TextDecoder(enc).decode(buf); } catch { xml = buf.toString('utf8'); }
    const f = parseFeed(xml); if (!f.items.length) throw new Error('У фіді не знайдено товарів (перевірте посилання)');
    f.at = now(); return f;
  } catch (e) { throw e instanceof HttpError ? e : new HttpError(502, e.name === 'AbortError' ? 'Постачальник не відповів вчасно' : (e.message === 'fetch failed' ? 'Не вдалося з’єднатися з постачальником' : e.message)); } finally { clearTimeout(t); }
}
function supDerive(it, cfg) {
  const st = v => !v.avail ? 0 : (v.qty != null ? v.qty : cfg.defStock), live = it.vars.filter(v => st(v) > 0), base = (live[0] || it.vars[0]);
  const sizes = [...new Set(live.map(v => v.size).filter(Boolean))], variants = {};
  for (const v of it.vars) variants[v.size || ''] = v.id;
  return { stock: it.vars.reduce((a, v) => a + st(v), 0), sizes, variants, src: Math.round(base.price), price: Math.max(0, Math.round(base.price * (1 + cfg.markup / 100))) };
}
function supApply(items, cfg, create, cm) {
  let created = 0, updated = 0; const tcache = new Map();
  const slugFor = it => {
    if (cfg.target && cfg.target !== 'auto' && one('SELECT 1 x FROM categories WHERE slug=?', cfg.target)) return cfg.target;
    const nm = (cm.get(it.cat)?.name || 'Імпорт').slice(0, 40); let s = tcache.get(nm);
    if (!s) {
      const ex = one('SELECT slug FROM categories WHERE name=?', nm);
      if (ex) s = ex.slug; else { const r = run('INSERT INTO categories(slug,name,icon,sort) VALUES(?,?,?,?)', 't' + crypto.randomBytes(6).toString('hex'), nm, 'box', (one('SELECT MAX(sort) m FROM categories').m || 0) + 1); s = 'c' + r.lastInsertRowid; run('UPDATE categories SET slug=? WHERE id=?', s, r.lastInsertRowid); }
      tcache.set(nm, s);
    }
    return s;
  };
  for (const it of items) {
    const d = supDerive(it, cfg), ex = one('SELECT * FROM products WHERE supplier_id=?', it.key);
    if (ex) {
      let hidden = ex.hidden, auto = ex.auto_hid;
      if (cfg.hideOut) { if (d.stock <= 0 && !hidden) { hidden = 1; auto = 1; } else if (d.stock > 0 && auto) { hidden = 0; auto = 0; } } else if (auto && d.stock > 0) { hidden = 0; auto = 0; }
      const price = cfg.syncPrice ? d.price : ex.price, sizes = JSON.stringify(d.sizes);
      if (price !== ex.price || d.stock !== ex.stock || sizes !== ex.sizes || hidden !== ex.hidden || d.src !== ex.src_price) {
        run('UPDATE products SET price=?,src_price=?,stock=?,sizes=?,src_variants=?,hidden=?,auto_hid=? WHERE id=?', price, d.src, d.stock, sizes, JSON.stringify(d.variants), hidden, auto, ex.id);
        logStock(ex.id, d.stock - ex.stock, 'постачальник'); updated++;
      }
    } else if (create) {
      const code = it.code || 'PV-' + it.key.slice(1); let sku = code; if (one('SELECT 1 x FROM products WHERE sku=?', sku)) sku = code + '-' + it.key.slice(1);
      const hidden = d.stock <= 0 && cfg.hideOut ? 1 : 0, img = /^https:\/\/\S+$/.test(it.pic) && it.pic.length <= 500 ? it.pic : '';
      const r = run('INSERT INTO products(sku,name,cat,emoji,img,descr,price,old_price,tag,sizes,stock,hidden,created,supplier_id,src_price,src_variants,auto_hid) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        sku.slice(0, 40), (it.name || 'Без назви').slice(0, 300), slugFor(it), '📦', img, it.desc, d.price, null, '', JSON.stringify(d.sizes), d.stock, hidden, now(), it.key, d.src, JSON.stringify(d.variants), hidden);
      logStock(r.lastInsertRowid, d.stock, 'імпорт'); created++;
    }
  }
  return { created, updated };
}
async function supSync() {
  if (SYNCING) throw new HttpError(409, 'Оновлення вже виконується'); SYNCING = true;
  const cfg = supCfg(), t0 = now(); let last;
  try {
    FEED = await loadFeed(cfg); const sel = new Set(cfg.cats.map(String)), keys = new Set(FEED.items.map(i => i.key)), res = { created: 0, updated: 0, missing: 0 };
    tx(() => {
      const has = i => one('SELECT 1 x FROM products WHERE supplier_id=?', i.key);
      res.updated = supApply(FEED.items.filter(has), cfg, false, FEED.cats).updated;
      if (cfg.autoAdd) res.created = supApply(FEED.items.filter(i => sel.has(i.cat) && !has(i)).slice(0, 5000), cfg, true, FEED.cats).created;
      for (const p of all('SELECT id,stock,hidden,supplier_id FROM products WHERE supplier_id IS NOT NULL')) if (!keys.has(p.supplier_id) && (p.stock > 0 || !p.hidden)) { run('UPDATE products SET stock=0,hidden=1,auto_hid=1 WHERE id=?', p.id); logStock(p.id, -p.stock, 'зник з фіду'); res.missing++; }
    });
    last = { at: now(), ok: true, ...res, ms: now() - t0 };
  } catch (e) { last = { at: now(), ok: false, msg: String(e.message || e).slice(0, 200) }; }
  finally { SYNCING = false; }
  kvSave('sup_last', last); return last;
}
setInterval(() => {
  const c = supCfg(), l = supLast(); if (!c.url || !(c.interval > 0) || SYNCING) return;
  if (l && now() - l.at < c.interval * 3600e3) return;
  if (!c.autoAdd && !one('SELECT 1 x FROM products WHERE supplier_id IS NOT NULL')) return;
  supSync().catch(() => {});
}, 600e3).unref();

R('GET', '/api/admin/supplier', c => {
  needAdmin(c); const cfg = supCfg(); let masked = ''; try { const u = new URL(cfg.url); masked = u.host + '/…' + cfg.url.slice(-4); } catch {}
  const { url, apiKey: ak, ...pub } = cfg;
  return { cfg: pub, hasKey: !!apiKey(), keyEnv: !!process.env.PROTOVAR_API_KEY, hasUrl: !!cfg.url, urlMasked: masked, last: supLast(), count: one('SELECT COUNT(*) n FROM products WHERE supplier_id IS NOT NULL').n };
});
R('PUT', '/api/admin/supplier', c => {
  needAdmin(c); const b = c.body, cfg = supCfg();
  if (typeof b.url === 'string' && b.url.trim()) {
    const u = b.url.trim();
    if (!(/^https:\/\/\S+$/.test(u) || (process.env.SUPPLIER_ALLOW_HTTP === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]\S*$/.test(u)))) throw bad('Посилання має починатися з https://');
    cfg.url = u; FEED = null;
  }
  const mk = Number(b.markup), iv = int(b.interval, 0, 168), ds = int(b.defStock, 0, 1000);
  if (!(mk >= 0 && mk <= 500)) throw bad('Невірна націнка'); if (iv === null) throw bad('Невірний інтервал'); if (ds === null) throw bad('Невірний залишок за замовчуванням');
  if (typeof b.apiKey === 'string' && b.apiKey.trim()) { if (!/^[\w.\-]{10,200}$/.test(b.apiKey.trim())) throw bad('Невірний формат API-ключа'); cfg.apiKey = b.apiKey.trim(); }
  if (['manual', 'confirm', 'auto'].includes(b.sendMode)) cfg.sendMode = b.sendMode;
  Object.assign(cfg, { markup: Math.round(mk * 10) / 10, interval: iv, defStock: ds, hideOut: !!b.hideOut, syncPrice: !!b.syncPrice, autoAdd: !!b.autoAdd });
  kvSave('sup_cfg', cfg, true); return { ok: true };
});
R('POST', '/api/admin/supplier/load', async c => {
  needAdmin(c); const cfg = supCfg(); FEED = await loadFeed(cfg);
  return { categories: [...FEED.cats.values()], items: FEED.items.length, selected: cfg.cats, target: cfg.target, ourCats: all('SELECT slug,name FROM categories ORDER BY sort,id') };
});
R('POST', '/api/admin/supplier/import', async c => {
  needAdmin(c); const cfg = supCfg(), cats = (Array.isArray(c.body.cats) ? c.body.cats : []).map(String).slice(0, 2000), target = String(c.body.target || 'auto');
  if (!cats.length) throw bad('Оберіть категорії');
  if (target !== 'auto' && !one('SELECT 1 x FROM categories WHERE slug=?', target)) throw bad('Невірна категорія призначення');
  if (!FEED) FEED = await loadFeed(cfg);
  const sel = new Set(cats), items = FEED.items.filter(i => sel.has(i.cat));
  if (items.length > 5000) throw bad(`Забагато товарів (${items.length}). Оберіть менше категорій: до 5000 за раз`);
  Object.assign(cfg, { cats, target }); kvSave('sup_cfg', cfg, true);
  return tx(() => supApply(items, cfg, true, FEED.cats));
});
R('POST', '/api/admin/supplier/sync', async c => { needAdmin(c); return { last: await supSync() }; });

/* ---------- замовлення постачальнику (API) ---------- */
const apiKey = () => process.env.PROTOVAR_API_KEY || supCfg().apiKey || '';
const supBase = () => (process.env.PROTOVAR_API_BASE || 'https://drop.protovar.com.ua/api/v1/').replace(/\/?$/, '/');
async function supHttp(method, p, body, dry) {
  const key = apiKey(); if (!key) throw bad('Вкажіть API-ключ постачальника');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30e3);
  try {
    const r = await fetch(supBase() + p + (dry ? (p.includes('?') ? '&' : '?') + 'dry_run=1' : ''), { method, signal: ctl.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch {}
    if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || 'Постачальник відповів помилкою ' + r.status);
    return j;
  } catch (e) { throw e instanceof HttpError ? e : new HttpError(502, e.name === 'AbortError' ? 'Постачальник не відповів вчасно' : (e.message === 'fetch failed' ? 'Не вдалося з’єднатися з постачальником' : e.message)); } finally { clearTimeout(t); }
}
function normPhone(p) { const d = String(p).replace(/\D/g, ''); if (d.length === 10 && d[0] === '0') return '+38' + d; if (d.startsWith('380')) return '+' + d; return String(p).trim().startsWith('+') ? '+' + d : d; }
function supPayload(o) {
  const items = all('SELECT i.*, p.supplier_id, p.src_variants FROM order_items i LEFT JOIN products p ON p.id=i.product_id WHERE i.order_id=?', o.id);
  if (!items.length) throw bad('У замовленні немає товарів');
  const out = [];
  for (const i of items) {
    if (!i.supplier_id) throw bad('У замовленні є товар не від постачальника («' + i.name + '»). Відправте таке замовлення вручну');
    let v = {}; try { v = JSON.parse(i.src_variants || '{}'); } catch {}
    const id = v[i.size || ''] ?? (Object.keys(v).length === 1 ? Object.values(v)[0] : null);
    if (!id) throw bad('Не знайдено код постачальника для «' + i.name + '» (' + (i.size || 'без розміру') + '). Оновіть каталог з фіду');
    out.push({ id: String(id), qty: i.qty });
  }
  if (String(o.name).trim().split(/\s+/).length < 2) throw bad('Постачальник вимагає прізвище та ім’я покупця (мінімум два слова)');
  if (!/Нов/i.test(o.ship)) throw bad('Постачальник відправляє лише Новою поштою. Для способу «' + o.ship + '» відправте вручну');
  if (!String(o.addr || '').trim()) throw bad('Не вказано відділення або адресу доставки');
  return { external_id: 'WOW-' + o.id, buyer_name: String(o.name).trim(), buyer_phone: normPhone(o.phone), carrier: 'Нова Пошта', city: o.city, branch: (/кур/i.test(o.ship) ? 'Кур’єр: ' : '') + String(o.addr).trim(), cod_sum: /отриман/i.test(o.pay) ? o.total : 0, items: out, comment: o.note || '', kind: 'drop' };
}
async function supSend(oid, dry) {
  const o = decOrder(one('SELECT * FROM orders WHERE id=?', oid)); if (!o) throw new HttpError(404, 'Не знайдено');
  if (!dry && o.sup_id) throw bad('Замовлення вже відправлено постачальнику');
  try {
    const j = await supHttp('POST', 'orders', supPayload(o), dry);
    if (dry) return { dry: true };
    const so = j.order || j, sid = so.id ?? so.order_id ?? j.id ?? j.order_id;
    run('UPDATE orders SET sup_id=?,sup_status=?,sup_err=NULL,sup_sent=? WHERE id=?', sid != null ? String(sid) : 'ok', String(so.status || 'new'), now(), oid);
    return { ok: true };
  } catch (e) {
    const msg = String(e.message || e).slice(0, 300); if (!dry) run('UPDATE orders SET sup_err=? WHERE id=?', msg, oid);
    throw new HttpError(e instanceof HttpError ? e.code : 502, msg);
  }
}
function applySupState(o, so) {
  const st = String(so.status || o.sup_status || ''), ttn = so.ttn != null ? String(so.ttn) : o.sup_ttn, ts = so.ttn_status != null ? String(so.ttn_status) : o.sup_ttn_status;
  run('UPDATE orders SET sup_status=?,sup_ttn=?,sup_ttn_status=?,sup_err=NULL WHERE id=?', st, ttn || null, ts || null, o.id);
  const next = { shipped: 'shipped', received: 'done' }[st];
  if (next && ['new', 'confirmed', 'shipped'].includes(o.status) && o.status !== next) run('UPDATE orders SET status=? WHERE id=?', next, o.id);
}
async function supRefresh(oid) {
  const o = one('SELECT * FROM orders WHERE id=?', oid); if (!o || !o.sup_id) return;
  const j = await supHttp('GET', 'orders/' + encodeURIComponent(o.sup_id)); applySupState(o, j.order || j);
}
setInterval(async () => {
  if (!apiKey()) return;
  for (const o of all("SELECT id FROM orders WHERE sup_id IS NOT NULL AND COALESCE(sup_status,'new') NOT IN ('received','refused','returned','cancelled') AND sup_sent>? ORDER BY id LIMIT 30", now() - 60 * 864e5)) { try { await supRefresh(o.id); } catch {} }
}, 1200e3).unref();

R('POST', '/api/admin/orders/:id/supplier', async c => {
  needStaff(c); const id = +c.params.id, a = c.body.action;
  if (a === 'send') await supSend(id, false);
  else if (a === 'check') await supSend(id, true);
  else if (a === 'refresh' || a === 'cancel') {
    const o = one('SELECT * FROM orders WHERE id=?', id); if (!o || !o.sup_id) throw bad('Замовлення ще не відправлено постачальнику');
    try { if (a === 'cancel') await supHttp('POST', 'orders/' + encodeURIComponent(o.sup_id) + '/cancel', {}); await supRefresh(id); }
    catch (e) { const msg = String(e.message || e).slice(0, 300); run('UPDATE orders SET sup_err=? WHERE id=?', msg, id); throw new HttpError(502, msg); }
  } else throw bad('Невідома дія');
  return one('SELECT status,sup_id,sup_status,sup_ttn,sup_ttn_status,sup_err FROM orders WHERE id=?', id);
});
R('POST', '/api/admin/supplier/test', async c => { needAdmin(c); const me = await supHttp('GET', 'me'); let balance = null; try { balance = (await supHttp('GET', 'balance')); } catch {} return { me, balance }; });
R('POST', '/api/supplier/webhook', c => {
  const key = apiKey(), raw = c.req.rawBody || '', sig = String(c.req.headers['x-protovar-signature'] || '').replace(/^sha256=/i, '').trim().toLowerCase();
  if (!key || !sig) throw new HttpError(401, 'Підпис недійсний');
  const a = Buffer.from(sig), b = Buffer.from(crypto.createHmac('sha256', key).update(raw).digest('hex'));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'Підпис недійсний');
  const so = c.body.order || {}; let o = null; const ext = /^WOW-(\d+)$/.exec(String(so.external_id || ''));
  if (ext) o = one('SELECT * FROM orders WHERE id=?', +ext[1]);
  if (!o && so.id != null) o = one('SELECT * FROM orders WHERE sup_id=?', String(so.id));
  if (o) { const forced = { 'order.cancelled': 'cancelled', 'order.refused': 'refused', 'order.received': 'received' }[String(c.body.event || '')]; applySupState(o, { ...so, status: so.status || forced }); }
  return { ok: true };
});

/* ---------- безпека: шифрування даних, блокування, 2FA, вхід через Google / Apple ---------- */
const decOrder = o => o && ({ ...o, name: dec(o.name), phone: dec(o.phone), city: dec(o.city), addr: dec(o.addr), note: dec(o.note) });
const pubUser = u => ({ id: u.id, email: dec(u.email), name: dec(u.name), phone: dec(u.phone), role: u.role, totp_on: !!u.totp_on });
const encIf = v => SEC.isEnc(v) ? v : enc(v);
function encryptLegacy() {
  tx(() => {
    for (const u of all('SELECT id,email,name,phone,email_idx FROM users')) {
      if (SEC.isEnc(u.email) && u.email_idx && SEC.isEnc(u.name)) continue;
      const plain = String(dec(u.email)).toLowerCase();
      run('UPDATE users SET email=?,email_idx=?,name=?,phone=? WHERE id=?', enc(plain), idx(plain), encIf(u.name), encIf(u.phone), u.id);
    }
    for (const o of all('SELECT id,name,phone,city,addr,note FROM orders')) {
      if (SEC.isEnc(o.name) || !o.name) continue;
      run('UPDATE orders SET name=?,phone=?,city=?,addr=?,note=? WHERE id=?', encIf(o.name), encIf(o.phone), encIf(o.city), encIf(o.addr), encIf(o.note), o.id);
    }
  });
  if (one("SELECT 1 x FROM settings WHERE key='sup_cfg'")) kvSave('sup_cfg', supCfg(), true);
}
function lockCheck(k) { const f = one('SELECT * FROM login_fail WHERE k=?', k); if (f && f.until > now()) throw new HttpError(429, 'Забагато невдалих спроб. Спробуйте через 15 хвилин'); }
function failAdd(k, max = 5) {
  const f = one('SELECT * FROM login_fail WHERE k=?', k), n = (f && f.until && f.until <= now() ? 0 : (f ? f.n : 0)) + 1;
  run('INSERT INTO login_fail(k,n,until) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET n=excluded.n,until=excluded.until', k, n, n >= max ? now() + 15 * 60e3 : 0);
}
const failClear = k => run('DELETE FROM login_fail WHERE k=?', k);
const makeTicket = uid => { const p = Buffer.from(JSON.stringify({ u: uid, e: now() + 300e3 })).toString('base64url'); return p + '.' + SEC.hmac('t' + p); };
function readTicket(t) {
  const [p, m] = String(t || '').split('.'); if (!p || !m) return null; const ok = SEC.hmac('t' + p);
  if (m.length !== ok.length || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(ok))) return null;
  try { const j = JSON.parse(Buffer.from(p, 'base64url')); return j.e > now() ? j.u : null; } catch { return null; }
}
const WEAK = new Set(['password', 'password1', '1234567890', '0123456789', 'qwertyuiop', 'qwerty123456', '1q2w3e4r5t', 'iloveyou123', 'admin12345', 'letmein1234', '12345678910', 'qazwsxedc123']);

R('POST', '/api/login/2fa', async c => {
  if (limited(c.ip, 'tfa', 15, 600e3)) throw new HttpError(429, 'Забагато спроб, спробуйте пізніше');
  const uid = readTicket(c.body.ticket); if (!uid) throw new HttpError(401, 'Сесію входу завершено. Увійдіть знову');
  lockCheck('u' + uid);
  const u = one('SELECT * FROM users WHERE id=?', uid); if (!u || !u.totp_on) throw new HttpError(401, 'Сесію входу завершено. Увійдіть знову');
  const code = String(c.body.code || '').trim().toLowerCase().replace(/\s/g, ''); let good = false;
  if (/^\d{6}$/.test(code)) { const st = totpCheck(dec(u.totp), code, u.totp_last); if (st) { run('UPDATE users SET totp_last=? WHERE id=?', st, u.id); good = true; } }
  else if (code) { const h = sha(code), list = JSON.parse(dec(u.recovery) || '[]'); if (list.includes(h)) { run('UPDATE users SET recovery=? WHERE id=?', enc(JSON.stringify(list.filter(x => x !== h))), u.id); good = true; } }
  if (!good) { failAdd('u' + uid); throw new HttpError(401, 'Невірний код'); }
  failClear('u' + uid); startSession(c.res, u.id, u.role); return { user: pubUser(u) };
});
R('POST', '/api/2fa/setup', c => {
  needStaff(c); if (c.u.totp_on) throw bad('Двофакторний захист уже увімкнено');
  const s = newTotpSecret(); run('UPDATE users SET totp=?,totp_on=0 WHERE id=?', enc(s), c.u.id);
  return { secret: s, uri: `otpauth://totp/WOW%20Market:${encodeURIComponent(c.u.email)}?secret=${s}&issuer=WOW%20Market` };
});
R('POST', '/api/2fa/enable', c => {
  needStaff(c); if (limited(c.ip, 'tfaset', 20, 600e3)) throw new HttpError(429, 'Забагато спроб');
  const u = one('SELECT * FROM users WHERE id=?', c.u.id); if (!u.totp || u.totp_on) throw bad('Спочатку отримайте ключ');
  const st = totpCheck(dec(u.totp), c.body.code, 0); if (!st) throw bad('Невірний код');
  const rec = Array.from({ length: 8 }, () => { const h = crypto.randomBytes(5).toString('hex'); return h.slice(0, 5) + '-' + h.slice(5); });
  run('UPDATE users SET totp_on=1,totp_last=?,recovery=? WHERE id=?', st, enc(JSON.stringify(rec.map(x => sha(x)))), u.id);
  return { recovery: rec };
});
R('POST', '/api/2fa/disable', async c => {
  needStaff(c); if (limited(c.ip, 'tfaset', 20, 600e3)) throw new HttpError(429, 'Забагато спроб');
  const u = one('SELECT * FROM users WHERE id=?', c.u.id); if (!u.totp_on) throw bad('2FA не ввімкнено');
  if (!(u.pass !== '!' && await checkPw(String(c.body.password || ''), u.pass))) throw new HttpError(401, 'Невірний пароль');
  if (!totpCheck(dec(u.totp), c.body.code, u.totp_last)) throw new HttpError(401, 'Невірний код');
  run('UPDATE users SET totp=NULL,totp_on=0,totp_last=NULL,recovery=NULL WHERE id=?', u.id); return { ok: true };
});

/* вхід через Google / Apple (перевірка підпису ID-токена, nonce, aud, iss, exp) */
function authCfg() {
  let v = {}; try { v = JSON.parse(one("SELECT value FROM settings WHERE key='auth_cfg'")?.value || '{}'); } catch {}
  return { googleClientId: process.env.GOOGLE_CLIENT_ID || v.googleClientId || '', appleClientId: process.env.APPLE_CLIENT_ID || v.appleClientId || '', appleRedirect: process.env.APPLE_REDIRECT_URI || v.appleRedirect || '' };
}
const nonceUsed = new Map();
const nsig = (r, ts) => SEC.hmac('n' + r + ts).slice(0, 32);
const makeNonce = () => { const r = crypto.randomBytes(16).toString('base64url'), ts = Date.now(); return `${r}.${ts}.${nsig(r, ts)}`; };
function takeNonce(n) {
  const [r, ts, m] = String(n || '').split('.'); if (!r || !ts || !m) return false; const ok = nsig(r, ts);
  if (m.length !== ok.length || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(ok)) || Date.now() - +ts > 600e3 || nonceUsed.has(n)) return false;
  nonceUsed.set(n, +ts + 600e3); for (const [k, e] of nonceUsed) if (e < Date.now()) nonceUsed.delete(k); return true;
}
const JWKS = {};
async function jwks(url, force) {
  const c = JWKS[url]; if (c && !force && Date.now() - c.at < 3600e3) return c.keys;
  const r = await fetch(url, { signal: AbortSignal.timeout(10e3) }); if (!r.ok) throw new Error('jwks');
  const j = await r.json(); JWKS[url] = { at: Date.now(), keys: j.keys || [] }; return JWKS[url].keys;
}
async function verifyJwt(token, url, { iss, aud, nonce }) {
  const parts = String(token || '').split('.'); if (parts.length !== 3) throw bad('Невірний токен');
  let h, p; try { h = JSON.parse(Buffer.from(parts[0], 'base64url')); p = JSON.parse(Buffer.from(parts[1], 'base64url')); } catch { throw bad('Невірний токен'); }
  if (h.alg !== 'RS256') throw bad('Невірний токен');
  let key; try { key = (await jwks(url)).find(k => k.kid === h.kid) || (await jwks(url, true)).find(k => k.kid === h.kid); } catch { throw new HttpError(502, 'Не вдалося перевірити токен у провайдера'); }
  if (!key) throw new HttpError(401, 'Невідомий ключ підпису');
  let ok = false; try { ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), crypto.createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2], 'base64url')); } catch {}
  if (!ok) throw new HttpError(401, 'Підпис токена недійсний');
  const t = Math.floor(Date.now() / 1000);
  if (!iss.includes(p.iss) || ![].concat(p.aud || []).includes(aud) || !(p.exp > t - 60) || (p.iat && p.iat > t + 300)) throw new HttpError(401, 'Токен недійсний або прострочений');
  if (!nonce.includes(p.nonce)) throw new HttpError(401, 'Невірний nonce');
  return p;
}
function socialUser(provider, p, nameHint) {
  const ex = one('SELECT * FROM users WHERE provider=? AND provider_sub=?', provider, String(p.sub)); if (ex) return ex;
  const email = String(p.email || '').toLowerCase();
  if (!email || !(p.email_verified === true || p.email_verified === 'true')) throw bad('Провайдер входу не підтвердив ваш email');
  if (one('SELECT 1 x FROM users WHERE email_idx=?', idx(email))) throw new HttpError(409, 'Цей email уже зареєстровано. Увійдіть за допомогою пароля');
  const r = run('INSERT INTO users(email,email_idx,name,phone,pass,provider,provider_sub,created) VALUES(?,?,?,?,?,?,?,?)', enc(email), idx(email), enc(str(nameHint || p.name || email.split('@')[0], 80)), '', '!', provider, String(p.sub), now());
  return one('SELECT * FROM users WHERE id=?', r.lastInsertRowid);
}
R('GET', '/api/auth/config', () => { const a = authCfg(); return { google: a.googleClientId || null, apple: a.appleClientId && a.appleRedirect ? { clientId: a.appleClientId, redirectUri: a.appleRedirect } : null, nonce: makeNonce() }; });
async function socialRoute(c, provider) {
  if (limited(c.ip, 'soc', 20, 600e3)) throw new HttpError(429, 'Забагато спроб, спробуйте пізніше');
  const a = authCfg(), n = String(c.body.nonce || '');
  if (provider === 'google' ? !a.googleClientId : !a.appleClientId) throw bad('Цей спосіб входу не налаштовано');
  if (!takeNonce(n)) throw bad('Сесія входу застаріла. Спробуйте ще раз');
  const p = provider === 'google'
    ? await verifyJwt(c.body.credential, process.env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/oauth2/v3/certs', { iss: ['https://accounts.google.com', 'accounts.google.com'], aud: a.googleClientId, nonce: [n] })
    : await verifyJwt(c.body.id_token, process.env.APPLE_JWKS_URL || 'https://appleid.apple.com/auth/keys', { iss: ['https://appleid.apple.com'], aud: a.appleClientId, nonce: [n, crypto.createHash('sha256').update(n).digest('hex')] });
  const u = socialUser(provider, p, provider === 'apple' ? str(c.body.name, 80) : '');
  startSession(c.res, u.id, u.role); return { user: pubUser(u) };
}
R('POST', '/api/auth/google', c => socialRoute(c, 'google'));
R('POST', '/api/auth/apple', c => socialRoute(c, 'apple'));
R('GET', '/api/admin/auth', c => { needAdmin(c); return { cfg: authCfg(), envG: !!process.env.GOOGLE_CLIENT_ID, envA: !!process.env.APPLE_CLIENT_ID }; });
R('PUT', '/api/admin/auth', c => {
  needAdmin(c); const g = str(c.body.googleClientId, 200), a = str(c.body.appleClientId, 200), r = str(c.body.appleRedirect, 300);
  if (g && !/^[\w.\-]+\.apps\.googleusercontent\.com$/.test(g)) throw bad('Невірний Google Client ID (має закінчуватися на .apps.googleusercontent.com)');
  if (a && !/^[\w.\-]+$/.test(a)) throw bad('Невірний Apple Services ID');
  if (r && !/^https:\/\/\S+$/.test(r)) throw bad('Redirect URI має починатися з https://');
  kvSave('auth_cfg', { googleClientId: g, appleClientId: a, appleRedirect: r }); return { ok: true };
});
function csp() {
  const a = authCfg(), sc = ["'self'"], st = ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], cn = ["'self'"], fr = [];
  if (a.googleClientId) { sc.push('https://accounts.google.com/gsi/client'); cn.push('https://accounts.google.com/gsi/'); st.push('https://accounts.google.com/gsi/style'); fr.push('https://accounts.google.com/gsi/'); }
  if (a.appleClientId) { sc.push('https://appleid.cdn-apple.com'); cn.push('https://appleid.apple.com'); fr.push('https://appleid.apple.com'); }
  const tk = trkCfg();
  if (tk.meta.enabled && tk.meta.pixelId) { sc.push('https://connect.facebook.net'); cn.push('https://*.facebook.com', 'https://connect.facebook.net'); }
  if (tk.tiktok.enabled && tk.tiktok.pixelCode) { sc.push('https://analytics.tiktok.com'); cn.push('https://*.tiktok.com', 'https://*.tiktokw.us'); }
  return `default-src 'self'; script-src ${sc.join(' ')}; style-src ${st.join(' ')}; font-src https://fonts.gstatic.com; img-src 'self' https: data:; connect-src ${cn.join(' ')}; ${fr.length ? 'frame-src ' + fr.join(' ') + '; ' : ''}frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`;
}

/* ---------- реклама: піксель і Conversions API (Meta: Facebook та Instagram; TikTok) ---------- */
let TRK = null, TRK_T = 0;
function trkCfg() {
  if (TRK && Date.now() - TRK_T < 5000) return TRK;
  let v = {}; try { v = JSON.parse(dec(one("SELECT value FROM settings WHERE key='trk_cfg'")?.value) || '{}'); } catch {}
  TRK = { meta: { enabled: false, pixelId: '', token: '', testCode: '', ...(v.meta || {}) }, tiktok: { enabled: false, pixelCode: '', token: '', testCode: '', ...(v.tiktok || {}) }, consentRequired: v.consentRequired !== false, currency: v.currency || 'UAH' };
  TRK_T = Date.now(); return TRK;
}
const h256 = s => crypto.createHash('sha256').update(String(s).trim().toLowerCase()).digest('hex');
const phoneDigits = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 && d[0] === '0' ? '38' + d : d; };
const cookieOf = (req, n) => { const m = new RegExp('(?:^|;\\s*)' + n + '=([^;]+)').exec(req.headers.cookie || ''); return m ? decodeURIComponent(m[1]).slice(0, 200) : ''; };
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'ttclid'];
const cleanUtm = u => { const o = {}; if (u && typeof u === 'object') for (const k of UTM_KEYS) if (typeof u[k] === 'string' && u[k]) o[k] = u[k].slice(0, 120); return o; };
const TT_NAMES = { Purchase: 'CompletePayment' };
function trackUser(c, utm, extra) {
  const req = c.req, u = c.u || {}, e = { ...extra }, ck = req ? cookieOf(req, '_fbc') : '';
  const fbclid = utm.fbclid, fbc = ck || (fbclid ? `fb.1.${Date.now()}.${fbclid}` : '');
  return {
    email: e.email || u.email || '', phone: e.phone || u.phone || '', name: e.name || u.name || '', city: e.city || '', extId: u.id ? String(u.id) : '',
    ip: c.ip || '', ua: (req && req.headers['user-agent']) || '', fbp: req ? cookieOf(req, '_fbp') : '', fbc, ttp: req ? cookieOf(req, '_ttp') : '', ttclid: utm.ttclid || ''
  };
}
async function trkPost(url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15e3) });
  let j = {}; try { j = await r.json(); } catch {} return { status: r.status, j };
}
function trkLog(platform, event, okk, msg) {
  run('INSERT INTO track_log(t,platform,event,ok,msg) VALUES(?,?,?,?,?)', now(), platform, event, okk ? 1 : 0, String(msg || '').slice(0, 200));
  run('DELETE FROM track_log WHERE id < (SELECT MAX(id) FROM track_log) - 300');
}
async function metaSend(cfg, ev, test) {
  const m = cfg.meta, ud = {}, u = ev.user;
  if (u.email) ud.em = [h256(u.email)]; if (u.phone) ud.ph = [h256(phoneDigits(u.phone))];
  const nm = String(u.name || '').trim().split(/\s+/); if (nm[0]) ud.fn = [h256(nm[0])]; if (nm.length > 1) ud.ln = [h256(nm[nm.length - 1])];
  if (u.city) ud.ct = [h256(u.city.replace(/\s+/g, ''))]; ud.country = [h256('ua')];
  if (u.extId) ud.external_id = [h256(u.extId)]; if (u.ip) ud.client_ip_address = u.ip; if (u.ua) ud.client_user_agent = u.ua; if (u.fbp) ud.fbp = u.fbp; if (u.fbc) ud.fbc = u.fbc;
  const d = ev.data, cd = {};
  if (d.value != null) { cd.value = d.value; cd.currency = d.currency || cfg.currency; }
  if (d.items && d.items.length) { cd.content_type = 'product'; cd.content_ids = d.items.map(i => String(i.id)); cd.contents = d.items.map(i => ({ id: String(i.id), quantity: i.qty || 1, item_price: i.price })); cd.num_items = d.items.reduce((a, i) => a + (i.qty || 1), 0); if (d.items.length === 1 && d.items[0].name) cd.content_name = d.items[0].name; }
  if (d.orderId) cd.order_id = String(d.orderId);
  const body = { data: [{ event_name: ev.name, event_time: Math.floor(ev.time / 1000), event_id: ev.id, event_source_url: ev.url, action_source: 'website', user_data: ud, custom_data: cd }] };
  if (test) body.test_event_code = m.testCode;
  const base = process.env.META_GRAPH_BASE || 'https://graph.facebook.com/v21.0/';
  const { status, j } = await trkPost(`${base}${encodeURIComponent(m.pixelId)}/events?access_token=${encodeURIComponent(m.token)}`, {}, body);
  const okk = status === 200 && j.events_received >= 1; trkLog('meta', ev.name + (test ? ' (тест)' : ''), okk, okk ? 'events_received=' + j.events_received : (j.error && j.error.message) || 'HTTP ' + status);
  return { ok: okk, msg: okk ? 'Подію прийнято' : (j.error && j.error.message) || 'HTTP ' + status };
}
async function ttSend(cfg, ev, test) {
  const t = cfg.tiktok, u = ev.user, user = {};
  if (u.email) user.email = h256(u.email); if (u.phone) user.phone = h256('+' + phoneDigits(u.phone)); if (u.extId) user.external_id = h256(u.extId);
  if (u.ip) user.ip = u.ip; if (u.ua) user.user_agent = u.ua; if (u.ttp) user.ttp = u.ttp; if (u.ttclid) user.ttclid = u.ttclid;
  const d = ev.data, pr = {};
  if (d.value != null) { pr.value = d.value; pr.currency = d.currency || cfg.currency; }
  if (d.items && d.items.length) { pr.content_type = 'product'; pr.contents = d.items.map(i => ({ content_id: String(i.id), content_name: i.name, quantity: i.qty || 1, price: i.price })); }
  if (d.orderId) pr.order_id = String(d.orderId);
  const body = { event_source: 'web', event_source_id: t.pixelCode, data: [{ event: TT_NAMES[ev.name] || ev.name, event_time: Math.floor(ev.time / 1000), event_id: ev.id, user, page: { url: ev.url }, properties: pr }] };
  if (test) body.test_event_code = t.testCode;
  const base = process.env.TIKTOK_API_BASE || 'https://business-api.tiktok.com/open_api/v1.3/';
  const { status, j } = await trkPost(base + 'event/track/', { 'Access-Token': t.token }, body);
  const okk = status === 200 && j.code === 0; trkLog('tiktok', (TT_NAMES[ev.name] || ev.name) + (test ? ' (тест)' : ''), okk, okk ? 'OK' : j.message || 'HTTP ' + status);
  return { ok: okk, msg: okk ? 'Подію прийнято' : j.message || 'HTTP ' + status };
}
async function trackServer(c, name, id, data, utm, url, extra) {
  const cfg = trkCfg(), ev = { name, id, time: Date.now(), url: String(url || '').slice(0, 500), data, user: trackUser(c, utm, extra) };
  const jobs = [];
  if (cfg.meta.enabled && cfg.meta.pixelId && cfg.meta.token) jobs.push(metaSend(cfg, ev, false).catch(e => trkLog('meta', name, false, e.message)));
  if (cfg.tiktok.enabled && cfg.tiktok.pixelCode && cfg.tiktok.token) jobs.push(ttSend(cfg, ev, false).catch(e => trkLog('tiktok', name, false, e.message)));
  await Promise.all(jobs);
}
function cleanTrackData(d) {
  d = d && typeof d === 'object' ? d : {}; const o = {};
  if (typeof d.value === 'number' && isFinite(d.value) && d.value >= 0 && d.value < 1e8) o.value = Math.round(d.value * 100) / 100;
  if (/^[A-Z]{3}$/.test(d.currency || '')) o.currency = d.currency;
  if (Array.isArray(d.items)) o.items = d.items.slice(0, 30).map(i => ({ id: str(i.id, 40), name: str(i.name, 200), qty: Math.min(999, Math.max(1, int(i.qty, 1, 999) || 1)), price: Number(i.price) >= 0 ? Number(i.price) : 0 }));
  return o;
}
const TRK_EVENTS = new Set(['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout', 'CompleteRegistration', 'Search']);
async function trackPurchase(c, oid, trk) {
  const cfg = trkCfg(); if (!(cfg.meta.enabled || cfg.tiktok.enabled)) return;
  trk = trk && typeof trk === 'object' ? trk : {}; if (cfg.consentRequired && trk.consent !== true) return;
  const o = decOrder(one('SELECT * FROM orders WHERE id=?', oid)), items = all('SELECT product_id id,name,qty,price FROM order_items WHERE order_id=?', oid);
  await trackServer(c, 'Purchase', 'purchase-' + oid, { value: o.total, currency: cfg.currency, items, orderId: oid }, cleanUtm(trk.utm), trk.url, { email: c.u && c.u.email, phone: o.phone, name: o.name, city: o.city });
}
R('GET', '/api/track/config', () => { const t = trkCfg(); return { metaPixel: t.meta.enabled && t.meta.pixelId ? t.meta.pixelId : null, tiktokPixel: t.tiktok.enabled && t.tiktok.pixelCode ? t.tiktok.pixelCode : null, consent: t.consentRequired, currency: t.currency }; });
R('POST', '/api/track', async c => {
  if (limited(c.ip, 'trk', 120, 60e3)) throw new HttpError(429, 'Забагато подій');
  const b = c.body, cfg = trkCfg(); if (!TRK_EVENTS.has(b.event)) throw bad('Невідома подія');
  if (cfg.consentRequired && b.consent !== true) return { ok: true, skipped: true };
  trackServer(c, b.event, str(b.id, 60) || 'e' + now(), cleanTrackData(b.data), cleanUtm(b.utm), b.url).catch(() => {});
  return { ok: true };
});
R('GET', '/api/admin/track', c => {
  needAdmin(c); const t = trkCfg(), since = now() - 30 * 864e5;
  return {
    cfg: { meta: { enabled: t.meta.enabled, pixelId: t.meta.pixelId, hasToken: !!t.meta.token, testCode: t.meta.testCode }, tiktok: { enabled: t.tiktok.enabled, pixelCode: t.tiktok.pixelCode, hasToken: !!t.tiktok.token, testCode: t.tiktok.testCode }, consentRequired: t.consentRequired, currency: t.currency },
    log: all('SELECT * FROM track_log ORDER BY id DESC LIMIT 40'),
    stats: all("SELECT COALESCE(json_extract(utm,'$.utm_source'),'(пряме / невідомо)') src, COALESCE(json_extract(utm,'$.utm_campaign'),'') camp, COUNT(*) n, COALESCE(SUM(total),0) rev FROM orders WHERE status!='cancelled' AND created>? GROUP BY src,camp ORDER BY rev DESC LIMIT 50", since)
  };
});
R('PUT', '/api/admin/track', c => {
  needAdmin(c); const b = c.body, cur = trkCfg(), m = b.meta || {}, t = b.tiktok || {};
  const nm = { enabled: !!m.enabled, pixelId: str(m.pixelId, 30), token: str(m.token, 600) || cur.meta.token, testCode: str(m.testCode, 30) };
  const nt = { enabled: !!t.enabled, pixelCode: str(t.pixelCode, 40), token: str(t.token, 600) || cur.tiktok.token, testCode: str(t.testCode, 30) };
  if (nm.pixelId && !/^\d{5,20}$/.test(nm.pixelId)) throw bad('Meta Pixel ID — це число (5–20 цифр)');
  if (nt.pixelCode && !/^[A-Za-z0-9]{5,40}$/.test(nt.pixelCode)) throw bad('TikTok Pixel ID — літери й цифри (наприклад, C1ABC23DEF45)');
  if (nm.enabled && !nm.pixelId) throw bad('Вкажіть Meta Pixel ID'); if (nt.enabled && !nt.pixelCode) throw bad('Вкажіть TikTok Pixel ID');
  const cur2 = /^[A-Za-z]{3}$/.test(b.currency || '') ? String(b.currency).toUpperCase() : 'UAH';
  kvSave('trk_cfg', { meta: nm, tiktok: nt, consentRequired: !!b.consentRequired, currency: cur2 }, true); TRK = null; return { ok: true };
});
R('POST', '/api/admin/track/test', async c => {
  needAdmin(c); const cfg = trkCfg(), p = c.body.platform, ev = { name: 'ViewContent', id: 'test-' + now(), time: Date.now(), url: 'https://example.com/', data: { value: 100, currency: cfg.currency, items: [{ id: 'TEST', name: 'Тестовий товар', qty: 1, price: 100 }] }, user: trackUser(c, {}, {}) };
  if (p === 'meta') { if (!cfg.meta.pixelId || !cfg.meta.token) throw bad('Вкажіть Pixel ID і токен та збережіть'); if (!cfg.meta.testCode) throw bad('Вкажіть Test Event Code (Events Manager → Test events)'); return metaSend(cfg, ev, true); }
  if (p === 'tiktok') { if (!cfg.tiktok.pixelCode || !cfg.tiktok.token) throw bad('Вкажіть Pixel ID і токен та збережіть'); if (!cfg.tiktok.testCode) throw bad('Вкажіть Test Event Code (TikTok Events Manager → Test Events)'); return ttSend(cfg, ev, true); }
  throw bad('Невідома платформа');
});

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
function send(res, code, body, type) { res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8' }); res.end(body); }

const srv = http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', csp()); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()'); res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (SECURE) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  try {
    let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { throw new HttpError(400, 'Невірний запит'); }
    if (p.includes('\0')) throw new HttpError(400, 'Невірний запит');
    if (p.startsWith('/api/')) {
      const ip = (PROXY && (req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
      if (limited(ip, 'api', 600, 60e3)) throw new HttpError(429, 'Забагато запитів');
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin) {
        let h = ''; try { h = new URL(req.headers.origin).host; } catch {}
        if (h !== ((PROXY && req.headers['x-forwarded-host']) || req.headers.host)) throw new HttpError(403, 'Заборонений запит');
      }
      const r = routes.find(r => r.m === req.method && r.re.test(p));
      if (!r) throw new HttpError(404, 'Не знайдено');
      const c = { req, res, ip, u: getUser(req), params: r.re.exec(p).groups || {}, body: await readBody(req) };
      return send(res, 200, JSON.stringify(await r.h(c)));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не дозволено');
    if (p === '/') p = '/index.html'; if (p === '/admin') p = '/admin.html'; if (p === '/privacy') p = '/privacy.html';
    const f = path.normalize(path.join(PUB, p));
    if (!f.startsWith(PUB + path.sep)) throw new HttpError(404, 'Не знайдено');
    fs.readFile(f, (e, d) => {
      if (e) return send(res, 404, 'Не знайдено', 'text/plain; charset=utf-8');
      if (f === path.join(PUB, 'index.html') || f === path.join(PUB, 'privacy.html')) d = renderIndex(d.toString('utf8'));
      send(res, 200, d, MIME[path.extname(f)] || 'application/octet-stream');
    });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    send(res, e.code || 500, JSON.stringify({ error: e instanceof HttpError ? e.message : 'Помилка сервера' }));
  }
});
srv.requestTimeout = 30e3; srv.headersTimeout = 15e3; srv.keepAliveTimeout = 5e3;
srv.listen(PORT, async () => { await bootstrap(); console.log(`Магазин запущено: http://localhost:${PORT}  (адмінка: /admin)`); });
