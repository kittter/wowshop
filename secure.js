'use strict';
/* Шифрування полів (AES-256-GCM), «сліпий» індекс для пошуку за email та TOTP для 2FA. Без зовнішніх залежностей. */
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');

function init(dataDir) {
  let s = process.env.APP_SECRET || '';
  const f = path.join(dataDir, '.secret');
  if (!s) { try { s = fs.readFileSync(f, 'utf8').trim(); } catch {} }
  if (!s) {
    s = crypto.randomBytes(32).toString('hex'); fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(f, s, { mode: 0o600 });
    console.log('\n=== Створено ключ шифрування: data/.secret ===\nЗберіжте його копію окремо від бази: без нього дані не розшифрувати.\nНа хостингу краще задати змінну середовища APP_SECRET.\n');
  }
  if (s.length < 32) throw new Error('APP_SECRET має містити щонайменше 32 символи');
  const k = l => Buffer.from(crypto.hkdfSync('sha256', s, 'wow-market', l, 32));
  const KE = k('enc'), KM = k('mac');
  const isEnc = v => typeof v === 'string' && v.startsWith('enc1:');
  const enc = v => {
    if (v == null || v === '') return v;
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KE, iv), ct = Buffer.concat([c.update(String(v), 'utf8'), c.final()]);
    return 'enc1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
  };
  const dec = v => {
    if (!isEnc(v)) return v;
    try { const b = Buffer.from(v.slice(5), 'base64url'), d = crypto.createDecipheriv('aes-256-gcm', KE, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
    catch { return '[не розшифровано]'; }
  };
  const hmac = v => crypto.createHmac('sha256', KM).update(String(v)).digest('hex');
  return { enc, dec, isEnc, hmac, idx: v => hmac(String(v).trim().toLowerCase()) };
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) { let bits = 0, v = 0, o = ''; for (const x of buf) { v = (v << 8) | x; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } v &= (1 << bits) - 1; } if (bits) o += B32[(v << (5 - bits)) & 31]; return o; }
function b32dec(s) { let bits = 0, v = 0; const o = []; for (const ch of String(s).replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(ch); if (i < 0) continue; v = (v << 5) | i; bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } v &= (1 << bits) - 1; } return Buffer.from(o); }
function totpAt(secret, step) {
  const cb = Buffer.alloc(8); cb.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32dec(secret)).update(cb).digest(), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}
function totpCheck(secret, code, lastStep) {
  code = String(code || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(code)) return 0;
  const cur = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) { const st = cur + d; if (st > (lastStep || 0) && crypto.timingSafeEqual(Buffer.from(totpAt(secret, st)), Buffer.from(code))) return st; }
  return 0;
}
const newTotpSecret = () => b32enc(crypto.randomBytes(20));
module.exports = { init, totpAt, totpCheck, newTotpSecret, b32enc, b32dec };
