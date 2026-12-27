// Format slug v10.hidoristream.online (theme animestream):
//   seri    -> /anime/black-clover-season-2-subtitle-indonesia/
//   episode -> /black-clover-season-2-episode-1-subtitle-indonesia/
//   film    -> /virgin-punk-clockwork-girl-subtitle-indonesia/
//   episode seri Jepang bisa persen-encoded: /x-episode-12-subtitle-indonesia/
// BUKAN dipotong-potong jadi /anime/black/clover/... (itu bug lama).

const { SITE } = require('../config');

function episodeNumberFromSlug(slug) {
  const m = String(slug || '').match(/-episode-(\d+(?:\.\d+)?)/i);
  return m ? Number(m[1]) : null;
}

function isEpisodeSlug(slug) {
  return /-episode-\d+(?:\.\d+)?(?:-subtitle-indonesia)?$/i.test(String(slug || ''));
}

// Terima: slug polos, path (/anime/x/, /x-episode-1-subtitle-indonesia/), atau URL penuh.
// Balikan: { kind: 'detail'|'episode', slug, episodeNumber, path, url }
// `hint` boleh 'episode' untuk memaksa slug root tanpa "-episode-N"
// (film/spesial) dianggap episode.
function normalizeTarget(input, hint = null) {
  if (!input) return null;
  let s = String(input).trim();
  let path = s;
  let fromUrl = false;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      path = u.pathname;
      fromUrl = true;
    } catch {
      return null;
    }
  }
  path = path.replace(/\/+$/, '').replace(/^\/+/, '');

  let kind = 'detail';
  let slug = path;
  if (path.startsWith('anime/')) {
    slug = path.slice('anime/'.length).split('/')[0];
    kind = isEpisodeSlug(slug) ? 'episode' : 'detail';
  } else if (isEpisodeSlug(path)) {
    slug = path.split('/')[0];
    kind = 'episode';
  } else {
    slug = path.split('/').filter(Boolean).pop() || path;
    kind = isEpisodeSlug(slug) ? 'episode' : 'detail';
  }
  if (!slug) return null;

  // Slug root tanpa "-episode-N" (film/spesial): bila diminta sebagai episode
  // lewat URL penuh atau hint, perlakukan sebagai episode.
  if (kind === 'detail' && hint === 'episode' && (fromUrl || !path.startsWith('anime/'))) {
    kind = 'episode';
  }

  try {
    slug = decodeURIComponent(slug);
  } catch { /* biarkan apa adanya */ }

  const finalPath = kind === 'episode' ? `/${slug}/` : `/anime/${slug}/`;
  return {
    kind,
    slug,
    episodeNumber: episodeNumberFromSlug(slug),
    path: finalPath,
    url: `${SITE.baseUrl.replace(/\/$/, '')}${finalPath}`,
  };
}

function toSlug(pathOrUrl) {
  const t = normalizeTarget(pathOrUrl);
  return t ? t.slug : null;
}

function toPath(slugOrUrl) {
  const t = normalizeTarget(slugOrUrl);
  return t ? t.path : null;
}

function resolveUrl(slugOrUrl) {
  const t = normalizeTarget(slugOrUrl);
  return t ? t.url : null;
}

function isEpisodePath(path) {
  return isEpisodeSlug(path);
}

module.exports = { normalizeTarget, toSlug, toPath, resolveUrl, isEpisodePath, episodeNumberFromSlug, isEpisodeSlug };
