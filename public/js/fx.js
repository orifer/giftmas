// Visual effects: starry snowy sky (background canvas) and particle bursts (overlay canvas).
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DPR = Math.min(window.devicePixelRatio || 1, 2);

function fitCanvas(c) {
  c.width = Math.floor(innerWidth * DPR);
  c.height = Math.floor(innerHeight * DPR);
  const ctx = c.getContext('2d');
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  return ctx;
}

// ---------- sky ----------
const sky = document.getElementById('sky');
let skyCtx = fitCanvas(sky);
let stars = [], flakes = [];
let wind = 0, windTarget = 0;

function seedSky() {
  const area = innerWidth * innerHeight;
  stars = Array.from({ length: Math.min(160, Math.round(area / 7000)) }, () => ({
    x: Math.random() * innerWidth, y: Math.random() * innerHeight * 0.7,
    r: Math.random() * 1.3 + 0.3, t: Math.random() * Math.PI * 2, s: 0.5 + Math.random() * 1.5,
  }));
  const n = reduced ? 30 : Math.min(140, Math.round(area / 9000));
  flakes = Array.from({ length: n }, () => newFlake(true));
}

function newFlake(anywhere) {
  const depth = Math.random();
  return {
    x: Math.random() * innerWidth, y: anywhere ? Math.random() * innerHeight : -10,
    r: 1 + depth * 3.2, vy: 0.3 + depth * 1.1, phase: Math.random() * 6.28, sway: 0.3 + Math.random() * 0.8, a: 0.4 + depth * 0.6,
  };
}

let shootingStar = null;
function drawSky(t) {
  const ctx = skyCtx;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  for (const s of stars) {
    const a = 0.35 + 0.65 * Math.abs(Math.sin(s.t + t * 0.001 * s.s));
    ctx.globalAlpha = a;
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
  }
  // occasional shooting star
  if (!reduced && !shootingStar && Math.random() < 0.002) {
    shootingStar = { x: Math.random() * innerWidth * 0.8, y: Math.random() * innerHeight * 0.3, life: 1 };
  }
  if (shootingStar) {
    const s = shootingStar;
    const g = ctx.createLinearGradient(s.x, s.y, s.x - 120, s.y - 50);
    g.addColorStop(0, `rgba(255,255,255,${s.life})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalAlpha = 1; ctx.strokeStyle = g; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - 120, s.y - 50); ctx.stroke();
    s.x += 9; s.y += 3.8; s.life -= 0.018;
    if (s.life <= 0) shootingStar = null;
  }
  wind += (windTarget - wind) * 0.02;
  ctx.fillStyle = '#fff';
  for (const f of flakes) {
    f.y += f.vy * (reduced ? 0.4 : 1);
    f.x += Math.sin(t * 0.001 * f.sway + f.phase) * 0.4 + wind * f.r * 0.3;
    if (f.y > innerHeight + 10) Object.assign(f, newFlake(false));
    if (f.x > innerWidth + 10) f.x = -10; else if (f.x < -10) f.x = innerWidth + 10;
    ctx.globalAlpha = f.a;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Wind follows the finger / mouse, and phone tilt where allowed.
addEventListener('pointermove', e => { windTarget = ((e.clientX / innerWidth) - 0.5) * 2; }, { passive: true });
addEventListener('deviceorientation', e => { if (e.gamma != null) windTarget = Math.max(-1.5, Math.min(1.5, e.gamma / 25)); }, { passive: true });

// ---------- particles ----------
const fx = document.getElementById('fx');
let fxCtx = fitCanvas(fx);
const parts = [];
const COLORS = ['#e0344f', '#f6c453', '#1f8a5b', '#ffffff', '#7fb3ff', '#ff8fb1'];

function rand(a, b) { return a + Math.random() * (b - a); }

export function burst(x, y, { kind = 'sparkle', count } = {}) {
  const n = count ?? (reduced ? 8 : kind === 'confetti' ? 90 : kind === 'snow' ? 18 : 40);
  for (let i = 0; i < n; i++) {
    const ang = rand(0, Math.PI * 2);
    const sp = kind === 'confetti' ? rand(4, 13) : kind === 'snow' ? rand(1, 4) : rand(2, 8);
    parts.push({
      kind, x, y,
      vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - (kind === 'confetti' ? 5 : 1),
      life: 1, decay: kind === 'confetti' ? rand(0.006, 0.012) : rand(0.015, 0.03),
      size: kind === 'confetti' ? rand(6, 11) : kind === 'snow' ? rand(2, 4) : rand(2, 5),
      rot: rand(0, 6.28), vr: rand(-0.3, 0.3), color: COLORS[(Math.random() * COLORS.length) | 0],
    });
  }
  kick();
}

export function burstAt(el, opts) {
  const r = el.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2, opts);
}

// Confetti raining from the top edge — for big moments.
export function confettiRain(seconds = 2) {
  if (reduced) return burst(innerWidth / 2, innerHeight / 3, { kind: 'confetti', count: 30 });
  const end = performance.now() + seconds * 1000;
  (function drop() {
    for (let i = 0; i < 6; i++) {
      parts.push({
        kind: 'confetti', x: rand(0, innerWidth), y: -10, vx: rand(-1, 1), vy: rand(2, 5), life: 1, decay: 0.004,
        size: rand(6, 11), rot: rand(0, 6.28), vr: rand(-0.3, 0.3), color: COLORS[(Math.random() * COLORS.length) | 0],
      });
    }
    kick();
    if (performance.now() < end) requestAnimationFrame(drop);
  })();
}

// A trail of sparkles following an element as it flies.
export function trail(el, ms = 700) {
  if (reduced) return;
  const end = performance.now() + ms;
  (function step() {
    const r = el.getBoundingClientRect();
    burst(r.left + r.width / 2 + rand(-20, 20), r.top + r.height / 2 + rand(-20, 20), { kind: 'sparkle', count: 3 });
    if (performance.now() < end) requestAnimationFrame(step);
  })();
}

function drawStar(ctx, size) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? size * 0.35 : size;
    const a = (i / 8) * Math.PI * 2;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath(); ctx.fill();
}

function drawParts() {
  const ctx = fxCtx;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.x += p.vx; p.y += p.vy; p.rot += p.vr;
    if (p.kind === 'confetti') { p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.18; }
    else if (p.kind === 'snow') { p.vx *= 0.96; p.vy = p.vy * 0.96 + 0.05; }
    else { p.vx *= 0.93; p.vy = p.vy * 0.93 + 0.04; }
    p.life -= p.decay;
    if (p.life <= 0 || p.y > innerHeight + 40) { parts.splice(i, 1); continue; }
    ctx.save();
    ctx.globalAlpha = Math.min(1, p.life * 1.5);
    ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    if (p.kind === 'confetti') {
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * Math.abs(Math.cos(p.rot * 2)) + 1);
    } else if (p.kind === 'snow') {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(0, 0, p.size, 0, 6.283); ctx.fill();
    } else {
      ctx.fillStyle = p.color === '#1f8a5b' ? '#fff3b0' : p.color;
      ctx.shadowColor = '#fff3b0'; ctx.shadowBlur = 8;
      drawStar(ctx, p.size * 1.6);
    }
    ctx.restore();
  }
}

// ---------- loop ----------
let running = false;
function kick() { if (!running) { running = true; requestAnimationFrame(loop); } }
function loop(t) {
  drawSky(t);
  drawParts();
  requestAnimationFrame(loop);
}

addEventListener('resize', () => { skyCtx = fitCanvas(sky); fxCtx = fitCanvas(fx); seedSky(); });
seedSky();
kick();

// Tapping empty sky makes a little puff of snow.
addEventListener('pointerdown', e => {
  if (e.target === document.body || e.target.id === 'app' || e.target.classList?.contains('field') || e.target.classList?.contains('screen')) {
    burst(e.clientX, e.clientY, { kind: 'snow' });
  }
}, { passive: true });

// ---------- Santa's sleigh ----------
// Flies across the sky now and then, or when someone taps the moon.
let sleighFlying = false;
export function sleigh() {
  const layer = document.getElementById('sleigh-layer');
  if (!layer || sleighFlying || reduced) return;
  sleighFlying = true;
  const el = document.createElement('div');
  el.className = 'sleigh';
  el.innerHTML = '🦌🦌🦌🛷<span style="margin-left:-.9em;position:relative;top:-.25em">🎅</span><span class="jojo">¡Jo, jo, jo!</span>';
  layer.append(el);
  const w = el.getBoundingClientRect().width;
  const y = innerHeight * rand(0.05, 0.2);
  const dur = rand(6500, 8500);
  const frames = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    frames.push({ transform: `translate(${innerWidth + 20 - t * (innerWidth + w + 40)}px, ${y + Math.sin(t * Math.PI * 3) * 22 - t * 40}px) rotate(${Math.cos(t * Math.PI * 3) * -4}deg)` });
  }
  const anim = el.animate(frames, { duration: dur, easing: 'linear' });
  const start = performance.now();
  (function dust() {
    if (performance.now() - start > dur) return;
    const r = el.getBoundingClientRect();
    burst(r.right - 30, r.top + r.height * 0.6, { kind: 'sparkle', count: 2 });
    requestAnimationFrame(dust);
  })();
  anim.finished.then(() => { el.remove(); sleighFlying = false; });
}

(function scheduleSleigh() {
  setTimeout(() => { if (!document.hidden) sleigh(); scheduleSleigh(); }, rand(60000, 150000));
})();
setTimeout(sleigh, 9000); // a first visit to warm hearts

// Moon tap: the moon sits behind the page, so look at where the tap landed.
addEventListener('pointerdown', e => {
  const moon = document.querySelector('.moon');
  if (!moon || e.target.closest?.('button, a, input, textarea, select, label, .modal, .tag-card')) return;
  const r = moon.getBoundingClientRect();
  if (e.clientX >= r.left - 12 && e.clientX <= r.right + 12 && e.clientY >= r.top - 12 && e.clientY <= r.bottom + 12) {
    burst(r.left + r.width / 2, r.top + r.height / 2, { kind: 'sparkle', count: 30 });
    sleigh();
  }
}, { passive: true });

export { reduced };
