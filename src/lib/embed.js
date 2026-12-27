const { fetchHtml, absoluteUrl } = require('./http');

// Halaman embed (/video-embed/?vid=...) menyembunyikan script player di balik
// base64 + XOR dengan kunci 16 byte yang berubah tiap request:
//   var s='12,32,...'.split(',');
//   r.push((parseInt(s[j],10) - 23*(j+3)) & 255)
//   var _df01a05 = atob('...');  lalu byte ^ key[i % key.length]
// Hasil decode-nya berisi window.videoId dan __activeSources (JSON berisi file .m3u8).
function decodeEmbedScript(html) {
  const km = html.match(/var\s+s\s*=\s*'([\d,]+)'\.split\(','\)/);
  const mm = html.match(/parseInt\(s\[j\]\s*,\s*10\)\s*-\s*(\d+)\*\(j\+3\)/);
  if (!km || !mm) return null;

  const sub = Number(mm[1]);
  const key = Buffer.from(km[1].split(',').map((n, j) => (Number(n) - sub * (j + 3)) & 255));

  // Kumpulkan literal string di dalam panggilan atob(...) (bisa 1 string atau
  // beberapa string yang digabung '+').
  const atIdx = html.search(/\[['"]at['"]\s*\+\s*['"]ob['"]\]\s*\(|(?<![\w$.])atob\s*\(/);
  if (atIdx < 0) return null;
  let i = html.indexOf('(', atIdx) + 1;
  let b64 = '';
  while (i < html.length) {
    const ch = html[i];
    if (ch === "'") {
      let j = i + 1;
      let lit = '';
      while (j < html.length && html[j] !== "'") {
        if (html[j] === '\\') j += 1;
        if (j < html.length) lit += html[j];
        j += 1;
      }
      b64 += lit;
      i = j + 1;
    } else if (ch === '+' || /\s/.test(ch)) {
      i += 1;
    } else {
      break;
    }
  }
  if (!b64) return null;

  let raw;
  try {
    raw = Buffer.from(b64, 'base64');
  } catch {
    return null;
  }
  const decoded = Buffer.alloc(raw.length);
  for (let k = 0; k < raw.length; k++) decoded[k] = raw[k] ^ key[k % key.length];
  return decoded.toString('utf8');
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
    // kualitas dari path ".../480p/index.m3u8", fallback dari RESOLUTION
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

// Ambil CDN langsung dari satu URL embed. Mengembalikan null bila gagal decode.
async function resolveEmbedCdn(embedUrl) {
  let html;
  try {
    ({ html } = await fetchHtml(embedUrl));
  } catch {
    return null;
  }
  const script = decodeEmbedScript(html);
  if (!script) return null;

  const videoId = (script.match(/videoId\s*=\s*"([^"]+)"/) || [])[1] || null;
  const title = (script.match(/videoTitle\s*=\s*"([^"]+)"/) || [])[1] || null;

  let sources = [];
  const srcMatch = script.match(/__activeSources\s*=\s*(\[[\s\S]*?\]);/);
  if (srcMatch) {
    try {
      sources = JSON.parse(srcMatch[1]);
    } catch { /* fallback regex di bawah */ }
  }
  if (!sources.length) {
    const files = [...script.matchAll(/"file"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
    sources = files.map((file) => ({ label: 'AUTO', type: 'application/vnd.apple.mpegurl', file }));
  }
  if (!sources.length) {
    const files = [...script.matchAll(/https:\/\/[^\s"']+\.m3u8[^\s"']*/g)].map((m) => m[0]);
    sources = files.map((file) => ({ label: 'AUTO', type: 'application/vnd.apple.mpegurl', file }));
  }

  const master = (sources.find((s) => /index\.m3u8/.test(s.file)) || sources[0] || {}).file || null;

  // Varian kualitas: baca master playlist-nya langsung
  let variants = [];
  if (master) {
    try {
      const { html: playlist } = await fetchHtml(master, { headers: { Accept: 'application/vnd.apple.mpegurl' } });
      variants = parseMasterPlaylist(playlist, master);
    } catch { /* biarkan kosong */ }
  }

  const tok = master ? master.match(/\/stream\/([^/]+)\/(\d+)\/v\/([^/]+)\//) : null;
  return {
    videoId,
    title,
    sources,
    master,
    variants,
    cdn: tok
      ? {
          host: new URL(master).host,
          token: tok[1],
          expiryEpoch: Number(tok[2]),
          streamId: tok[3],
        }
      : null,
  };
}

module.exports = { decodeEmbedScript, parseMasterPlaylist, resolveEmbedCdn };
