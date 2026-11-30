// Admin workshop: manage family members, photos, passwords and the event. Never shows gift details (no spoilers).
import { burstAt, confettiRain } from './fx.js';

const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = s => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content.firstElementChild; };
const issued = []; // passwords generated in this visit, for the handout sheet

async function api(path, { method = 'GET', body, raw } = {}) {
  const opts = { method, headers: {} };
  if (raw) { opts.body = raw; opts.headers['content-type'] = raw.type || 'application/octet-stream'; }
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/admin/login') { renderLogin(); throw new Error(data.error || 'Sesión caducada.'); }
  if (!res.ok) throw new Error(data.error || 'Algo ha salido mal.');
  return data;
}

let tt;
function toast(msg, err = false) {
  $toast.textContent = msg; $toast.classList.toggle('err', err); $toast.classList.add('show');
  clearTimeout(tt); tt = setTimeout(() => $toast.classList.remove('show'), 3000);
}

const fmtDate = d => new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text); toast('Copiado 📋'); burstAt(btn, { kind: 'sparkle', count: 14 }); }
  catch { toast('No he podido copiar. Selecciona el texto y cópialo a mano.', true); }
}

async function squareAvatar(file, size = 512) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas'); c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2.6, s, s, 0, 0, size, size);
    return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.88));
  } finally { URL.revokeObjectURL(url); }
}

// ---------- login ----------
function renderLogin() {
  const screen = html(`<section class="screen login-stage">
    <h1 class="title">Taller de <span class="wobble">Santa</span></h1>
    <p class="subtitle">Zona solo para el administrador. Aquí no se ven los regalos, así que no hay spoilers.</p>
    <form class="tag-card">
      <h2>Contraseña de admin</h2>
      <input type="text" name="username" value="admin" autocomplete="username" hidden>
      <input id="apw" type="password" autocomplete="current-password" required>
      <div class="error"></div>
      <button class="btn" type="submit">Entrar al taller 🛠️</button>
    </form>
    <a class="link-btn" href="/">← Volver a Giftmas</a>
  </section>`);
  const form = screen.querySelector('form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/admin/login', { method: 'POST', body: { password: screen.querySelector('#apw').value } });
      confettiRain(1);
      renderPanel();
    } catch (err) {
      form.querySelector('.error').textContent = err.message;
      form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
    }
  });
  $app.replaceChildren(screen);
  setTimeout(() => screen.querySelector('#apw').focus(), 300);
}

// ---------- panel ----------
async function renderPanel() {
  let members, settings, stats, storage;
  try {
    [members, settings, stats, storage] = await Promise.all([api('/api/admin/members'), api('/api/settings'), api('/api/admin/stats'), api('/api/admin/storage')]);
  } catch (e) { return toast(e.message, true); }

  const screen = html(`<section class="screen">
    <header class="topbar">
      <h1 class="title" style="font-size:clamp(1.9rem,7vw,2.8rem);text-align:left">Taller de Santa</h1>
      <div class="row" style="flex:none;gap:8px"><a class="pill-btn" href="/" style="text-decoration:none">🎄 Ver web</a><button class="pill-btn" data-a="logout">🚪</button></div>
    </header>
    ${storage.persistent ? '' : `<div class="panel storage-warning" role="alert">
      <h2>⚠️ Los datos no se están guardando de forma permanente</h2>
      <p class="help">La carpeta <code>${esc(storage.dataDir)}</code> no está conectada a una carpeta del servidor. Si actualizas o vuelves a crear el contenedor, <b>se perderán la familia, las fotos y los regalos</b>.</p>
      <p class="help">Solución: monta una carpeta del servidor en <code>/data</code> (por ejemplo <code>-v /ruta/en/el/servidor:/data</code>) y vuelve a crear el contenedor. Antes, copia lo que haya ahora en el volumen actual para no perderlo.</p>
    </div>`}
    ${settings.closed ? `<div class="panel season closed">
      <h2>🎁 El taller está cerrado</h2>
      <p class="help">Desde el ${esc(fmtDate(settings.closeDate))}, la familia ve el regalo gigante y no puede cambiar nada. Las listas siguen guardadas.</p>
      <button class="btn gold" data-a="reopen">🎄 Abrir la temporada de ${esc(settings.nextEventDate.slice(0, 4))}</button>
    </div>` : `<p class="season-note">🟢 Taller abierto hasta el <b>${esc(fmtDate(settings.closeDate))}</b></p>`}
    <div class="stats">
      <div class="stat"><b>${stats.total}</b><span>ideas en total</span></div>
      <div class="stat"><b>${stats.claimed}</b><span>reservadas</span></div>
      <div class="stat"><b>${stats.bought}</b><span>compradas</span></div>
    </div>

    <div class="panel">
      <h2>La familia</h2>
      <p class="help">Sube la foto de cada uno tocando su círculo. Al crear a alguien se genera su contraseña: apúntala, solo se ve una vez.</p>
      <div class="members"></div>
      <form class="mrow" data-new style="margin-top:12px;border-style:dashed;--ring:#1f8a5b">
        <div class="pic" style="--ring:#1f8a5b"><span class="avatar" style="--ring:#1f8a5b">➕</span></div>
        <div class="fields">
          <div class="line">
            <input class="input" name="name" placeholder="Nombre (p. ej. Abuela Carmen)" maxlength="40" required>
            <input class="input emoji" name="emoji" value="🎄" maxlength="8" aria-label="Emoji">
            <input type="color" name="color" value="#e0344f" aria-label="Color">
          </div>
          <button class="btn green small" type="submit">Añadir a la familia</button>
        </div>
      </form>
    </div>

    <div class="panel" data-sheet hidden>
      <h2>Contraseñas para repartir</h2>
      <p class="help">Las que has generado ahora. Cuando cierres esta página ya no se podrán ver (solo regenerar).</p>
      <div class="sheet"></div>
      <div class="row" style="margin-top:10px;flex-wrap:wrap">
        <button class="btn gold small" data-a="copyall">📋 Copiar todas</button>
        <button class="btn green small" data-a="print">🖨️ Imprimir etiquetas regalo</button>
      </div>
    </div>

    <div class="panel">
      <h2>Enlace para la familia</h2>
      <p class="help">Compártelo en el grupo familiar. Cada uno entra con su adorno y su contraseña.</p>
      <div class="link-row"><input class="input" readonly value="${esc(location.origin)}" aria-label="Enlace"><button class="btn gold small" data-a="copylink" type="button">📋 Copiar</button></div>
      <a class="btn green small" style="margin-top:10px;text-decoration:none" target="_blank" rel="noopener"
         href="https://wa.me/?text=${encodeURIComponent(`🎁 ¡Ya está abierto el taller de regalos de ${settings.familyName}! Entra aquí, toca tu adorno y usa tu contraseña: ${location.origin}`)}">💬 Enviar por WhatsApp</a>
    </div>

    <div class="panel">
      <h2>La fiesta</h2>
      <form class="settings-grid" data-settings>
        <label class="full" style="display:flex;flex-direction:column;gap:6px;font-weight:800">Nombre de la familia
          <input class="input" name="familyName" maxlength="60" value="${esc(settings.familyName)}"></label>
        <label style="display:flex;flex-direction:column;gap:6px;font-weight:800">Celebración
          <input class="input" name="eventName" maxlength="40" value="${esc(settings.eventName)}"></label>
        <label style="display:flex;flex-direction:column;gap:6px;font-weight:800">Fecha
          <input class="input" type="date" name="eventDate" value="${esc(settings.eventDate)}"></label>
        <label class="full" style="display:flex;flex-direction:column;gap:6px;font-weight:800">El taller cierra después del
          <input class="input" type="date" name="closeDate" value="${esc(settings.closeDate)}">
          <span style="font-weight:600;color:#5a6385;font-size:.85rem">Desde el día siguiente, la familia solo verá un regalo gigante cerrado y un "¡hasta el año que viene!".</span></label>
        <button class="btn green small full" type="submit">Guardar</button>
      </form>
    </div>
  </section>`);

  const list = screen.querySelector('.members');
  members.forEach((m, i) => list.append(memberRow(m, i, members)));
  renderSheet(screen);

  screen.querySelector('[data-a="logout"]').addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST' }); renderLogin(); });
  screen.querySelector('[data-a="copyall"]').addEventListener('click', e => copy(issued.map(x => `${x.name}: ${x.password}`).join('\n'), e.currentTarget));
  screen.querySelector('[data-a="reopen"]')?.addEventListener('click', async e => {
    const b = e.currentTarget;
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = '¿Seguro? Toca otra vez para abrir'; return; }
    try { await api('/api/admin/season/reopen', { method: 'POST' }); confettiRain(2); toast('¡Taller abierto! 🎄'); renderPanel(); }
    catch (err) { toast(err.message, true); }
  });
  screen.querySelector('[data-a="copylink"]').addEventListener('click', e => copy(location.origin, e.currentTarget));
  screen.querySelector('[data-a="print"]').addEventListener('click', () => printTags(settings));

  screen.querySelector('[data-new]').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.currentTarget;
    try {
      const { member, password } = await api('/api/admin/members', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
      issued.push({ name: member.name, password });
      confettiRain(1);
      toast(`¡${member.name} ya es parte de la familia!`);
      await renderPanel();
      const row = $app.querySelector(`[data-id="${member.id}"]`);
      row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (row) showPassword(row, password);
    } catch (err) { toast(err.message, true); }
  });

  screen.querySelector('[data-settings]').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', { method: 'PUT', body: Object.fromEntries(new FormData(e.currentTarget)) });
      toast('Guardado ✨'); burstAt(e.submitter, { kind: 'sparkle' });
    } catch (err) { toast(err.message, true); }
  });

  $app.replaceChildren(screen);
}

// Gift-tag shaped cards with each person's password, to cut out and hand over in person.
function printTags(settings) {
  document.querySelector('.print-sheet')?.remove();
  const sheet = html(`<div class="print-sheet">${issued.map(x => `
    <div class="ptag">
      <div class="ptag-hole"></div>
      <div class="ptag-for">Para ${esc(x.name)} 🎄</div>
      <div class="ptag-pw">${esc(x.password)}</div>
      <div class="ptag-how">Entra en <b>${esc(location.host)}</b>, toca tu adorno y escribe esta contraseña.<br>¡No se la enseñes a nadie! 🤫</div>
      <div class="ptag-from">— ${esc(settings.familyName)}</div>
    </div>`).join('')}</div>`);
  document.body.append(sheet);
  window.print();
}

function renderSheet(screen) {
  const box = screen.querySelector('[data-sheet]');
  box.hidden = !issued.length;
  box.querySelector('.sheet').replaceChildren(...issued.map(x => html(`<div class="entry"><span>${esc(x.name)}</span><code>${esc(x.password)}</code></div>`)));
}

function showPassword(row, password) {
  row.querySelector('.pw-reveal')?.remove();
  const box = html(`<div class="pw-reveal"><span>🔑</span><code>${esc(password)}</code><button class="btn gold small" type="button">Copiar</button>
    <small>Dásela en persona o por mensaje privado. No se volverá a mostrar.</small></div>`);
  box.querySelector('button').addEventListener('click', e => copy(password, e.currentTarget));
  row.querySelector('.fields').append(box);
  burstAt(box, { kind: 'confetti', count: 40 });
}

function memberRow(m, i, all) {
  const row = html(`<form class="mrow" data-id="${m.id}" style="--ring:${esc(m.color)}">
    <label class="pic" style="--ring:${esc(m.color)}" title="Cambiar foto">
      <span class="avatar" style="--ring:${esc(m.color)}">${m.photo ? `<img src="${esc(m.photo)}" alt="">` : esc(m.emoji)}</span>
      <span class="cam">📷</span>
      <input type="file" accept="image/*" aria-label="Foto de ${esc(m.name)}">
    </label>
    <div class="fields">
      <div class="line">
        <input class="input" name="name" value="${esc(m.name)}" maxlength="40" aria-label="Nombre">
        <input class="input emoji" name="emoji" value="${esc(m.emoji)}" maxlength="8" aria-label="Emoji">
        <input type="color" name="color" value="${esc(m.color)}" aria-label="Color">
        <span class="order"><button type="button" data-a="up" aria-label="Subir">▲</button><button type="button" data-a="down" aria-label="Bajar">▼</button></span>
      </div>
      <div class="btns">
        <button class="btn green small" type="submit">Guardar</button>
        <button class="btn gold small" type="button" data-a="pw">🔑 Nueva contraseña</button>
        ${m.photo ? '<button class="btn ghost small" type="button" data-a="nophoto">Quitar foto</button>' : ''}
        <button class="btn ghost small" type="button" data-a="del">🗑️ Borrar</button>
      </div>
    </div>
  </form>`);

  row.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api(`/api/admin/members/${m.id}`, { method: 'PATCH', body: Object.fromEntries(new FormData(row)) });
      toast('Guardado ✨'); burstAt(e.submitter, { kind: 'sparkle' });
    } catch (err) { toast(err.message, true); }
  });

  row.querySelector('input[type="file"]').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const blob = await squareAvatar(file);
      await api(`/api/admin/members/${m.id}/photo`, { method: 'PUT', raw: blob });
      toast('¡Foto lista! 📸');
      await renderPanel();
      burstAt($app.querySelector(`[data-id="${m.id}"] .pic`), { kind: 'confetti', count: 40 });
    } catch (err) { toast(err.message, true); }
  });

  row.querySelector('[data-a="pw"]').addEventListener('click', async e => {
    const b = e.currentTarget;
    if (!b.dataset.armed) {
      b.dataset.armed = '1'; b.textContent = '¿Seguro? La actual dejará de valer';
      setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = '🔑 Nueva contraseña'; } }, 4000);
      return;
    }
    try {
      const { password } = await api(`/api/admin/members/${m.id}/password`, { method: 'POST' });
      issued.push({ name: m.name, password });
      renderSheet($app);
      showPassword(row, password);
      delete b.dataset.armed; b.textContent = '🔑 Nueva contraseña';
    } catch (err) { toast(err.message, true); }
  });

  row.querySelector('[data-a="nophoto"]')?.addEventListener('click', async () => {
    try { await api(`/api/admin/members/${m.id}/photo`, { method: 'DELETE' }); await renderPanel(); } catch (err) { toast(err.message, true); }
  });

  row.querySelector('[data-a="del"]').addEventListener('click', async e => {
    const b = e.currentTarget;
    if (!b.dataset.armed) {
      b.dataset.armed = '1'; b.textContent = `¿Borrar a ${m.name} y sus regalos?`;
      setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = '🗑️ Borrar'; } }, 4000);
      return;
    }
    try { await api(`/api/admin/members/${m.id}`, { method: 'DELETE' }); toast(`${m.name} borrado.`); renderPanel(); } catch (err) { toast(err.message, true); }
  });

  const move = async dir => {
    const ids = all.map(x => x.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { await api('/api/admin/order', { method: 'POST', body: { ids } }); renderPanel(); } catch (err) { toast(err.message, true); }
  };
  row.querySelector('[data-a="up"]').addEventListener('click', () => move(-1));
  row.querySelector('[data-a="down"]').addEventListener('click', () => move(1));
  return row;
}

(async () => {
  try { const { admin } = await api('/api/admin/me'); admin ? renderPanel() : renderLogin(); }
  catch { renderLogin(); }
})();
