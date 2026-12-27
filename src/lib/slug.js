// Slug situs ini satu segmen penuh bertanda hubung, contoh:
//   anime  -> /anime/kyouran-reijou-nia-liston-.../
//   episode-> /kyouran-reijou-nia-liston-...-episode-1/
// BUKAN dipotong-potong jadi /anime/kyouran/reijou/... (itu bug lama).

const { SITE } = require('../config');

function episodeNumberFromSlug(slug) {
  const m = String(slug || '').match(/-episode-(\d+)$/i);
  return m ? Number(m[1]) : null;
}

function isEpisodeSlug(slug) {
  return /-episode-\d+$/i.test(String(slug || ''));
}

// Terima: slug polos, path (/anime/x/, /x-episode-1/), atau URL penuh.
// Balikan: { kind: 'detail'|'episode', slug, episodeNumber, path, url }
function normalizeTarget(input) {
  if (!input) return null;
  let s = String(input).trim();
  let path = s;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      path = u.pathname;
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
  return /-episode-\d+\/?$/i.test(String(path || ''));
}

module.exports = { normalizeTarget, toSlug, toPath, resolveUrl, isEpisodePath, episodeNumberFromSlug };
