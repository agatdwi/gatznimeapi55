const { fetchHtml, absoluteUrl } = require('./http');

// Theme hidoristream (stream.hidoristream.my.id/embed/<id>) memakai player
// ter-obfuscate + API terenkripsi, jadi tidak ada .m3u8 polos di HTML.
// Modul ini melakukan usaha terbaik: cari URL video langsung (.m3u8/.mp4) di
// HTML atau di literal base64 script inline. Bila tidak ada, kembalikan null —
// field `embed` (iframe) dan `directUrl` (mirror <video>) tetap tersedia.
const DIRECT_RE = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?/gi;

function findDirectUrls(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(DIRECT_RE)) {
    const url = m[0].replace(/&amp;/g, '&');
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

function decodeBase64Chunks(html) {
  const out = [];
  const re = /[A-Za-z0-9+/]{40,}={0,2}/g;
  for (const m of String(html || '').matchAll(re)) {
    try {
      const decoded = Buffer.from(m[0], 'base64').toString('utf8');
      if (/[\x20-\x7e]{8,}/.test(decoded)) out.push(decoded);
    } catch { /* abaikan */ }
  }
  return out;
}

function parseMasterPlaylist(text, baseUrl) {
  const variants = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const attrs = lines[i];
    const bw = attrs.match(/BANDWIDTH=(\d+)/);
    const res = attrs.match(/RESOLUTION=([0-9x]+)/);
    const uriLine = lines.slice(i + 1).find((l) => l.trim() && !l.startsWith('#'));
    if (!uriLine) continue;
    const url = absoluteUrl(uriLine.trim(), baseUrl);
    const q = (url || '').match(/\/(\d+p)\/index\.m3u8/);
    variants.push({
      quality: q ? q[1] : res ? `${res[1].split('x')[1]}p` : null,
      bandwidth: bw ? Number(bw[1]) : null,
      resolution: res ? res[1] : null,
      url,
    });
  }
  return variants;
}

async function resolveEmbedCdn(embedUrl) {
  let html;
  try {
    ({ html } = await fetchHtml(embedUrl));
  } catch {
    return null;
  }

  let urls = findDirectUrls(html);
  if (!urls.length) {
    for (const blob of decodeBase64Chunks(html)) {
      const found = findDirectUrls(blob);
      if (found.length) {
        urls = found;
        break;
      }
    }
  }
  if (!urls.length) return null;

  const sources = urls.map((file) => ({
    label: /\.m3u8/i.test(file) ? 'AUTO' : 'MP4',
    type: /\.m3u8/i.test(file) ? 'application/vnd.apple.mpegurl' : 'video/mp4',
    file,
  }));
  const master = (sources.find((s) => /\.m3u8/i.test(s.file)) || sources[0]).file;

  let variants = [];
  if (/\.m3u8/i.test(master)) {
    try {
      const { html: playlist } = await fetchHtml(master, { headers: { Accept: 'application/vnd.apple.mpegurl' } });
      variants = parseMasterPlaylist(playlist, master);
    } catch { /* biarkan kosong */ }
  }

  return {
    videoId: null,
    title: null,
    sources,
    master,
    variants,
    cdn: { host: new URL(master).host, token: null, expiryEpoch: null, streamId: null },
  };
}

module.exports = { findDirectUrls, parseMasterPlaylist, resolveEmbedCdn };
