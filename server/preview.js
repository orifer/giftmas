// Link preview (title / image / price from Open Graph tags) and remote image download.
// Guards against requests to the home network, since this runs on a home server.
const dns = require('node:dns').promises;
const net = require('node:net');

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function assertPublicUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('El enlace no parece válido.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Solo se admiten enlaces http o https.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error('No encuentro esa página.');
  if (addrs.some(a => isPrivateIp(a.address))) throw new Error('Ese enlace no está permitido.');
  return url;
}

async function safeFetch(raw, { accept, maxBytes }) {
  let current = raw;
  for (let hop = 0; hop < 5; hop++) {
    const url = await assertPublicUrl(current);
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { 'user-agent': UA, accept, 'accept-language': 'es-ES,es;q=0.9' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location'), url).toString();
      continue;
    }
    if (!res.ok) throw new Error('La página no respondió bien.');
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { await reader.cancel(); break; }
      chunks.push(value);
    }
    return { url: url.toString(), contentType: res.headers.get('content-type') || '', body: Buffer.concat(chunks) };
  }
  throw new Error('Demasiadas redirecciones.');
}

function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).trim();
}

function metaContent(html, names) {
  for (const name of names) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${name}["'][^>]*content=["']([^"']+)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${name}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    if (m) return decodeEntities(m[1]);
  }
  return null;
}

async function linkPreview(raw) {
  const { url, body } = await safeFetch(raw, { accept: 'text/html,*/*', maxBytes: 1_500_000 });
  const html = body.toString('utf8');
  let title = metaContent(html, ['og:title', 'twitter:title']) || (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? '');
  title = decodeEntities(title).slice(0, 140);
  let image = metaContent(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'image']);
  if (image) { try { image = new URL(image, url).toString(); } catch { image = null; } }
  const priceRaw = metaContent(html, ['product:price:amount', 'og:price:amount', 'price']);
  const price = priceRaw ? parseFloat(priceRaw.replace(',', '.')) : null;
  return { title, image, price: Number.isFinite(price) ? price : null };
}

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };

async function downloadImage(raw) {
  const { contentType, body } = await safeFetch(raw, { accept: 'image/*', maxBytes: 6_000_000 });
  const type = contentType.split(';')[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new Error('Ese enlace no es una imagen.');
  return { ext, body };
}

module.exports = { linkPreview, downloadImage, IMAGE_TYPES };
