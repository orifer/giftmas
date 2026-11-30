// Giftmas front end: floating ornaments, presents that fly out of people, unwrapping modals.
import { burst, burstAt, confettiRain, trail, reduced } from './fx.js';

const $app = document.getElementById('app');
const $modalRoot = document.getElementById('modal-root');
const $toast = document.getElementById('toast');

const state = { me: null, settings: null, family: null, person: null, pollTimer: null, lastGiftsJson: '' };

// ---------- utilities ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Safe inside a double-quoted style="" attribute: no double quotes, and CSS-breaking chars percent-encoded.
const cssUrl = u => `url('${String(u).replace(/['"()\\\s<>]/g, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))}')`;
const sleep = ms => new Promise(r => setTimeout(r, reduced ? Math.min(ms, 60) : ms));
const rand = (a, b) => a + Math.random() * (b - a);
const euro = n => (n == null ? '' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: n % 1 ? 2 : 0 }).format(n));

function html(str) {
  const t = document.createElement('template');
  t.innerHTML = str.trim();
  return t.content.firstElementChild;
}

async function api(path, { method = 'GET', body, raw } = {}) {
  const opts = { method, headers: {} };
  if (raw) { opts.body = raw; opts.headers['content-type'] = raw.type || 'application/octet-stream'; }
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  let res;
  try { res = await fetch(path, opts); }
  catch { throw new Error('Sin conexión. Revisa internet y vuelve a intentarlo.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/login')) {
    state.me = null;
    stopPolling();
    closeModal(true);
    renderWho();
    throw new Error(data.error || 'Tienes que entrar primero.');
  }
  if (res.status === 423) { // the season just closed: show the giant gift
    stopPolling();
    closeModal(true);
    state.settings = { ...(state.settings || {}), closed: true };
    api('/api/settings').then(s => { state.settings = s; renderClosed(); }).catch(() => renderClosed());
    throw new Error(data.error || 'El taller está cerrado.');
  }
  if (!res.ok) throw new Error(data.error || 'Algo ha salido mal.');
  return data;
}

let toastTimer;
function toast(msg, isErr = false) {
  $toast.textContent = msg;
  $toast.classList.toggle('err', isErr);
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), 3200);
}

// Each floating thing gets its own rhythm, so the sky never looks synchronized.
// Seeded by a key so a card keeps the same motion when the list refreshes (no jumps).
function seeded(key) {
  let h = 2166136261;
  for (const ch of String(key)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
function floatVars(key = Math.random()) {
  const r = seeded(key), between = (a, b) => a + r() * (b - a);
  return `--dur:${between(5, 8).toFixed(2)}s;--delay:${(-between(0, 6)).toFixed(2)}s;--amp:${between(6, 16).toFixed(1)}px;--tilt:${between(2, 5).toFixed(1)}deg;--drift:${between(3, 9).toFixed(1)}px`;
}

// A guess at what the gift is, for presents without a photo.
const GIFT_EMOJI = [
  [/libro|novela|c[oó]mic|manga/i, '📚'], [/bufanda|guante|gorro/i, '🧣'], [/zapat|bota|deportiva/i, '👟'], [/taza|caf[eé]|t[eé]\b/i, '☕'],
  [/viaje|escapada|vuelo|hotel/i, '✈️'], [/juego|consola|play|switch|xbox|lego|puzzle/i, '🎮'], [/perfume|colonia/i, '🌸'],
  [/reloj/i, '⌚'], [/c[aá]mara|foto/i, '📷'], [/auricular|cascos|altavoz|m[uú]sica|vinilo|disco/i, '🎧'],
  [/camis|jersey|sudadera|pantal|ropa|chaqueta|abrigo|vestido|pijama/i, '👕'], [/chocolate|bomb[oó]n|dulce|turr[oó]n/i, '🍫'],
  [/vino|cava|cerveza|whisky|ginebra/i, '🍷'], [/planta|flor/i, '🪴'], [/bici/i, '🚲'], [/m[oó]vil|tel[eé]fono|tablet|port[aá]til|ordenador/i, '📱'],
  [/pelota|bal[oó]n|f[uú]tbol|raqueta|deporte|gimnasio|yoga/i, '⚽'], [/cocina|sart[eé]n|olla|robot/i, '🍳'], [/joya|collar|anillo|pendiente|pulsera/i, '💍'],
  [/entrada|concierto|teatro|cine/i, '🎟️'], [/peluche|mu[nñ]eco/i, '🧸'], [/maquillaje|crema|cosm[eé]tic/i, '💄'], [/manta|coj[ií]n|sof[aá]/i, '🛋️'],
];
const giftEmoji = title => GIFT_EMOJI.find(([re]) => re.test(title))?.[1] || '🎁';

// "¡Nuevo!" badges: remember when this device last opened each person's list.
const seenKey = id => `giftmas:seen:${state.me?.id}:${id}`;
function lastSeen(id) { try { return Number(localStorage.getItem(seenKey(id))) || 0; } catch { return 0; } }
function markSeen(id) { try { localStorage.setItem(seenKey(id), String(Date.now())); } catch { /* private mode */ } }
const createdMs = g => Date.parse(String(g.createdAt).replace(' ', 'T') + 'Z') || 0;

const BOW_SVG = `<svg class="bow" viewBox="0 0 64 36" aria-hidden="true"><path d="M32 22 C18 2 2 6 8 20 C11 28 24 26 32 22Z M32 22 C46 2 62 6 56 20 C53 28 40 26 32 22Z" fill="var(--ribbon)" stroke="rgba(0,0,0,.18)" stroke-width="1.5"/><path d="M29 22 L20 35 L26 34 L30 26Z M35 22 L44 35 L38 34 L34 26Z" fill="var(--ribbon)" stroke="rgba(0,0,0,.18)" stroke-width="1.2"/><circle cx="32" cy="22" r="6" fill="var(--ribbon)" stroke="rgba(0,0,0,.25)" stroke-width="1.5"/></svg>`;

function avatarHtml(m) {
  return m.photo ? `<img src="${esc(m.photo)}" alt="" loading="lazy">` : `<span aria-hidden="true">${esc(m.emoji)}</span>`;
}

const PAPERS = [
  ['#e0344f', '#b8213a', '#f6c453'], ['#1f8a5b', '#14603f', '#ffffff'], ['#2f5fd0', '#1f3f99', '#f6c453'],
  ['#f6c453', '#d99a1e', '#e0344f'], ['#8e44ad', '#6c2c8a', '#ffffff'], ['#dfe8f8', '#b9c9ea', '#e0344f'],
];
const paperVars = id => { const [a, b, r] = PAPERS[id % PAPERS.length]; return `--paper-a:${a};--paper-b:${b};--ribbon:${r}`; };

const STATUS = {
  libre: { label: 'Libre', icon: '🎁' },
  reservado: { label: 'Reservado', icon: '🔖' },
  comprado: { label: 'Comprado', icon: '🛒' },
  envuelto: { label: 'Envuelto', icon: '🎀' },
};
const PRIORITY = { 1: 'Me haría gracia', 2: 'Me encantaría', 3: '¡Lo quiero muchísimo!' };

// Animate an element from a point (in viewport coords) to where it currently sits.
function flyFrom(el, x, y, delay = 0) {
  const r = el.getBoundingClientRect();
  const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
  return el.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(.08) rotate(${rand(-180, 180)}deg)`, opacity: 0 },
    { opacity: 1, offset: 0.25 },
    { transform: 'translate(0,0) scale(1.08) rotate(0deg)', offset: 0.8 },
    { transform: 'none', opacity: 1 },
  ], { duration: reduced ? 1 : 900, delay: reduced ? 0 : delay, easing: 'cubic-bezier(.2, .9, .3, 1.15)', fill: 'backwards' }).finished;
}

// Clone an element at its spot and fly the clone to a target rect.
async function flyClone(src, targetRect, { duration = 750, spin = 0 } = {}) {
  const r = src.getBoundingClientRect();
  const clone = src.cloneNode(true);
  clone.classList.add('stage-clone');
  Object.assign(clone.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  document.body.appendChild(clone);
  src.style.visibility = 'hidden';
  const scale = targetRect.width / r.width;
  const dx = targetRect.left + targetRect.width / 2 - (r.left + r.width / 2);
  const dy = targetRect.top + targetRect.height / 2 - (r.top + r.height / 2);
  trail(clone, duration);
  await clone.animate([
    { transform: 'none' },
    { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 60}px) scale(${(1 + scale) / 2 * 1.15}) rotate(${spin / 2}deg)`, offset: 0.55 },
    { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(${spin}deg)` },
  ], { duration: reduced ? 1 : duration, easing: 'cubic-bezier(.5, 0, .2, 1)', fill: 'forwards' }).finished;
  return clone;
}

function blowAwayOthers(container, chosen) {
  container.querySelectorAll('.slot').forEach(slot => {
    if (slot.contains(chosen)) return;
    const r = slot.getBoundingClientRect();
    const away = r.left + r.width / 2 < innerWidth / 2 ? -1 : 1;
    slot.style.setProperty('--bx', `${away * rand(40, 70)}vw`);
    slot.style.setProperty('--by', `${-rand(60, 110)}vh`);
    slot.style.setProperty('--br', `${away * rand(30, 120)}deg`);
    slot.style.animationDelay = `${rand(0, 0.15)}s`;
    slot.classList.add('blow-away');
  });
}

// ---------- routing ----------
// Hash routes so the phone's back button works: '' home, '#p12' person, '#yo' my wishlist.
let routeOpts = null;
function go(hash, opts = null) {
  routeOpts = opts;
  if (location.hash === hash || (hash === '' && !location.hash)) route();
  else location.hash = hash;
}
addEventListener('hashchange', () => route());

async function route() {
  const opts = routeOpts; routeOpts = null;
  closeModal(true);
  if (state.settings?.closed) return renderClosed();
  if (!state.me) return renderWho();
  const m = location.hash.match(/^#p(\d+)$/);
  if (m) return renderPerson(Number(m[1]), opts);
  if (location.hash === '#yo') return renderPerson(state.me.id, opts);
  return renderHome(opts);
}

// ---------- screen: season closed ----------
const CLOSED_TEASES = [
  '¡Ni se te ocurra! 😄', 'Todavía no… 🤫', 'Santa está de vacaciones 🏖️', 'Los elfos están durmiendo 😴',
  'Este regalo se abre la próxima Navidad', '¡Sin trampas! 👀', 'Shh… vuelve en noviembre', 'Ho, ho… ¡no! 🎅',
];
let teaseIdx = 0;

function renderClosed() {
  stopPolling();
  const { nextEventDate, eventName, familyName } = state.settings;
  const [y, mo, d] = nextEventDate.split('-').map(Number);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(y, mo - 1, d) - today) / 864e5);
  const screen = html(`
    <section class="screen closed-season">
      <h1 class="title">¡Hasta el año que viene!</h1>
      <p class="subtitle">El taller de Santa de ${esc(familyName)} ha cerrado. Gracias por tantas ideas, regalos y secretos bien guardados 🤫</p>
      <div class="floater mega-wrap" style="${floatVars('mega')};--amp:18px;--tilt:3deg">
        <button class="mega-gift" aria-label="Regalo gigante cerrado hasta ${esc(eventName)} ${y}">
          ${BOW_SVG}
          <span class="mega-lid"></span>
          <span class="mega-box">
            <span class="mega-tag"><span>No abrir hasta</span><b>${esc(eventName)} ${y}</b></span>
          </span>
        </button>
      </div>
      <p class="tease" aria-live="polite"></p>
      <div class="countdown"><span class="bell">⏳</span><span>Faltan <span class="num">${days}</span> días para ${esc(eventName)} ${y}</span></div>
    </section>`);
  const gift = screen.querySelector('.mega-gift');
  const tease = screen.querySelector('.tease');
  gift.addEventListener('click', () => {
    gift.classList.remove('jiggle'); void gift.offsetWidth; gift.classList.add('jiggle');
    burstAt(gift.querySelector('.mega-lid'), { kind: 'sparkle', count: 30 });
    tease.textContent = CLOSED_TEASES[teaseIdx++ % CLOSED_TEASES.length];
    tease.classList.remove('pop'); void tease.offsetWidth; tease.classList.add('pop');
  });
  $app.replaceChildren(screen);
}

// ---------- screen: ¿Quién eres? ----------
async function renderWho() {
  stopPolling();
  $app.innerHTML = '<div class="loading"><span>❄️</span></div>';
  let members = [];
  try {
    [members, state.settings] = await Promise.all([api('/api/members/public'), api('/api/settings')]);
  } catch (e) { return toast(e.message, true); }

  const screen = html(`
    <section class="screen who">
      <h1 class="title"><span class="wobble">¿Quién</span> eres?</h1>
      <p class="subtitle">Toca tu adorno para entrar en el taller de regalos de ${esc(state.settings.familyName)}.</p>
      <div class="field"></div>
    </section>`);
  const field = screen.querySelector('.field');
  if (!members.length) {
    field.append(html(`<p class="empty-note">Todavía no hay nadie en la familia. El administrador puede añadiros desde <b>/admin</b>.</p>`));
  }
  members.forEach((m, i) => {
    const slot = html(`
      <div class="slot pop-in" style="--in:${(i * 0.09).toFixed(2)}s">
        <div class="floater" style="${floatVars(`who${m.id}`)}"><div class="swing">
          <button class="ornament" style="--ring:${esc(m.color)}" aria-label="Soy ${esc(m.name)}">
            <span class="cap"></span>
            <span class="ball"><span class="avatar">${avatarHtml(m)}</span></span>
            <span class="name">${esc(m.name)}</span>
          </button>
        </div></div>
      </div>`);
    slot.querySelector('button').addEventListener('click', e => chooseMember(e.currentTarget, m, screen));
    field.append(slot);
  });
  $app.replaceChildren(screen);
}

async function chooseMember(btn, m, screen) {
  if (screen.dataset.busy) return;
  screen.dataset.busy = '1';
  burstAt(btn.querySelector('.ball'), { kind: 'sparkle' });
  blowAwayOthers(screen, btn);
  screen.querySelector('.title').classList.add('blow-away');
  screen.querySelector('.subtitle').classList.add('blow-away');

  const ball = btn.querySelector('.ball');
  const target = { width: Math.min(190, innerWidth * 0.48) };
  target.height = target.width;
  target.left = innerWidth / 2 - target.width / 2;
  target.top = Math.max(40, innerHeight * 0.14);
  const clone = await flyClone(ball, target, { spin: 360 });

  const stage = html(`
    <section class="screen login-stage">
      <div class="spot"></div>
      <form class="tag-card" autocomplete="on">
        <h2>¡Hola, ${esc(m.name)}!</h2>
        <p>Escribe tu contraseña secreta</p>
        <input type="text" name="username" value="${esc(m.name)}" autocomplete="username" hidden>
        <span class="pw-wrap"><input id="pw" name="password" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" placeholder="reno-turron-42" required><button type="button" class="eye" aria-label="Mostrar contraseña">👀</button></span>
        <div class="error" aria-live="assertive"></div>
        <button class="btn" type="submit">Entrar 🔑</button>
      </form>
      <button class="link-btn" type="button">No soy ${esc(m.name)}</button>
    </section>`);
  $app.replaceChildren(stage);
  // Swap the flying clone for a real ornament in the spot
  const spot = stage.querySelector('.spot');
  const real = html(`<div class="floater" style="${floatVars()}"><div class="swing" style="display:grid;place-items:center">
      <span class="ornament" style="--ring:${esc(m.color)};padding-top:34px;cursor:default"><span class="cap"></span>
      <span class="ball" style="width:${target.width}px"><span class="avatar">${avatarHtml(m)}</span></span></span></div></div>`);
  spot.append(real);
  // glide the clone onto the real ornament, then swap them seamlessly
  const realBall = real.querySelector('.ball');
  realBall.style.visibility = 'hidden';
  const sr = realBall.getBoundingClientRect();
  const cr = clone.getBoundingClientRect();
  await clone.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${sr.left + sr.width / 2 - (cr.left + cr.width / 2)}px, ${sr.top + sr.height / 2 - (cr.top + cr.height / 2)}px)` }],
    { duration: reduced ? 1 : 260, easing: 'ease-out', fill: 'forwards', composite: 'add' }).finished.catch(() => {});
  realBall.style.visibility = '';
  clone.remove();
  burst(sr.left + sr.width / 2, sr.top + sr.height / 2, { kind: 'snow', count: 14 });

  const form = stage.querySelector('form');
  const pw = stage.querySelector('#pw');
  setTimeout(() => pw.focus(), 350);
  stage.querySelector('.eye').addEventListener('click', e => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    e.currentTarget.textContent = show ? '🙈' : '👀';
    e.currentTarget.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    pw.focus();
  });
  stage.querySelector('.link-btn').addEventListener('click', () => renderWho());
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btnSubmit = form.querySelector('button');
    btnSubmit.disabled = true;
    try {
      const { member } = await api('/api/login', { method: 'POST', body: { memberId: m.id, password: pw.value } });
      state.me = member;
      const ballEl = real.querySelector('.ball');
      ballEl.animate([{ transform: 'rotateY(0) scale(1)' }, { transform: 'rotateY(720deg) scale(1.25)' }, { transform: 'rotateY(1080deg) scale(0)' }],
        { duration: reduced ? 1 : 1200, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' });
      form.classList.add('blow-away');
      confettiRain(1.6);
      const hello = html(`<div class="hello">¡Hola,<br>${esc(member.name)}!<small>Te damos la bienvenida al taller ✨</small></div>`);
      document.body.append(hello);
      await sleep(1500);
      hello.remove();
      go(location.hash === '#yo' || /^#p\d+$/.test(location.hash) ? location.hash : '', { entrance: true });
    } catch (err) {
      btnSubmit.disabled = false;
      form.querySelector('.error').textContent = err.message;
      form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
      burstAt(pw, { kind: 'snow' });
      pw.select();
    }
  });
}

// ---------- screen: home ----------
function countdownHtml() {
  const { eventDate, eventName } = state.settings;
  const [y, mo, d] = eventDate.split('-').map(Number);
  const target = new Date(y, mo - 1, d);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((target - today) / 864e5);
  if (days > 1) return `<div class="countdown"><span class="bell">🔔</span><span>Faltan <span class="num">${days}</span> días para ${esc(eventName)}</span></div>`;
  if (days === 1) return `<div class="countdown"><span class="bell">🔔</span><span>¡Mañana es ${esc(eventName)}! ¿Todo envuelto?</span></div>`;
  if (days === 0) return `<div class="countdown"><span class="bell">🎉</span><span>¡Hoy es ${esc(eventName)}!</span></div>`;
  return `<div class="countdown"><span class="bell">✨</span><span>¡Felices fiestas!</span></div>`;
}

function topbar({ back = false } = {}) {
  const me = state.me;
  return `
    <header class="topbar">
      ${back
        ? `<button class="pill-btn" data-act="back">← Volver</button>`
        : `<div class="who"><span class="avatar mini" style="--ring:${esc(me.color)}">${avatarHtml(me)}</span><strong>Hola, ${esc(me.name)}</strong></div>`}
      <div class="row" style="flex:none;gap:8px">
        <button class="pill-btn" data-act="claims">🛍️ <span>Mis compras</span></button>
        ${back ? '' : '<button class="pill-btn" data-act="logout" aria-label="Salir">🚪</button>'}
      </div>
    </header>`;
}

function wireTopbar(root) {
  root.querySelector('[data-act="claims"]')?.addEventListener('click', openMyClaims);
  root.querySelector('[data-act="logout"]')?.addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    state.me = null;
    history.replaceState(null, '', location.pathname);
    renderWho();
  });
}

async function renderHome(opts = {}) {
  stopPolling();
  try {
    [state.family, state.settings] = await Promise.all([api('/api/family'), api('/api/settings')]);
  } catch (e) { return toast(e.message, true); }
  const { me, others } = state.family;
  state.me = { ...state.me, ...me };

  const screen = html(`
    <section class="screen home">
      ${topbar()}
      ${countdownHtml()}
      <h1 class="title" style="font-size:clamp(2rem,7.5vw,3.4rem)">¿A quién le buscamos <span class="wobble">regalo</span>?</h1>
      <div class="field"></div>
    </section>`);
  wireTopbar(screen);
  const field = screen.querySelector('.field');

  const cards = others.map(o => ({
    key: `p${o.id}`, ring: o.color, avatar: avatarHtml(o), name: o.name, label: `Ver regalos para ${o.name}`,
    chips: [
      o.total ? `<span class="chip">${o.total} ${o.total === 1 ? 'idea' : 'ideas'}</span>` : '<span class="chip none">sin ideas aún</span>',
      o.free ? `<span class="chip free">${o.free} ${o.free === 1 ? 'libre' : 'libres'}</span>` : '',
      o.newest && createdMs({ createdAt: o.newest }) > lastSeen(o.id) && lastSeen(o.id) ? '<span class="chip new">✨ novedades</span>' : '',
      o.byMe ? `<span class="chip mine">tú regalas ${o.byMe}</span>` : '',
    ].join(''),
    newest: o.newest,
  }));
  cards.push({
    key: 'yo', ring: '#1f8a5b', special: true, avatar: '<span aria-hidden="true">📜</span>', name: 'Mi carta',
    label: 'Mi lista de deseos', chips: `<span class="chip">${me.wishes} ${me.wishes === 1 ? 'deseo' : 'deseos'}</span>`,
  });

  if (!others.length) field.append(html('<p class="empty-note">Aún no hay más gente en la familia. ¡Pídele al administrador que les añada!</p>'));

  cards.forEach((c, i) => {
    const slot = html(`
      <div class="slot ${opts?.entrance !== false ? 'pop-in' : ''}" style="--in:${(i * 0.08).toFixed(2)}s">
        <div class="floater" style="${floatVars(c.key)}"><div class="swing">
          <button class="ornament ${c.special ? 'special' : ''}" style="--ring:${esc(c.ring)}" aria-label="${esc(c.label)}">
            <span class="cap"></span>
            <span class="ball"><span class="avatar">${c.avatar}</span></span>
            <span class="name">${esc(c.name)}</span>
            <span class="chips">${c.chips}</span>
          </button>
        </div></div>
      </div>`);
    slot.querySelector('button').addEventListener('click', e => openPersonFrom(e.currentTarget, c.key, screen));
    field.append(slot);
  });
  $app.replaceChildren(screen);
}

async function openPersonFrom(btn, key, screen) {
  if (screen.dataset.busy) return;
  screen.dataset.busy = '1';
  const ball = btn.querySelector('.ball');
  burstAt(ball, { kind: 'sparkle' });
  blowAwayOthers(screen, btn);
  screen.querySelectorAll('.title, .countdown, .topbar').forEach(el => el.classList.add('blow-away'));
  const size = 96;
  const clone = await flyClone(ball, { left: innerWidth / 2 - size / 2, top: 70 + (parseFloat(getComputedStyle($app).paddingTop) || 0) - 10, width: size, height: size }, { spin: -360, duration: 700 });
  go(`#${key}`, { clone });
}

// ---------- screen: a person's presents ----------
async function renderPerson(id, opts = {}) {
  stopPolling();
  let data;
  try {
    if (!state.settings) state.settings = await api('/api/settings');
    data = await api(`/api/members/${id}/gifts`);
  } catch (e) { opts?.clone?.remove(); toast(e.message, true); return go(''); }
  state.person = { ...data, seenBefore: lastSeen(id) };
  state.lastGiftsJson = JSON.stringify(data.gifts);
  markSeen(id);
  const r = data.recipient;
  const forMe = data.forMe;

  const screen = html(`
    <section class="screen person">
      ${topbar({ back: true })}
      <div class="person-head" style="--ring:${esc(r.color)}">
        <div class="ball-sm"><span class="avatar" style="--ring:${esc(r.color)}">${avatarHtml(r)}</span></div>
        <h1>${forMe ? 'Mi carta de deseos' : `Regalos para ${esc(r.name)}`}</h1>
        <p class="sub">${forMe
          ? 'Apunta lo que te haría ilusión. Nunca sabrás quién lo regala… ni si alguien lo ha reservado 😉'
          : `Elige un regalo y resérvalo. ${esc(r.name)} no verá nada de esto.`}</p>
        ${forMe ? '' : `<div class="secret-banner">🤫 <span>Si añades una idea aquí, será una sorpresa: ${esc(r.name)} no la verá nunca.</span></div>`}
      </div>
      <div class="field presents"></div>
    </section>`);
  wireTopbar(screen);
  screen.querySelector('[data-act="back"]').addEventListener('click', () => leavePerson(screen));
  $app.replaceChildren(screen);
  window.scrollTo({ top: 0 });

  // land the flying ornament on the header, then shoot presents out of it
  const head = screen.querySelector('.ball-sm');
  const hr = head.getBoundingClientRect();
  if (opts?.clone) {
    head.style.visibility = 'hidden';
    const c = opts.clone;
    const cr = c.getBoundingClientRect();
    await c.animate([{ transform: getComputedStyle(c).transform }, {
      transform: `translate(${hr.left - cr.left}px, ${hr.top - cr.top}px)`,
    }], { duration: reduced ? 1 : 280, easing: 'ease-out', fill: 'forwards', composite: 'add' }).finished.catch(() => {});
    c.remove();
    head.style.visibility = '';
    burstAt(head, { kind: 'sparkle', count: 50 });
  } else {
    head.animate([{ transform: 'scale(0) rotate(-90deg)' }, { transform: 'none' }], { duration: reduced ? 1 : 600, easing: 'cubic-bezier(.2,1.5,.4,1)' });
  }
  head.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: reduced ? 1 : 500, delay: 80 });
  renderPresents(screen, { fly: true });
  startPolling(screen, id);
}

function statusOf(g) {
  if (g.withdrawn) return { cls: 's-withdrawn', text: 'Quitado de su carta', icon: '⚠️' };
  if (g.claimedByMe) return { cls: 's-mine', text: g.helpers.length ? `Tú + ${g.helpers.length} · ${STATUS[g.status].label}` : `Tú · ${STATUS[g.status].label}`, icon: STATUS[g.status].icon };
  if (g.helpingMe) return { cls: 's-mine', text: `A medias con ${g.claimedBy.name}`, icon: '🤝' };
  if (g.claimedBy) return { cls: 's-taken', text: g.helpers.length ? `${g.claimedBy.name} + ${g.helpers.length}` : g.claimedBy.name, icon: '🔒' };
  return { cls: 's-free', text: 'Libre', icon: '✨' };
}

function presentHtml(g, forMe, isNew) {
  const st = forMe ? null : statusOf(g);
  const stars = '★'.repeat(g.priority) + '☆'.repeat(3 - g.priority);
  return `
    <button class="present ${st?.cls || ''} ${g.secret ? 'secret' : ''}" style="${paperVars(g.id)}" aria-label="${esc(g.title)}${st ? `: ${esc(st.text)}` : ''}">
      ${BOW_SVG}
      <span class="lid"></span>
      ${isNew ? '<span class="new-badge">¡Nuevo!</span>' : ''}
      <span class="box">
        <span class="photo ${g.image ? '' : 'empty'}" style="${g.image ? `background-image:${cssUrl(g.image)}` : ''}">${g.image ? '' : `<span class="guess">${giftEmoji(g.title)}</span>`}
          ${st ? `<span class="status"><span aria-hidden="true">${st.icon}</span> ${esc(st.text)}</span>` : ''}
        </span>
        <span class="info">
          <span class="t">${esc(g.title)}</span>
          <span class="meta"><span class="price">${esc(euro(g.price))}</span>${g.secret ? '<span class="tag-secret">🤫 secreto</span>' : `<span class="stars" aria-label="Ganas: ${g.priority} de 3">${stars}</span>`}</span>
        </span>
      </span>
    </button>`;
}

function renderPresents(screen, { fly = false, highlightId = null } = {}) {
  const { gifts, forMe, recipient } = state.person;
  const field = screen.querySelector('.presents');
  field.replaceChildren();
  const origin = screen.querySelector('.ball-sm').getBoundingClientRect();
  const ox = origin.left + origin.width / 2, oy = origin.top + origin.height / 2;
  const seen = state.person.seenBefore;

  const items = [...gifts.map(g => ({ g })), { add: true }];
  items.forEach((it, i) => {
    const isNew = !!(it.g && seen && !it.g.mine && createdMs(it.g) > seen);
    const slot = html(`<div class="slot"><div class="floater" style="${floatVars(it.add ? 'add' : `g${it.g.id}`)}"><div class="swing">${it.add
      ? `<button class="present add" aria-label="${forMe ? 'Pedir un deseo' : `Añadir idea para ${esc(recipient.name)}`}">${BOW_SVG}<span class="lid"></span><span class="box"><span class="plus">+</span><span class="lbl">${forMe ? 'Pedir un deseo' : `Añadir idea para ${esc(recipient.name)}`}</span></span></button>`
      : presentHtml(it.g, forMe, isNew)}</div></div></div>`);
    slot.querySelector('button').addEventListener('click', e => {
      burstAt(e.currentTarget, { kind: 'sparkle', count: 20 });
      it.add ? openGiftForm() : openGift(it.g.id, e.currentTarget);
    });
    field.append(slot);
    if (fly) flyFrom(slot, ox, oy, 200 + i * 110);
    if (highlightId && it.g?.id === highlightId) {
      flyFrom(slot, innerWidth / 2, innerHeight / 2, 50).then(() => burstAt(slot, { kind: 'confetti', count: 50 }));
    }
  });
  if (!gifts.length) {
    field.prepend(html(`<div class="empty-note">
      <span class="empty-art" aria-hidden="true">${forMe ? '📜' : '🦌'}</span>
      ${forMe
        ? '<b>Tu carta está en blanco.</b> ¿Qué te gustaría encontrar bajo el árbol? Cuanto más concreto, mejor: talla, color, enlace…'
        : `<b>Nadie ha propuesto nada para ${esc(recipient.name)} todavía.</b> ¡Sé el primero en tener una idea genial!`}</div>`));
  } else if (!forMe) {
    const free = gifts.filter(g => !g.claimedBy && !g.withdrawn).length;
    const mine = gifts.filter(g => g.claimedByMe || g.helpingMe).length;
    field.prepend(html(`<p class="tally">${free ? `<b>${free}</b> ${free === 1 ? 'regalo libre' : 'regalos libres'}` : '¡Todo reservado!'}${mine ? ` · tú te encargas de <b>${mine}</b>` : ''}</p>`));
  }
}

async function leavePerson(screen) {
  stopPolling();
  const head = screen.querySelector('.ball-sm').getBoundingClientRect();
  const hx = head.left + head.width / 2, hy = head.top + head.height / 2;
  screen.querySelectorAll('.presents .slot').forEach((slot, i) => {
    const r = slot.getBoundingClientRect();
    slot.style.setProperty('--sx', `${hx - (r.left + r.width / 2)}px`);
    slot.style.setProperty('--sy', `${hy - (r.top + r.height / 2)}px`);
    slot.style.animationDelay = `${i * 0.04}s`;
    slot.classList.add('sucked');
  });
  await sleep(450);
  burst(hx, hy, { kind: 'sparkle' });
  screen.querySelector('.person-head').classList.add('blow-away');
  await sleep(250);
  go('', { entrance: true });
}

function stopPolling() { clearInterval(state.pollTimer); state.pollTimer = null; }
function startPolling(screen, id) {
  state.pollTimer = setInterval(async () => {
    if (document.hidden || $modalRoot.childElementCount) return;
    try {
      const data = await api(`/api/members/${id}/gifts`);
      const json = JSON.stringify(data.gifts);
      if (json !== state.lastGiftsJson && screen.isConnected) {
        state.person = { ...data, seenBefore: state.person?.seenBefore }; state.lastGiftsJson = json;
        renderPresents(screen);
      }
    } catch { /* ignore */ }
  }, 15000);
}

async function refreshPerson({ highlightId } = {}) {
  const screen = $app.querySelector('.person');
  if (!screen || !state.person) return;
  const data = await api(`/api/members/${state.person.recipient.id}/gifts`);
  state.person = { ...data, seenBefore: state.person.seenBefore }; state.lastGiftsJson = JSON.stringify(data.gifts);
  renderPresents(screen, { highlightId });
}

// ---------- modals ----------
function openModal(content, { onClose } = {}) {
  closeModal(true);
  const back = html(`<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true"><button class="close" aria-label="Cerrar">✕</button></div></div>`);
  const modal = back.querySelector('.modal');
  modal.append(content);
  back.addEventListener('click', e => { if (e.target === back) closeModal(); });
  modal.querySelector('.close').addEventListener('click', () => closeModal());
  back._onClose = onClose;
  back._returnFocus = document.activeElement;
  $modalRoot.append(back);
  document.body.style.overflow = 'hidden';
  // keep keyboard focus inside the dialog
  back.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const f = [...modal.querySelectorAll('button, a[href], input, textarea, select')].filter(el => !el.disabled && el.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  });
  requestAnimationFrame(() => modal.querySelector('.close').focus({ preventScroll: true }));
  return modal;
}

function closeModal(instant = false) {
  const back = $modalRoot.firstElementChild;
  if (!back) return;
  document.body.style.overflow = '';
  back._onClose?.();
  if (back._returnFocus?.isConnected) back._returnFocus.focus({ preventScroll: true });
  if (instant || reduced) return back.remove();
  back.classList.add('closing');
  back.querySelector('.modal').classList.add('closing');
  setTimeout(() => back.remove(), 280);
}
addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.me && $app.querySelector('.person') && !$modalRoot.childElementCount) refreshPerson().catch(() => {});
});

function findGift(id) { return state.person?.gifts.find(g => g.id === id); }

function openGift(id, fromEl, { justClaimed = false } = {}) {
  const g = findGift(id);
  if (!g) return;
  const forMe = state.person.forMe;
  const r = state.person.recipient;

  let stamp = '';
  if (!forMe) {
    if (g.withdrawn) stamp = '<span class="stamp withdrawn">Quitado</span>';
    else if (g.claimedByMe) stamp = `<span class="stamp mine ${justClaimed ? 'slam' : ''}">¡Es tuyo!</span>`;
    else if (g.helpingMe) stamp = `<span class="stamp mine ${justClaimed ? 'slam' : ''}">¡A medias!</span>`;
    else if (g.claimedBy) stamp = `<span class="stamp taken">Reservado</span>`;
  }

  const details = [
    g.price != null ? `<span class="detail"><b>Precio</b>${esc(euro(g.price))}</span>` : '',
    g.size ? `<span class="detail"><b>Talla</b>${esc(g.size)}</span>` : '',
    g.color ? `<span class="detail"><b>Color</b>${esc(g.color)}</span>` : '',
    !g.secret ? `<span class="detail"><b>Ganas</b>${'★'.repeat(g.priority)} ${esc(PRIORITY[g.priority])}</span>` : '',
  ].join('');

  let byline = '';
  if (!forMe) {
    byline = g.secret
      ? `🤫 Idea secreta de ${esc(g.mine ? 'ti' : g.createdBy)}. ${esc(r.name)} no la ve.`
      : `📜 Está en la carta de ${esc(r.name)}.`;
  }

  const content = html(`<div>
    <div class="unwrap" style="${paperVars(g.id)}">
      <div class="photo-big ${g.image ? '' : 'empty'}" style="${g.image ? `background-image:${cssUrl(g.image)}` : ''}">${g.image ? '' : `<span class="guess">${giftEmoji(g.title)}</span>`}</div>
      ${justClaimed ? '' : '<div class="wrap-l"></div><div class="wrap-r"></div>'}
      ${stamp}
    </div>
    <h2>${esc(g.title)}</h2>
    ${byline ? `<p class="byline">${byline}</p>` : ''}
    ${details ? `<div class="details">${details}</div>` : ''}
    ${g.notes ? `<p class="notes">${esc(g.notes)}</p>` : ''}
    ${g.link ? `<a class="shop-link" href="${esc(g.link)}" target="_blank" rel="noopener noreferrer">🔗 Ver dónde comprarlo ↗</a>` : ''}
    <div class="actions"></div>
  </div>`);
  const actions = content.querySelector('.actions');

  if (forMe) {
    actions.append(html('<p class="byline" style="text-align:center;margin:0">Nadie te dirá si alguien lo ha reservado. ¡Así es la magia! ✨</p>'));
  } else if (g.withdrawn) {
    actions.append(html(`<p class="byline" style="margin:0">${esc(r.name)} lo ha quitado de su carta, pero tú lo tenías reservado. ¿Qué hacemos?</p>`));
    const row = html('<div class="row"><button class="btn green small" data-a="keep">Lo regalo igualmente</button><button class="btn ghost small" data-a="drop">Soltar y borrar</button></div>');
    row.querySelector('[data-a="keep"]').addEventListener('click', () => closeModal());
    row.querySelector('[data-a="drop"]').addEventListener('click', () => unclaim(g));
    actions.append(row);
  } else if (g.claimedByMe) {
    actions.append(stepperEl(g));
    if (g.helpers.length) actions.append(teamEl(g));
    const rel = html(`<button class="btn ghost">${g.helpers.length ? `Ya no lo organizo yo (pasa a ${esc(g.helpers[0].name)})` : 'Ya no lo regalo yo'}</button>`);
    rel.addEventListener('click', () => unclaim(g));
    actions.append(rel);
  } else if (g.helpingMe) {
    actions.append(teamEl(g));
    const leave = html('<button class="btn ghost">Ya no me apunto</button>');
    leave.addEventListener('click', () => toggleHelp(g, false, leave));
    actions.append(leave);
  } else if (g.claimedBy) {
    actions.append(html(`<p class="byline" style="text-align:center;margin:0">🎁 Ya se encarga <b>${esc(g.claimedBy.name)}</b>${g.helpers.length ? ` con ${esc(g.helpers.map(h => h.name).join(', '))}` : ''} (${esc(STATUS[g.status].label.toLowerCase())}).</p>`));
    const join = html('<button class="btn green">🤝 ¡Me apunto a medias!</button>');
    join.addEventListener('click', () => toggleHelp(g, true, join));
    actions.append(join);
  } else {
    const claimBtn = html('<button class="btn gold">🎅 ¡Yo lo regalo!</button>');
    claimBtn.addEventListener('click', () => claim(g, claimBtn));
    actions.append(claimBtn);
  }

  if (g.mine) {
    const row = html('<div class="row"><button class="btn ghost small" data-a="edit">✏️ Editar</button><button class="btn ghost small" data-a="del">🗑️ Borrar</button></div>');
    row.querySelector('[data-a="edit"]').addEventListener('click', () => openGiftForm(g));
    row.querySelector('[data-a="del"]').addEventListener('click', e => confirmDelete(g, e.currentTarget));
    actions.append(row);
  }

  openModal(content);
  if (justClaimed) {
    const st = content.querySelector('.stamp');
    if (st) setTimeout(() => burstAt(st, { kind: 'confetti', count: 60 }), 200);
  }
}

// Who is in on this gift, and what each would pay if split evenly.
function teamEl(g) {
  const team = [g.claimedBy, ...g.helpers].filter(Boolean);
  const names = team.map(p => p.name);
  const people = team.map(p => (p.id === state.me.id ? 'Tú' : p.name));
  const share = g.price != null ? euro(Math.round((g.price / names.length) * 100) / 100) : null;
  return html(`<div class="team">
    <div class="team-faces">${team.map(p => `<span class="face" title="${esc(p.name)}">${esc(p.name.slice(0, 1).toUpperCase())}</span>`).join('')}</div>
    <p><b>${esc(people.join(' + '))}</b>${share ? `<br>A partes iguales tocáis a <b>${esc(share)}</b> cada uno` : ''}</p>
  </div>`);
}

async function toggleHelp(g, join, btn) {
  btn.disabled = true;
  try {
    await api(`/api/gifts/${g.id}/helpers`, { method: join ? 'POST' : 'DELETE' });
    if (join) { burstAt(btn, { kind: 'confetti' }); toast(`¡Hecho! Lo regaláis a medias con ${g.claimedBy.name} 🤝`); }
    else toast('Ya no te apuntas a este regalo.');
    await refreshPerson();
    openGift(g.id, null, { justClaimed: join });
  } catch (e) { toast(e.message, true); btn.disabled = false; }
}

function stepperEl(g) {
  const order = ['reservado', 'comprado', 'envuelto'];
  const idx = order.indexOf(g.status);
  const el = html(`<div><div class="stepper">
    <span class="bar" style="width:${idx * 38}%"></span>
    ${order.map((s, i) => `<button class="step ${i <= idx ? 'on' : ''} ${i === idx ? 'current' : ''}" data-s="${s}"><span class="dot">${STATUS[s].icon}</span><span>${STATUS[s].label}</span></button>`).join('')}
  </div></div>`);
  el.querySelectorAll('.step').forEach(b => b.addEventListener('click', async () => {
    const s = b.dataset.s;
    if (s === g.status) return;
    try {
      await api(`/api/gifts/${g.id}/claim`, { method: 'PATCH', body: { status: s } });
      burstAt(b, { kind: s === 'envuelto' ? 'confetti' : 'sparkle', count: s === 'envuelto' ? 70 : 30 });
      toast(s === 'comprado' ? '¡Comprado! Ahora a esconderlo bien 🙈' : s === 'envuelto' ? '¡Envuelto y listo para el árbol! 🎄' : 'Vuelve a estar solo reservado');
      await refreshPerson();
      setTimeout(() => openGift(g.id, null, { justClaimed: true }), 350);
    } catch (e) { toast(e.message, true); }
  }));
  return el;
}

async function claim(g, btn) {
  btn.disabled = true;
  try {
    await api(`/api/gifts/${g.id}/claim`, { method: 'POST' });
    burstAt(btn, { kind: 'confetti' });
    confettiRain(1.2);
    toast('¡Apuntado! Será nuestro secreto 🤫');
    await refreshPerson();
    openGift(g.id, null, { justClaimed: true });
  } catch (e) {
    toast(e.message, true);
    btn.disabled = false;
    refreshPerson().then(() => closeModal());
  }
}

async function unclaim(g) {
  try {
    const r = await api(`/api/gifts/${g.id}/claim`, { method: 'DELETE' });
    toast(r.deleted ? 'Regalo borrado.' : 'Hecho. Vuelve a estar libre para los demás.');
    closeModal();
    await refreshPerson();
  } catch (e) { toast(e.message, true); }
}

function confirmDelete(g, btn) {
  if (btn.dataset.armed) {
    api(`/api/gifts/${g.id}`, { method: 'DELETE' })
      .then(async () => { toast('Regalo borrado.'); closeModal(); await refreshPerson(); })
      .catch(e => toast(e.message, true));
    return;
  }
  btn.dataset.armed = '1';
  btn.textContent = '¿Seguro? Toca otra vez';
  btn.style.borderColor = 'var(--berry)';
  btn.style.color = 'var(--berry-dark)';
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = '🗑️ Borrar'; btn.style = ''; } }, 3500);
}

// ---------- add / edit gift ----------
async function resizeImage(file, max = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}

function openGiftForm(existing = null) {
  const { forMe, recipient } = state.person;
  const g = existing || { title: '', notes: '', link: '', color: '', size: '', price: null, priority: 2 };
  let localBlob = null, remoteImage = null;

  const content = html(`<form class="form" novalidate>
    <h2>${existing ? 'Editar regalo' : forMe ? 'Pedir un deseo' : `Idea para ${esc(recipient.name)}`}</h2>
    ${!forMe && !existing ? `<div class="secret-banner" style="color:#7a5a00;background:#fff3d1">🤫 ${esc(recipient.name)} no verá esta idea. Los demás sí, para que nadie la repita.</div>` : ''}
    <label class="photo-pick ${g.image ? 'has' : ''}" style="${g.image ? `background-image:${cssUrl(g.image)}` : ''}">
      <span class="pp-label">📸 ${g.image ? 'Cambiar foto' : 'Hacer foto o elegir de la galería'}</span>
      <input id="f-photo" type="file" accept="image/*">
    </label>
    <label>Enlace a la tienda <span class="hint">Pega el enlace y toca ✨ para rellenar solo</span>
      <span class="link-row"><input id="f-link" class="input" type="url" inputmode="url" placeholder="https://…" value="${esc(g.link)}"><button type="button" class="btn gold small" id="f-auto">✨</button></span>
    </label>
    <label>¿Qué es? <input id="f-title" class="input" maxlength="140" required placeholder="Bufanda de lana, un libro…" value="${esc(g.title)}"></label>
    <div class="grid2">
      <label>Color <input id="f-color" class="input" maxlength="60" placeholder="Rojo" value="${esc(g.color)}"></label>
      <label>Talla <input id="f-size" class="input" maxlength="60" placeholder="M, 42…" value="${esc(g.size)}"></label>
    </div>
    <label>Precio aproximado (€) <input id="f-price" class="input" inputmode="decimal" placeholder="25" value="${g.price ?? ''}"></label>
    ${forMe || (existing && !existing.secret) ? `<label>¿Cuántas ganas tienes?
      <span class="prio">${[1, 2, 3].map(p => `<button type="button" data-p="${p}" class="${g.priority === p ? 'on' : ''}">${'★'.repeat(p)}<br>${PRIORITY[p]}</button>`).join('')}</span></label>` : ''}
    <label>Notas <textarea id="f-notes" maxlength="1000" placeholder="${forMe ? 'Cualquier pista ayuda: modelo, tienda, lo que no quieres…' : 'Dónde verlo, ideas para compartirlo…'}">${esc(g.notes)}</textarea></label>
    <div class="error"></div>
    <button class="btn green" type="submit">${existing ? 'Guardar cambios' : forMe ? 'Añadir a mi carta 📜' : 'Añadir idea 🎁'}</button>
  </form>`);

  let priority = g.priority;
  content.querySelectorAll('.prio button').forEach(b => b.addEventListener('click', () => {
    priority = Number(b.dataset.p);
    content.querySelectorAll('.prio button').forEach(x => x.classList.toggle('on', x === b));
    burstAt(b, { kind: 'sparkle', count: 10 * priority });
  }));

  const pick = content.querySelector('.photo-pick');
  const setPreview = (url) => {
    pick.style.backgroundImage = cssUrl(url);
    pick.classList.add('has');
    pick.querySelector('.pp-label').textContent = '📸 Cambiar foto';
  };
  content.querySelector('#f-photo').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      localBlob = await resizeImage(file);
      remoteImage = null;
      setPreview(URL.createObjectURL(localBlob));
      burstAt(pick, { kind: 'sparkle', count: 24 });
    } catch { toast('No he podido leer esa foto. Prueba con otra.', true); }
  });

  content.querySelector('#f-auto').addEventListener('click', async e => {
    const btn = e.currentTarget;
    const link = content.querySelector('#f-link').value.trim();
    if (!link) return toast('Pega primero un enlace.', true);
    btn.disabled = true; btn.textContent = '⏳';
    try {
      const p = await api('/api/preview', { method: 'POST', body: { url: link } });
      const t = content.querySelector('#f-title');
      if (p.title && !t.value) t.value = p.title;
      const pr = content.querySelector('#f-price');
      if (p.price != null && !pr.value) pr.value = p.price;
      if (p.image && !localBlob) { remoteImage = p.image; setPreview(p.image); }
      burstAt(btn, { kind: 'sparkle' });
      toast(p.title || p.image ? '¡Magia! He rellenado lo que he encontrado ✨' : 'No he encontrado datos en esa página.');
    } catch (err) { toast(err.message, true); }
    btn.disabled = false; btn.textContent = '✨';
  });

  content.addEventListener('submit', async e => {
    e.preventDefault();
    const submit = content.querySelector('[type="submit"]');
    const body = {
      title: content.querySelector('#f-title').value,
      link: content.querySelector('#f-link').value,
      color: content.querySelector('#f-color').value,
      size: content.querySelector('#f-size').value,
      price: content.querySelector('#f-price').value,
      notes: content.querySelector('#f-notes').value,
      priority,
    };
    if (!body.title.trim()) {
      content.querySelector('.error').textContent = 'Ponle un nombre al regalo.';
      content.querySelector('#f-title').focus();
      return;
    }
    if (remoteImage && !localBlob) body.imageUrl = remoteImage;
    submit.disabled = true; submit.textContent = 'Envolviendo… 🎀';
    try {
      const saved = existing
        ? await api(`/api/gifts/${existing.id}`, { method: 'PATCH', body })
        : await api(`/api/members/${recipient.id}/gifts`, { method: 'POST', body });
      if (localBlob) await api(`/api/gifts/${saved.id}/image`, { method: 'PUT', raw: localBlob });
      closeModal();
      toast(existing ? 'Cambios guardados ✨' : forMe ? '¡Deseo enviado al Polo Norte! 📮' : '¡Idea añadida en secreto! 🤫');
      await refreshPerson({ highlightId: existing ? null : saved.id });
    } catch (err) {
      content.querySelector('.error').textContent = err.message;
      submit.disabled = false; submit.textContent = 'Probar otra vez';
    }
  });

  openModal(content);
}

// ---------- my shopping list ----------
async function openMyClaims() {
  let claims;
  try { claims = await api('/api/my-claims'); } catch (e) { return toast(e.message, true); }
  const groups = new Map();
  claims.forEach(c => { if (!groups.has(c.recipientId)) groups.set(c.recipientId, { name: c.recipientName, items: [] }); groups.get(c.recipientId).items.push(c); });
  // Your share: split evenly between the organiser and everyone chipping in.
  const total = claims.reduce((s, c) => s + (c.price || 0) / (1 + (c.helpers?.length || 0)), 0);
  const done = claims.filter(c => c.status === 'envuelto').length;

  const content = html(`<div>
    <h2>Mis compras</h2>
    <p class="byline">${claims.length
      ? `${claims.length} ${claims.length === 1 ? 'regalo' : 'regalos'} a tu cargo · ${done} ${done === 1 ? 'envuelto' : 'envueltos'}`
      : 'Todavía no te has apuntado a ningún regalo. ¡Elige a alguien y dale una alegría!'}</p>
    <div class="claims"></div>
    ${claims.length ? `<div class="total"><span>Tu parte aproximada</span><span>${esc(euro(total))}</span></div>` : ''}
  </div>`);
  const list = content.querySelector('.claims');
  for (const [rid, grp] of groups) {
    const sec = html(`<div class="claim-group"><h3>Para ${esc(grp.name)}</h3></div>`);
    grp.items.forEach(c => {
      const row = html(`<button class="claim">
        <span class="th" style="${c.image ? `background-image:${cssUrl(c.image)}` : ''}">${c.image ? '' : giftEmoji(c.title)}</span>
        <span class="tx"><b>${esc(c.title)}</b><small>${esc(c.withdrawn ? 'Lo ha quitado de su carta' : STATUS[c.status].label)}${c.helpingMe ? ` · a medias con ${esc(c.claimedBy.name)}` : c.helpers.length ? ` · con ${esc(c.helpers.map(h => h.name).join(', '))}` : ''}${c.price != null ? ` · ${esc(euro(c.price))}` : ''}</small></span>
        <span class="st">${STATUS[c.status].icon}</span>
      </button>`);
      row.addEventListener('click', () => { closeModal(true); go(`#p${rid}`); });
      sec.append(row);
    });
    list.append(sec);
  }
  openModal(content);
}

// ---------- boot ----------
(async function boot() {
  try {
    const { member } = await api('/api/me');
    state.me = member;
    state.settings = await api('/api/settings');
  } catch { /* handled below */ }
  route();
})();
