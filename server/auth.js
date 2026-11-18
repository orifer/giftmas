// Password hashing, signed session cookies, login rate limiting and password generation.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { db, DATA_DIR } = require('./db');

// ---------- secret ----------
function loadSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, '.session-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
const SECRET = loadSecret();

// ---------- passwords ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false;
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function safeEqualStrings(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Festive, easy-to-type passwords for grandparents: "reno-turron-42"
const WORDS = [
  'reno', 'turron', 'belen', 'estrella', 'campana', 'trineo', 'abeto', 'nieve', 'gorro', 'regalo',
  'vela', 'lazo', 'bufanda', 'galleta', 'canela', 'castana', 'polvoron', 'mazapan', 'pastor', 'angel',
  'cometa', 'muerdago', 'chimenea', 'calcetin', 'farol', 'cascabel', 'pino', 'copo', 'roscon', 'carbon',
];
function generatePassword() {
  const pick = () => WORDS[crypto.randomInt(WORDS.length)];
  let a = pick(), b = pick();
  while (b === a) b = pick();
  return `${a}-${b}-${crypto.randomInt(10, 100)}`;
}

// ---------- sessions (stateless signed cookie) ----------
const COOKIE = 'giftmas_session';
const MAX_AGE_DAYS = 120;

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function unsign(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSession(req, res, payload) {
  const exp = Date.now() + MAX_AGE_DAYS * 864e5;
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie',
    `${COOKIE}=${encodeURIComponent(sign({ ...payload, exp }))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_DAYS * 86400}${secure ? '; Secure' : ''}`);
}

function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

// Attaches req.member (family member) or req.isAdmin from the cookie.
function sessionMiddleware(req, _res, next) {
  const payload = unsign(parseCookies(req.headers.cookie)[COOKIE]);
  req.member = null;
  req.isAdmin = false;
  if (payload?.role === 'admin') {
    req.isAdmin = payload.v === adminVersion();
  } else if (payload?.role === 'member') {
    const m = db.prepare('SELECT id, name, photo, emoji, color, token_version FROM members WHERE id = ?').get(payload.id);
    if (m && m.token_version === payload.v) req.member = m;
  }
  next();
}

// Changing ADMIN_PASSWORD logs out existing admin sessions.
function adminVersion() {
  return crypto.createHash('sha256').update(String(process.env.ADMIN_PASSWORD || '')).digest('hex').slice(0, 12);
}

function requireMember(req, res, next) {
  if (!req.member) return res.status(401).json({ error: 'Tienes que entrar primero.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.isAdmin) return res.status(401).json({ error: 'Solo el administrador puede hacer esto.' });
  next();
}

// ---------- login rate limiting (in memory) ----------
const attempts = new Map(); // key -> { count, first }
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;

function clientIp(req) {
  return req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
}

function tooManyAttempts(key, max = MAX_ATTEMPTS) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.first > WINDOW_MS) return false;
  return entry.count >= max;
}

function recordFailure(key) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.first > WINDOW_MS) attempts.set(key, { count: 1, first: now });
  else entry.count++;
}

function clearFailures(key) {
  attempts.delete(key);
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of attempts) if (now - v.first > WINDOW_MS) attempts.delete(k);
}, 60_000).unref();

module.exports = {
  hashPassword, verifyPassword, safeEqualStrings, generatePassword,
  setSession, clearSession, sessionMiddleware, requireMember, requireAdmin, adminVersion,
  clientIp, tooManyAttempts, recordFailure, clearFailures,
};
