// Giftmas server: family gift coordination with surprise-safe privacy rules.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const { db, DATA_DIR, UPLOAD_DIR, getSetting, setSetting } = require('./db');
const { storageStatus } = require('./storage');
const auth = require('./auth');
const { linkPreview, downloadImage } = require('./preview');

const PORT = Number(process.env.PORT || 3000);
// The example values from .env.example never count as a real password.
const PLACEHOLDERS = ['change-me-to-something-long', 'cambia-esto-por-algo-largo'];
const ADMIN_PASSWORD = PLACEHOLDERS.includes(process.env.ADMIN_PASSWORD) ? '' : (process.env.ADMIN_PASSWORD || '');
if (ADMIN_PASSWORD.length < 8) {
  console.warn('⚠️  ADMIN_PASSWORD is missing or shorter than 8 characters. The admin panel is disabled until you set it.');
}

const AVATAR_DIR = path.join(UPLOAD_DIR, 'avatars');
const GIFT_DIR = path.join(UPLOAD_DIR, 'gifts');
fs.mkdirSync(AVATAR_DIR, { recursive: true });
fs.mkdirSync(GIFT_DIR, { recursive: true });

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});
// Reject state-changing requests coming from other websites (defence in depth on top of SameSite cookies).
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  let host;
  try { host = new URL(origin).host; } catch { return res.status(403).json({ error: 'Origen no permitido.' }); }
  const allowed = [req.headers['x-forwarded-host'], req.headers.host].filter(Boolean).flatMap(h => h.split(',').map(x => x.trim()));
  if (!allowed.includes(host)) return res.status(403).json({ error: 'Origen no permitido.' });
  next();
});
app.use(express.json({ limit: '200kb' }));
app.use(auth.sessionMiddleware);

app.get('/healthz', (_req, res) => {
  try { db.prepare('SELECT 1').get(); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
});

// ---------- helpers ----------
const STATUSES = ['reservado', 'comprado', 'envuelto'];

function bad(res, msg, code = 400) { return res.status(code).json({ error: msg }); }

function cleanText(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }

function cleanLink(v) {
  const s = cleanText(v, 1000);
  if (!s) return '';
  try { const u = new URL(s); return ['http:', 'https:'].includes(u.protocol) ? u.toString() : ''; } catch { return ''; }
}

function cleanPrice(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n < 1e6 ? Math.round(n * 100) / 100 : null;
}

function cleanColor(v, fallback) {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}

function detectImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buf.slice(0, 3).toString() === 'GIF') return 'gif';
  if (buf.slice(4, 12).toString().startsWith('ftypavi')) return 'avif';
  return null;
}

function saveImage(dir, buf, ext) {
  const name = `${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return name;
}

function removeFile(dir, name) {
  if (!name) return;
  fs.rm(path.join(dir, path.basename(name)), { force: true }, () => {});
}

const rawImage = express.raw({ type: ['image/*', 'application/octet-stream'], limit: '10mb' });

function memberPublic(m) {
  return { id: m.id, name: m.name, emoji: m.emoji, color: m.color, photo: m.photo ? `/avatars/${m.photo}` : null };
}

const nameCache = () => {
  const map = new Map(db.prepare('SELECT id, name FROM members').all().map(r => [r.id, r.name]));
  return id => (id ? map.get(id) || 'Alguien' : null);
};

// The single place that decides what a viewer may see about a gift.
const helpersStmt = db.prepare('SELECT member_id FROM gift_helpers WHERE gift_id = ? ORDER BY joined_at, member_id');
function helpersOf(giftId) { return helpersStmt.all(giftId).map(r => r.member_id); }

function giftView(g, viewer, nameOf) {
  const forMe = g.recipient_id === viewer.id;
  const base = {
    id: g.id,
    recipientId: g.recipient_id,
    title: g.title,
    notes: g.notes,
    link: g.link,
    color: g.color,
    size: g.size,
    price: g.price,
    priority: g.priority,
    image: g.image ? `/uploads/gifts/${g.image}` : null,
    createdAt: g.created_at,
    mine: g.created_by === viewer.id,
  };
  if (forMe) return base; // never any claim info, never secret or withdrawn items (filtered before)
  return {
    ...base,
    secret: !!g.secret,
    withdrawn: !!g.withdrawn,
    createdBy: nameOf(g.created_by),
    status: g.status,
    claimedBy: g.claimed_by ? { id: g.claimed_by, name: nameOf(g.claimed_by) } : null,
    claimedByMe: g.claimed_by === viewer.id,
    helpers: g.claimed_by ? helpersOf(g.id).map(id => ({ id, name: nameOf(id) })) : [],
    helpingMe: g.claimed_by ? helpersOf(g.id).includes(viewer.id) : false,
  };
}

function loadGift(id) {
  return db.prepare('SELECT * FROM gifts WHERE id = ?').get(Number(id));
}

// A gift the viewer must not know exists behaves as "not found".
function visibleTo(g, viewer) {
  if (!g) return false;
  if (g.recipient_id !== viewer.id) return true;
  return !g.secret && !g.withdrawn;
}

// "Today" in the family's time zone, as YYYY-MM-DD (the container itself usually runs in UTC).
const APP_TZ = process.env.APP_TIMEZONE || 'Europe/Madrid';
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function addYear(date) {
  const [y, m, d] = date.split('-');
  return `${Number(y) + 1}-${m}-${d}`;
}

// The season: the gift workshop is open until the closing date (by default 30 December of the event's year),
// then shows a giant closed gift until the admin opens next year's season.
function eventInfo() {
  let date = getSetting('event_date');
  if (!date) {
    // Fix the date once, so the season doesn't silently roll over to next year after Christmas.
    date = `${today().slice(0, 4)}-12-25`;
    setSetting('event_date', date);
  }
  const defaultClose = date > `${date.slice(0, 4)}-12-30` ? date : `${date.slice(0, 4)}-12-30`;
  const closeDate = getSetting('close_date') || defaultClose;
  return {
    eventName: getSetting('event_name', 'Navidad'),
    eventDate: date,
    closeDate,
    closed: today() > closeDate,
    nextEventDate: addYear(date),
    familyName: getSetting('family_name', 'nuestra familia'),
  };
}

function closedError(res) {
  return bad(res, 'El taller de Santa está cerrado hasta el año que viene. 🎁', 423);
}

// ---------- public ----------
app.get('/api/settings', (_req, res) => res.json(eventInfo()));

app.get('/api/members/public', (_req, res) => {
  const rows = db.prepare('SELECT * FROM members WHERE password_hash IS NOT NULL ORDER BY sort_order, id').all();
  res.json(rows.map(memberPublic));
});

app.get('/api/me', (req, res) => {
  res.json({ member: req.member ? memberPublic(req.member) : null });
});

app.post('/api/login', (req, res) => {
  if (eventInfo().closed) return closedError(res);
  const memberId = Number(req.body?.memberId);
  const password = String(req.body?.password || '').trim().toLowerCase();
  const key = `m:${auth.clientIp(req)}:${memberId}`;
  const ipKey = `ip:${auth.clientIp(req)}`; // stops guessing across every family member from one connection
  if (auth.tooManyAttempts(key) || auth.tooManyAttempts(ipKey, 25)) return bad(res, 'Demasiados intentos. Espera unos minutos y vuelve a probar.', 429);
  const m = db.prepare('SELECT * FROM members WHERE id = ?').get(memberId);
  if (!m || !auth.verifyPassword(password, m.password_hash)) {
    auth.recordFailure(key);
    auth.recordFailure(ipKey);
    return bad(res, 'Esa no es la contraseña. ¡Inténtalo otra vez!', 401);
  }
  auth.clearFailures(key);
  auth.setSession(req, res, { role: 'member', id: m.id, v: m.token_version });
  res.json({ member: memberPublic(m) });
});

app.post('/api/logout', (_req, res) => { auth.clearSession(res); res.json({ ok: true }); });

// Avatars are public (shown on the "¿Quién eres?" screen). Gift photos need a session.
app.use('/avatars', express.static(AVATAR_DIR, { maxAge: '30d', immutable: true }));
app.use('/uploads/gifts', (req, res, next) => (req.member || req.isAdmin ? next() : res.sendStatus(401)),
  express.static(GIFT_DIR, { maxAge: '30d', immutable: true }));

// ---------- family members ----------
const member = express.Router();
member.use(auth.requireMember);
member.use((_req, res, next) => (eventInfo().closed ? closedError(res) : next()));

member.get('/family', (req, res) => {
  const rows = db.prepare('SELECT * FROM members WHERE password_hash IS NOT NULL ORDER BY sort_order, id').all();
  const counts = db.prepare(`
    SELECT recipient_id,
           SUM(CASE WHEN withdrawn = 0 THEN 1 ELSE 0 END) AS total,
           SUM(CASE WHEN withdrawn = 0 AND claimed_by IS NULL THEN 1 ELSE 0 END) AS free,
           SUM(CASE WHEN claimed_by = ? OR id IN (SELECT gift_id FROM gift_helpers WHERE member_id = ?) THEN 1 ELSE 0 END) AS byMe,
           MAX(CASE WHEN withdrawn = 0 AND created_by IS NOT ? THEN created_at END) AS newest
    FROM gifts GROUP BY recipient_id`).all(req.member.id, req.member.id, req.member.id);
  const byId = new Map(counts.map(c => [c.recipient_id, c]));
  const myWishes = db.prepare('SELECT COUNT(*) AS n FROM gifts WHERE recipient_id = ? AND secret = 0 AND withdrawn = 0').get(req.member.id).n;
  res.json({
    me: { ...memberPublic(req.member), wishes: myWishes },
    others: rows.filter(r => r.id !== req.member.id).map(r => {
      const c = byId.get(r.id) || {};
      return { ...memberPublic(r), total: c.total || 0, free: c.free || 0, byMe: c.byMe || 0, newest: c.newest || null };
    }),
  });
});

member.get('/members/:id/gifts', (req, res) => {
  const recipient = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!recipient) return bad(res, 'No encuentro a esa persona.', 404);
  const forMe = recipient.id === req.member.id;
  const rows = forMe
    ? db.prepare('SELECT * FROM gifts WHERE recipient_id = ? AND secret = 0 AND withdrawn = 0 ORDER BY priority DESC, id DESC').all(recipient.id)
    : db.prepare('SELECT * FROM gifts WHERE recipient_id = ? ORDER BY withdrawn, priority DESC, id DESC').all(recipient.id);
  const nameOf = nameCache();
  res.json({ recipient: memberPublic(recipient), forMe, gifts: rows.map(g => giftView(g, req.member, nameOf)) });
});

member.get('/my-claims', (req, res) => {
  const rows = db.prepare(`SELECT * FROM gifts WHERE claimed_by = ?
    OR (claimed_by IS NOT NULL AND id IN (SELECT gift_id FROM gift_helpers WHERE member_id = ?)) ORDER BY recipient_id, id`)
    .all(req.member.id, req.member.id);
  const nameOf = nameCache();
  res.json(rows.map(g => ({ ...giftView(g, req.member, nameOf), recipientName: nameOf(g.recipient_id) })));
});

function readGiftFields(body) {
  return {
    title: cleanText(body.title, 140),
    notes: cleanText(body.notes, 1000),
    link: cleanLink(body.link),
    color: cleanText(body.color, 60),
    size: cleanText(body.size, 60),
    price: cleanPrice(body.price),
    priority: [1, 2, 3].includes(Number(body.priority)) ? Number(body.priority) : 2,
  };
}

async function attachRemoteImage(giftId, imageUrl) {
  if (!imageUrl) return;
  try {
    const { ext, body } = await downloadImage(imageUrl);
    const name = saveImage(GIFT_DIR, body, ext);
    db.prepare("UPDATE gifts SET image = ?, updated_at = datetime('now') WHERE id = ?").run(name, giftId);
  } catch (e) {
    console.warn('Could not download gift image:', e.message);
  }
}

member.post('/members/:id/gifts', async (req, res) => {
  const recipient = db.prepare('SELECT id FROM members WHERE id = ?').get(Number(req.params.id));
  if (!recipient) return bad(res, 'No encuentro a esa persona.', 404);
  const f = readGiftFields(req.body || {});
  if (!f.title) return bad(res, 'Ponle un nombre al regalo.');
  const secret = recipient.id === req.member.id ? 0 : 1;
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO gifts (recipient_id, created_by, title, notes, link, color, size, price, priority, secret)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(recipient.id, req.member.id, f.title, f.notes, f.link, f.color, f.size, f.price, f.priority, secret);
  await attachRemoteImage(lastInsertRowid, cleanLink(req.body?.imageUrl));
  res.status(201).json(giftView(loadGift(lastInsertRowid), req.member, nameCache()));
});

member.patch('/gifts/:id', async (req, res) => {
  const g = loadGift(req.params.id);
  if (!visibleTo(g, req.member)) return bad(res, 'Ese regalo ya no existe.', 404);
  if (g.created_by !== req.member.id) return bad(res, 'Solo quien añadió este regalo puede cambiarlo.', 403);
  const f = readGiftFields({ ...g, ...req.body });
  if (!f.title) return bad(res, 'Ponle un nombre al regalo.');
  db.prepare(`UPDATE gifts SET title=?, notes=?, link=?, color=?, size=?, price=?, priority=?, updated_at=datetime('now') WHERE id=?`)
    .run(f.title, f.notes, f.link, f.color, f.size, f.price, f.priority, g.id);
  if (req.body?.imageUrl) {
    const old = g.image;
    await attachRemoteImage(g.id, cleanLink(req.body.imageUrl));
    if (loadGift(g.id).image !== old) removeFile(GIFT_DIR, old);
  }
  res.json(giftView(loadGift(g.id), req.member, nameCache()));
});

member.put('/gifts/:id/image', rawImage, (req, res) => {
  const g = loadGift(req.params.id);
  if (!visibleTo(g, req.member)) return bad(res, 'Ese regalo ya no existe.', 404);
  if (g.created_by !== req.member.id) return bad(res, 'Solo quien añadió este regalo puede cambiar la foto.', 403);
  const ext = detectImage(req.body);
  if (!ext) return bad(res, 'Ese archivo no parece una imagen.');
  const name = saveImage(GIFT_DIR, req.body, ext);
  db.prepare("UPDATE gifts SET image = ?, updated_at = datetime('now') WHERE id = ?").run(name, g.id);
  removeFile(GIFT_DIR, g.image);
  res.json(giftView(loadGift(g.id), req.member, nameCache()));
});

member.delete('/gifts/:id', (req, res) => {
  const g = loadGift(req.params.id);
  if (!visibleTo(g, req.member)) return bad(res, 'Ese regalo ya no existe.', 404);
  const isCreator = g.created_by === req.member.id;
  const isClaimerOfWithdrawn = g.withdrawn && g.claimed_by === req.member.id;
  if (!isCreator && !isClaimerOfWithdrawn) return bad(res, 'Solo quien añadió este regalo puede borrarlo.', 403);
  // The recipient removing a wish someone already claimed: keep it for the buyer, flagged, so nobody is left hanging.
  if (g.recipient_id === req.member.id && g.claimed_by && !g.withdrawn) {
    db.prepare("UPDATE gifts SET withdrawn = 1, updated_at = datetime('now') WHERE id = ?").run(g.id);
  } else {
    db.prepare('DELETE FROM gifts WHERE id = ?').run(g.id);
    removeFile(GIFT_DIR, g.image);
  }
  res.json({ ok: true });
});

member.post('/gifts/:id/claim', (req, res) => {
  const g = loadGift(req.params.id);
  if (!visibleTo(g, req.member)) return bad(res, 'Ese regalo ya no existe.', 404);
  if (g.recipient_id === req.member.id) return bad(res, '¡No puedes regalarte a ti mismo! 😄', 403);
  if (g.withdrawn) return bad(res, 'Este regalo se ha quitado de la lista.', 409);
  const r = db.prepare("UPDATE gifts SET claimed_by = ?, status = 'reservado', updated_at = datetime('now') WHERE id = ? AND claimed_by IS NULL")
    .run(req.member.id, g.id);
  if (!r.changes) {
    const nameOf = nameCache();
    return bad(res, `Te han ganado: ${nameOf(loadGift(g.id).claimed_by)} ya se encarga de este.`, 409);
  }
  res.json(giftView(loadGift(g.id), req.member, nameCache()));
});

member.patch('/gifts/:id/claim', (req, res) => {
  const g = loadGift(req.params.id);
  if (!g || g.claimed_by !== req.member.id) return bad(res, 'Este regalo no lo tienes reservado tú.', 403);
  const status = String(req.body?.status || '');
  if (!STATUSES.includes(status)) return bad(res, 'Estado no válido.');
  db.prepare("UPDATE gifts SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, g.id);
  res.json(giftView(loadGift(g.id), req.member, nameCache()));
});

member.delete('/gifts/:id/claim', (req, res) => {
  const g = loadGift(req.params.id);
  if (!g || g.claimed_by !== req.member.id) return bad(res, 'Este regalo no lo tienes reservado tú.', 403);
  if (g.withdrawn) {
    db.prepare('DELETE FROM gifts WHERE id = ?').run(g.id);
    removeFile(GIFT_DIR, g.image);
    return res.json({ ok: true, deleted: true });
  }
  // If someone was chipping in, the first helper takes over the gift instead of it becoming free.
  const [next] = helpersOf(g.id);
  if (next) {
    db.prepare("UPDATE gifts SET claimed_by = ?, updated_at = datetime('now') WHERE id = ?").run(next, g.id);
    db.prepare('DELETE FROM gift_helpers WHERE gift_id = ? AND member_id = ?').run(g.id, next);
  } else {
    db.prepare("UPDATE gifts SET claimed_by = NULL, status = 'libre', updated_at = datetime('now') WHERE id = ?").run(g.id);
  }
  res.json(giftView(loadGift(g.id), req.member, nameCache()));
});

// "¡Me apunto a medias!": join someone else's claimed gift.
member.post('/gifts/:id/helpers', (req, res) => {
  const g = loadGift(req.params.id);
  if (!visibleTo(g, req.member) || g.recipient_id === req.member.id) return bad(res, 'Ese regalo ya no existe.', 404);
  if (!g.claimed_by) return bad(res, 'Nadie lo ha reservado todavía. ¡Resérvalo tú!', 409);
  if (g.claimed_by === req.member.id) return bad(res, 'Ya lo regalas tú.', 409);
  db.prepare('INSERT OR IGNORE INTO gift_helpers (gift_id, member_id) VALUES (?, ?)').run(g.id, req.member.id);
  res.json(giftView(loadGift(g.id), req.member, nameCache()));
});

member.delete('/gifts/:id/helpers', (req, res) => {
  const g = loadGift(req.params.id);
  if (!visibleTo(g, req.member)) return bad(res, 'Ese regalo ya no existe.', 404);
  db.prepare('DELETE FROM gift_helpers WHERE gift_id = ? AND member_id = ?').run(g.id, req.member.id);
  res.json(giftView(loadGift(g.id), req.member, nameCache()));
});

member.post('/preview', async (req, res) => {
  try {
    res.json(await linkPreview(String(req.body?.url || '')));
  } catch (e) {
    bad(res, e.message || 'No he podido leer esa página.');
  }
});

// ---------- admin ----------
const admin = express.Router();

admin.post('/login', (req, res) => {
  const key = `a:${auth.clientIp(req)}`;
  if (ADMIN_PASSWORD.length < 8) return bad(res, 'Falta configurar ADMIN_PASSWORD en el servidor.', 503);
  if (auth.tooManyAttempts(key)) return bad(res, 'Demasiados intentos. Espera unos minutos.', 429);
  if (!auth.safeEqualStrings(String(req.body?.password || ''), ADMIN_PASSWORD)) {
    auth.recordFailure(key);
    return bad(res, 'Contraseña incorrecta.', 401);
  }
  auth.clearFailures(key);
  auth.setSession(req, res, { role: 'admin', v: auth.adminVersion() });
  res.json({ ok: true });
});

admin.get('/me', (req, res) => res.json({ admin: req.isAdmin }));
admin.post('/logout', (_req, res) => { auth.clearSession(res); res.json({ ok: true }); });

admin.use(auth.requireAdmin);

function adminMember(m) {
  // No gift details or per-person counts on purpose: the admin is probably a family member too.
  return { ...memberPublic(m), hasPassword: !!m.password_hash, sortOrder: m.sort_order };
}

admin.get('/members', (_req, res) => {
  res.json(db.prepare('SELECT * FROM members ORDER BY sort_order, id').all().map(adminMember));
});

admin.post('/members', (req, res) => {
  const name = cleanText(req.body?.name, 40);
  if (!name) return bad(res, 'Escribe un nombre.');
  const emoji = cleanText(req.body?.emoji, 8) || '🎄';
  const color = cleanColor(req.body?.color, '#c0392b');
  const password = auth.generatePassword();
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM members').get().m;
  const { lastInsertRowid } = db.prepare('INSERT INTO members (name, emoji, color, password_hash, sort_order) VALUES (?, ?, ?, ?, ?)')
    .run(name, emoji, color, auth.hashPassword(password), max + 1);
  res.status(201).json({ member: adminMember(db.prepare('SELECT * FROM members WHERE id = ?').get(lastInsertRowid)), password });
});

admin.patch('/members/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 'No existe.', 404);
  const name = cleanText(req.body?.name ?? m.name, 40) || m.name;
  const emoji = cleanText(req.body?.emoji ?? m.emoji, 8) || m.emoji;
  const color = cleanColor(req.body?.color, m.color);
  db.prepare('UPDATE members SET name = ?, emoji = ?, color = ? WHERE id = ?').run(name, emoji, color, m.id);
  res.json(adminMember(db.prepare('SELECT * FROM members WHERE id = ?').get(m.id)));
});

admin.put('/members/:id/photo', rawImage, (req, res) => {
  const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 'No existe.', 404);
  const ext = detectImage(req.body);
  if (!ext) return bad(res, 'Ese archivo no parece una imagen.');
  const name = saveImage(AVATAR_DIR, req.body, ext);
  db.prepare('UPDATE members SET photo = ? WHERE id = ?').run(name, m.id);
  removeFile(AVATAR_DIR, m.photo);
  res.json(adminMember(db.prepare('SELECT * FROM members WHERE id = ?').get(m.id)));
});

admin.delete('/members/:id/photo', (req, res) => {
  const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 'No existe.', 404);
  db.prepare('UPDATE members SET photo = NULL WHERE id = ?').run(m.id);
  removeFile(AVATAR_DIR, m.photo);
  res.json(adminMember(db.prepare('SELECT * FROM members WHERE id = ?').get(m.id)));
});

admin.post('/members/:id/password', (req, res) => {
  const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 'No existe.', 404);
  const password = auth.generatePassword();
  // Bumping token_version logs this person out everywhere.
  db.prepare('UPDATE members SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(auth.hashPassword(password), m.id);
  res.json({ password });
});

admin.delete('/members/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!m) return bad(res, 'No existe.', 404);
  const images = db.prepare('SELECT image FROM gifts WHERE recipient_id = ? AND image IS NOT NULL').all(m.id);
  db.prepare('DELETE FROM members WHERE id = ?').run(m.id);
  images.forEach(i => removeFile(GIFT_DIR, i.image));
  removeFile(AVATAR_DIR, m.photo);
  res.json({ ok: true });
});

admin.post('/order', (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
  const stmt = db.prepare('UPDATE members SET sort_order = ? WHERE id = ?');
  ids.forEach((id, i) => stmt.run(i + 1, id));
  res.json({ ok: true });
});

admin.put('/settings', (req, res) => {
  const name = cleanText(req.body?.eventName, 40);
  const date = cleanText(req.body?.eventDate, 10);
  const family = cleanText(req.body?.familyName, 60);
  const close = cleanText(req.body?.closeDate, 10);
  if (name) setSetting('event_name', name);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) setSetting('event_date', date);
  if (family) setSetting('family_name', family);
  if (/^\d{4}-\d{2}-\d{2}$/.test(close)) setSetting('close_date', close);
  // A closing date before the celebration makes no sense: fall back to the default.
  const s = eventInfo();
  if (getSetting('close_date') && s.closeDate < s.eventDate) db.prepare("DELETE FROM settings WHERE key = 'close_date'").run();
  res.json(eventInfo());
});

// Open next year's season: move the celebration one year ahead and use its default closing date.
admin.post('/season/reopen', (_req, res) => {
  const { eventDate } = eventInfo();
  let next = eventDate;
  while (`${next.slice(0, 4)}-12-30` < today()) next = addYear(next);
  setSetting('event_date', next);
  db.prepare("DELETE FROM settings WHERE key = 'close_date'").run();
  res.json(eventInfo());
});

admin.get('/storage', (_req, res) => res.json(storageStatus(DATA_DIR)));

admin.get('/stats', (_req, res) => {
  const s = db.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN claimed_by IS NOT NULL THEN 1 ELSE 0 END) AS claimed,
      SUM(CASE WHEN status IN ('comprado','envuelto') THEN 1 ELSE 0 END) AS bought
    FROM gifts WHERE withdrawn = 0`).get();
  res.json({ total: s.total || 0, claimed: s.claimed || 0, bought: s.bought || 0 });
});

app.use('/api/admin', admin);
app.use('/api', member); // after admin, so admin routes never hit the member login check

app.use('/api', (_req, res) => bad(res, 'No encontrado.', 404));

// ---------- static front end ----------
const PUBLIC = path.join(__dirname, '..', 'public');
// Revalidate code on every load (cheap ETag check) so family members never run stale JS after an update.
app.use(express.static(PUBLIC, {
  index: false,
  setHeaders(res, file) {
    if (/\.(html|js|css|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=604800');
  },
}));

// index.html with absolute URLs filled in, so WhatsApp/Telegram link previews show the card image.
const INDEX_HTML = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
function sendIndex(req, res) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  const origin = `${proto}://${host}`.replace(/[^a-zA-Z0-9:/.\-\[\]]/g, '');
  const { familyName } = eventInfo();
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(INDEX_HTML.replaceAll('__ORIGIN__', origin)
    .replaceAll('__FAMILY__', familyName.replace(/[<>&"]/g, '')));
}
app.get('/admin', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(PUBLIC, 'admin', 'index.html')); });
app.get('*', sendIndex);

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') return bad(res, 'La imagen es demasiado grande (máx. 10 MB).', 413);
  console.error(err);
  bad(res, 'Algo ha fallado en el servidor.', 500);
});

const server = app.listen(PORT, () => {
  console.log(`🎄 Giftmas listening on http://localhost:${PORT}`);
  const storage = storageStatus(DATA_DIR);
  if (!storage.persistent) {
    console.warn(`⚠️  ${storage.dataDir} is not on a persistent volume (${storage.kind}). All data will be lost when the container is re-created.`);
    console.warn('   Mount a host folder or a named volume at /data, e.g. -v /path/on/host:/data');
  }
});

// `docker stop` sends SIGTERM: finish in-flight requests and close the database cleanly.
function shutdown(signal) {
  console.log(`${signal} received, closing…`);
  server.close(() => { try { db.close(); } catch { /* already closed */ } process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
