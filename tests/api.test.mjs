// End-to-end checks of the privacy and claiming rules against a real server on a temp database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const { storageStatus } = createRequire(import.meta.url)('../server/storage.js');

const PORT = 3900 + Math.floor(Math.random() * 90);
const B = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), 'giftmas-'));
let server;

function client() {
  let cookie = '';
  return async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, data: await r.json().catch(() => null) };
  };
}

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_PASSWORD: 'admin-test-pw' }, stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(B + '/api/settings'); return; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
});

after(() => { server?.kill(); rmSync(dataDir, { recursive: true, force: true }); });

test('privacy and claiming rules', async () => {
  const admin = client();
  assert.equal((await admin('/api/admin/login', { method: 'POST', body: { password: 'nope' } })).status, 401);
  assert.equal((await admin('/api/admin/login', { method: 'POST', body: { password: 'admin-test-pw' } })).status, 200);
  const mk = async name => (await admin('/api/admin/members', { method: 'POST', body: { name } })).data;
  const ana = await mk('Ana'), papa = await mk('Papá'), mama = await mk('Mamá');

  const A = client(), P = client(), M = client();
  assert.equal((await A('/api/family')).status, 401, 'needs login');
  assert.equal((await A('/api/login', { method: 'POST', body: { memberId: ana.member.id, password: 'wrong' } })).status, 401);
  await A('/api/login', { method: 'POST', body: { memberId: ana.member.id, password: ana.password } });
  await P('/api/login', { method: 'POST', body: { memberId: papa.member.id, password: papa.password } });
  await M('/api/login', { method: 'POST', body: { memberId: mama.member.id, password: mama.password } });

  const wish = (await A(`/api/members/${ana.member.id}/gifts`, { method: 'POST', body: { title: 'Bufanda', price: '25,5' } })).data;
  assert.equal(wish.price, 25.5);
  const secret = (await P(`/api/members/${ana.member.id}/gifts`, { method: 'POST', body: { title: 'Viaje sorpresa' } })).data;
  assert.equal(secret.secret, true);

  assert.equal((await A(`/api/gifts/${wish.id}/claim`, { method: 'POST' })).status, 403, 'cannot claim own wish');
  assert.equal((await M(`/api/gifts/${wish.id}/claim`, { method: 'POST' })).status, 200);
  assert.equal((await P(`/api/gifts/${wish.id}/claim`, { method: 'POST' })).status, 409, 'no double claim');
  assert.equal((await P(`/api/gifts/${wish.id}`, { method: 'PATCH', body: { title: 'x' } })).status, 403, 'only creator edits');

  const mine = JSON.stringify((await A(`/api/members/${ana.member.id}/gifts`)).data);
  assert.ok(!mine.includes('Mamá') && !mine.includes('Viaje') && !mine.includes('claimedBy'), 'recipient sees no claims or secrets');
  assert.equal((await A(`/api/gifts/${secret.id}`, { method: 'PATCH', body: { title: 'x' } })).status, 404, 'secret is 404 for recipient');

  const others = (await P(`/api/members/${ana.member.id}/gifts`)).data.gifts;
  assert.equal(others.length, 2);
  assert.equal(others.find(g => g.id === wish.id).claimedBy.name, 'Mamá');

  // co-gifting: Papá chips in on Mamá's claim; Ana still sees nothing
  assert.equal((await P(`/api/gifts/${wish.id}/helpers`, { method: 'POST' })).data.helpingMe, true);
  assert.equal((await M(`/api/gifts/${wish.id}/helpers`, { method: 'POST' })).status, 409, 'claimer cannot also help');
  assert.ok(!JSON.stringify((await A(`/api/members/${ana.member.id}/gifts`)).data).includes('helpers'), 'recipient sees no helpers');
  assert.equal((await P('/api/my-claims')).data.length, 1, 'helped gift is in my shopping list');
  // claimer drops out: the helper takes over instead of the gift becoming free
  assert.equal((await M(`/api/gifts/${wish.id}/claim`, { method: 'DELETE' })).data.claimedBy.name, 'Papá');
  await M(`/api/gifts/${wish.id}/claim`, { method: 'POST' }).then(r => assert.equal(r.status, 409));

  // recipient removes a claimed wish: hidden for her, kept (withdrawn) for the buyer
  await A(`/api/gifts/${wish.id}`, { method: 'DELETE' });
  assert.equal((await A(`/api/members/${ana.member.id}/gifts`)).data.gifts.length, 0);
  assert.ok((await P(`/api/members/${ana.member.id}/gifts`)).data.gifts.find(g => g.id === wish.id).withdrawn);

  await admin(`/api/admin/members/${ana.member.id}/password`, { method: 'POST' });
  assert.equal((await A('/api/family')).status, 401, 'password reset logs out');
  assert.equal((await fetch(B + '/uploads/gifts/x.jpg')).status, 401, 'gift photos need login');
  assert.equal((await P('/api/preview', { method: 'POST', body: { url: 'http://192.168.1.1/' } })).status, 400, 'link preview blocks LAN');

  const evil = await fetch(B + '/api/logout', { method: 'POST', headers: { origin: 'https://evil.example' } });
  assert.equal(evil.status, 403, 'cross-site POST is rejected');
  assert.equal((await fetch(B + '/healthz')).status, 200);
  const page = await (await fetch(B + '/')).text();
  assert.ok(page.includes(`content="${B}/icons/og-image.jpg"`), 'link preview uses absolute URL');

  // season closed: everything is locked for the family until the admin opens the next season
  await admin('/api/admin/settings', { method: 'PUT', body: { eventDate: '2025-12-25', closeDate: '2025-12-30' } });
  assert.equal((await P('/api/settings')).data.closed, true);
  assert.equal((await P('/api/family')).status, 423, 'members locked out when closed');
  assert.equal((await client()('/api/login', { method: 'POST', body: { memberId: papa.member.id, password: papa.password } })).status, 423);
  const reopened = (await admin('/api/admin/season/reopen', { method: 'POST' })).data;
  assert.equal(reopened.closed, false);
  assert.ok(reopened.eventDate > '2025-12-25', 'season moved to next year');
  assert.equal((await P('/api/family')).status, 200, 'open again after reopening');
});

test('storage detection flags data that would be lost', () => {
  const line = root => `1000 900 8:1 ${root} /data rw,relatime - xfs /dev/sda1 rw`;
  const base = '900 1 0:50 / / rw - overlay overlay rw';
  const check = mounts => storageStatus('/data', { docker: true, mountinfo: [base, ...mounts].join('\n') });
  assert.equal(check([line(`/docker/volumes/${'a'.repeat(64)}/_data`)]).persistent, false, 'anonymous volume');
  assert.equal(check([]).persistent, false, 'no mount at all');
  assert.equal(check([line('/docker/volumes/giftmas-data/_data')]).kind, 'named-volume');
  assert.equal(check([line('/srv/giftmas')]).kind, 'bind-mount');
  assert.equal(storageStatus('/tmp/x', { docker: false }).persistent, true, 'outside Docker');
});
