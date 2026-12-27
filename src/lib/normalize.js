const { absoluteUrl, slugFromHref } = require('./http');

function cleanText(raw) {
  if (!raw) return '';
  return raw
    .replace(/\s+/g, ' ')
    .replace(/\s*[-|–—]\s*NontonAnimeID.*$/i, '')
    .replace(/\s*Nonton Anime ID.*$/i, '')
    .trim();
}

function parseRating(raw) {
  if (!raw) return null;
  const m = String(raw).match(/(\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function parseEpisodeCount(raw) {
  if (!raw) return null;
  const m = String(raw).match(/(\d+)\s*(?:episode|eps?|tamatsuki|ep)/i);
  return m ? Number(m[1]) : null;
}

function stripLeadingSymbol(raw) {
  return cleanText(String(raw || '').replace(/^[^\p{L}\d]+/u, ''));
}

function pickImage($, $a, $el) {
  let found = null;
  $a.find('img').each((_, img) => {
    if (found) return;
    const $img = $(img);
    const candidate =
      $img.attr('data-src') || $img.attr('data-lazy-src') || $img.attr('data-original') || $img.attr('src') || '';
    if (!candidate || /^data:image\/svg/i.test(candidate)) return;
    found = candidate;
  });
  if (found) return found;
  const style = $a.attr('style') || ($el ? $el.attr('style') : '') || '';
  const m = style.match(/--card-bg-image:\s*url\(['"]?([^'")]+)['"]?\)/);
  return m ? m[1] : null;
}

function pathLanguage(href) {
  try {
    return new URL(href).pathname;
  } catch {
    return String(href || '');
  }
}

function slugOf(href) {
  const p = pathLanguage(href).replace(/\/+$/, '');
  const seg = p.split('/').filter(Boolean).pop() || '';
  if (!seg) return null;
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

// Satu kartu anime. Theme "animestream" (v10.hidoristream.online):
//  - Kartu seri (katalog, ongoing, complete, popular, cari, genre, rekomendasi,
//    jadwal): article.bs / div.bs > .bsx > a[href*="/anime/"]
//      .status -> "Completed"/"Ongoing", .typez -> "TV", .epx -> "Completed"/"Ep 12"
//      a[rel] = post id, img[data-src] = poster, .tt = judul
//  - Kartu rilisan episode (home): article.bs > .bsx > a[href root episode]
//      .eggtitle = judul seri, .eggepisode = "Episode 12", .eggtype = "TV"
//  - Episode Lainnya: .stylefiv .bsx (tanpa .bs)
function normalizeCard($, el) {
  const $el = $(el);
  const $a = $el.is('a') ? $el : $el.find('a[href]').first();
  const href = $a.attr('href') || $el.attr('href') || null;
  if (!href) return null;

  const path = pathLanguage(href);
  const isAnimePath = /\/anime\//.test(path);
  const isEpisodePath = /-episode-[\d.]/i.test(path);
  // Post player di root tanpa "-episode-N" (film/spesial, mis.
  // /virgin-punk-clockwork-girl-subtitle-indonesia/) juga sah sebagai episode.
  const isRootPost = !isAnimePath && /^\/[^/]+\/?$/.test(path) && path !== '/';
  if (!isAnimePath && !isEpisodePath && !isRootPost) return null;

  const slug = isAnimePath ? slugFromHref(href) || slugOf(href) : slugOf(href);
  if (!slug) return null;

  const $tt = $a.find('.tt').first();
  const $ttClone = $tt.length ? $tt.clone() : null;
  if ($ttClone) $ttClone.find('h2, h3').remove();
  const title =
    cleanText($a.attr('title')) ||
    cleanText($a.find('.tt h2').first().text()) ||
    cleanText($a.find('.eggtitle').first().text()) ||
    cleanText($ttClone ? $ttClone.text() : '') ||
    cleanText($a.find('img').first().attr('alt') || '') ||
    cleanText($a.text());
  if (!title) return null;

  const statusText = cleanText($a.find('.status').first().text()) || null;
  const typeText = cleanText($a.find('.typez').first().text()) || null;
  const epxText = cleanText($a.find('.epx').first().text()) || null;
  const eggTitle = cleanText($a.find('.eggtitle').first().text()) || null;
  const eggEpisode = cleanText($a.find('.eggepisode').first().text()) || null;
  const titleEpNum = (title.match(/Episode\s+([\d.]+)/i) || [])[1];
  const slugEpNum = (slug.match(/-episode-([\d.]+)/i) || [])[1];
  const episodeNumber =
    (eggEpisode && (eggEpisode.match(/([\d.]+)/) || [])[1] && Number((eggEpisode.match(/([\d.]+)/) || [])[1])) ||
    (titleEpNum ? Number(titleEpNum) : null) ||
    (slugEpNum ? Number(slugEpNum) : null) ||
    null;

  const completed = /completed|tamat|end/i.test(statusText || '')
    ? true
    : /^\(end\)/i.test(title) || /completed|tamat/i.test(epxText || '')
      ? true
      : statusText
        ? false
        : null;

  const episodesText = eggEpisode || epxText || null;
  const rating = parseRating($a.find('.numscore').first().text() || '');
  const rel = Number($a.attr('rel'));
  const subText = cleanText($a.find('.sb').first().text()) || null;

  return {
    slug,
    kind: isAnimePath ? 'series' : 'episode',
    title,
    titleEn: null,
    titleJp: null,
    url: absoluteUrl(href),
    image: absoluteUrl(pickImage($, $a, $el)),
    rating,
    type: typeText || cleanText($a.find('.eggtype').first().text()) || null,
    season: null,
    status: statusText,
    episodesText,
    episodeCount: episodeNumber || (episodesText ? parseEpisodeCount(`ep ${episodesText}`) : null),
    totalEpisodes: null,
    completed,
    genres: $a.find('.genxed a').map((_, e) => cleanText($(e).text())).get().filter(Boolean),
    synopsis: null,
    seriesId: Number.isFinite(rel) && rel > 0 ? rel : null,
    rarity: null,
    // field khusus theme animestream
    seriesTitle: eggTitle || (isAnimePath ? title : null),
    episodeLabel: eggEpisode || null,
    episodeNumber,
    sub: subText,
  };
}

// Ambil elemen kartu dari container. Theme ini memakai article.bs / div.bs;
// bila tidak ada (mis. "Episode Lainnya")= .stylefiv .bsx.
function cardNodes($, scope) {
  let nodes = scope.find('article.bs, div.bs');
  if (!nodes.length) nodes = scope.find('.bsx');
  return nodes;
}

function genericCards($, scope) {
  const seen = new Set();
  const out = [];
  scope.find('a[href]').each((_, el) => {
    const $el = $(el);
    if (
      $el.closest(
        'nav, header, footer, .pagination, .hpage, .sidebar, .side, #sidebar, .widget, .wpop, .serieslist, .ongoingseries, .blog'
      ).length
    ) {
      return;
    }
    const href = $el.attr('href') || '';
    let path = '';
    try { path = new URL(href).pathname; } catch { return; }
    if (!/\/anime\//.test(path) && !/-episode-[\d.]/i.test(path) && !/^\/[^/]+\/?$/.test(path)) return;
    const hasVisualOrTitle =
      $el.find('img').length > 0 &&
      ($el.find('h2, h3, h4, .tt, .title, .eggtitle').length > 0 || Boolean($el.attr('title')));
    if (!hasVisualOrTitle) return;
    const card = normalizeCard($, el);
    if (!card || seen.has(card.slug)) return;
    seen.add(card.slug);
    out.push(card);
  });
  return out;
}

// Blok info seri di halaman detail maupun episode (theme animestream):
//   .infox h1.entry-title / h2[itemprop=partOfSeries]
//   .infox .alter                     -> "Alt 1 , Alt 2, 日本語タイトル"
//   .infox .rating strong             -> "Rating 8.90"
//   .infox .info-content .spe span    -> "Status: Completed", "Studio: ...",
//                                          "Dirilis: Oct 03, 2026", "Durasi: ...",
//                                          "Season: ...", "Tipe: TV", "Episode: 13",
//                                          "Director: ...", "Casts: A, B, C"
//   .genxed a                          -> nama genre
function parseInfoBox($, scope = null) {
  const $root = scope ? $(scope) : $.root();
  const $info = $root.find('.infox').first();
  const box = $info.length ? $info : $root;

  const fields = {};
  let castsList = [];
  box.find('.info-content .spe > span').each((_, el) => {
    const $el = $(el);
    const labelRaw = cleanText($el.find('b').first().text()).replace(/:\s*$/, '');
    const label = labelRaw.toLowerCase();
    const valueEl = $el.clone();
    valueEl.find('b').first().remove();
    const value = cleanText(valueEl.text());
    if (!label || !value) return;
    if (label === 'status') fields.status = value;
    else if (label === 'studio' || label === 'studios') fields.studio = value;
    else if (label === 'dirilis' || label === 'aired' || label === 'rilis') {
      if (!fields.aired) fields.aired = value;
      else fields.updatedAt = value;
    } else if (label === 'durasi' || label === 'duration') fields.duration = value;
    else if (label === 'season') fields.season = value;
    else if (label === 'tipe' || label === 'type') fields.type = value;
    else if (label === 'episode' || label === 'episodes') fields.episodes = value;
    else if (label === 'director') fields.director = value;
    else if (label === 'casts' || label === 'cast') {
      fields.casts = value;
      const anchors = $el.find('a').map((__, a) => cleanText($(a).text())).get().filter(Boolean);
      castsList = anchors.length ? anchors : value.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (!(label in fields)) fields[label.replace(/[^\w]+/g, '_')] = value;
  });

  const altText = cleanText(box.find('.alter').first().text());
  const altTitles = altText
    ? altText.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const hasCjk = (s) => /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(s);
  const titleJp = altTitles.find((s) => hasCjk(s)) || null;
  const titleEn = altTitles.find((s) => !hasCjk(s)) || null;

  // Rating di halaman detail ada di .thumbook .rt .rating (di luar .infox),
  // sedangkan di halaman episode ada di dalam .infox.
  const rating =
    parseRating(box.find('.rating strong').first().text()) ||
    parseRating($root.find('.thumbook .rating strong').first().text()) ||
    parseRating($root.find('.rating strong').first().text()) ||
    parseRating(box.find('.numscore').first().text()) ||
    parseRating($root.find('meta[itemprop="ratingValue"]').attr('content') || '');

  const genres = box
    .find('.genxed a')
    .map((_, e) => cleanText($(e).text()))
    .get()
    .filter(Boolean);

  const players = {
    status: fields.status || null,
    studio: fields.studio || null,
    aired: fields.aired || null,
    updatedAt: fields.updatedAt || null,
    duration: fields.duration || null,
    season: fields.season || null,
    type: fields.type || null,
    episodes: fields.episodes ? Number((fields.episodes.match(/\d+/) || [])[0]) || null : null,
    director: fields.director || null,
    casts: castsList,
  };

  return {
    rating: rating || null,
    altTitles,
    titleEn,
    titleJp,
    fields,
    players,
    genres,
  };
}

// Link taksonomi di blok .infox (studio, season, director, cast) + genre.
// Bentuk: { name, slug, url } supaya web bisa langsung menautkan ke halaman
// /api/studio/<slug>, /api/season/<slug>, /api/cast/<slug>, /api/director/<slug>.
function taxonomyLinks($, scope = null) {
  const $root = scope ? $(scope) : $.root();
  const parse = ($a) => {
    const href = absoluteUrl($a.attr('href'));
    if (!href) return null;
    let slug = null;
    try {
      const seg = new URL(href).pathname.split('/').filter(Boolean).pop();
      slug = seg ? decodeURIComponent(seg) : null;
    } catch { /* biarkan */ }
    return { name: cleanText($a.text()) || slug, slug, url: href };
  };
  const pick = (selector) => {
    const $a = $root.find(selector).first();
    return $a.length ? parse($a) : null;
  };
  const collect = (selector) => {
    const out = [];
    const seen = new Set();
    $root.find(selector).each((_, a) => {
      const item = parse($(a));
      if (!item || !item.slug || seen.has(item.slug)) return;
      seen.add(item.slug);
      out.push(item);
    });
    return out;
  };
  return {
    studio: pick('.info-content a[href*="/studio/"]'),
    season: pick('.info-content a[href*="/season/"]'),
    director: pick('.info-content a[href*="/director/"]'),
    casts: collect('.info-content a[href*="/cast/"]'),
    genres: collect('.genxed a[href*="/genres/"]'),
  };
}

function parseJsonLd($) {
  const nodes = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).text());
      if (Array.isArray(data?.['@graph'])) nodes.push(...data['@graph']);
      else if (data) nodes.push(data);
    } catch { /* abaikan blok rusak */ }
  });
  return nodes;
}

// Jalur cadangan terakhir: JSON-LD ItemList (schema.org).
function cardsFromJsonLd($) {
  const seen = new Set();
  const out = [];
  const toCard = (o) => {
    if (!o || typeof o !== 'object') return null;
    const url = o.url || o['@id'] || null;
    const slug = slugFromHref(url);
    const title = cleanText(typeof o.name === 'string' ? o.name : '');
    if (!slug || !title || seen.has(slug)) return null;
    const imageRaw = typeof o.image === 'string' ? o.image : o.image?.url || null;
    seen.add(slug);
    return {
      slug,
      kind: 'series',
      title,
      titleEn: null,
      titleJp: null,
      url: absoluteUrl(url),
      image: absoluteUrl(imageRaw),
      rating: parseRating(o.aggregateRating?.ratingValue),
      type: typeof o['@type'] === 'string' ? o['@type'] : null,
      season: null,
      status: null,
      episodesText: null,
      episodeCount: null,
      totalEpisodes: Number(o.numberOfEpisodes) || null,
      completed: null,
      genres: Array.isArray(o.genre) ? o.genre.map((g) => cleanText(String(g))).filter(Boolean) : [],
      synopsis: cleanText(typeof o.description === 'string' ? o.description : '') || null,
      seriesId: null,
      rarity: null,
      seriesTitle: title,
      episodeLabel: null,
      episodeNumber: null,
      sub: null,
    };
  };
  for (const node of parseJsonLd($)) {
    if (node['@type'] !== 'ItemList' || !Array.isArray(node.itemListElement)) continue;
    for (const el of node.itemListElement) {
      const card = toCard(el?.item || el);
      if (card) out.push(card);
    }
  }
  return out;
}

function scopeOf($, root) {
  let scope = root ? $(root) : $('body');
  if (!scope.length) scope = $.root();
  return scope;
}

function normalizeCards($, root) {
  const scope = scopeOf($, root);
  const seen = new Set();
  const out = [];
  cardNodes($, scope).each((_, el) => {
    const card = normalizeCard($, el);
    if (!card || seen.has(card.slug)) return;
    seen.add(card.slug);
    out.push(card);
  });
  if (out.length) return out;

  // Selector utama kosong → coba struktur generik di area yang SAMA
  // (mis. .listupd). Sengaja tidak jatuh ke seluruh halaman: halaman hasil
  // kosong punya sidebar yang link /anime/-nya bisa salah terambil.
  const generic = genericCards($, scope);
  if (generic.length) return generic;
  return cardsFromJsonLd($);
}

function findJsonLd($, type) {
  return parseJsonLd($).find((n) => n['@type'] === type) || null;
}

// Decode script inline data:text/javascript;base64,... yang mengandung pola tertentu
function decodeInlineScripts(html, needle) {
  const out = [];
  for (const m of String(html).matchAll(/data:text\/javascript;base64,([A-Za-z0-9+/=]+)/g)) {
    try {
      const decoded = Buffer.from(m[1], 'base64').toString('utf8');
      if (!needle || decoded.includes(needle)) out.push(decoded);
    } catch { /* abaikan */ }
  }
  return out;
}

// Parse pagination theme animestream:
//  a. .pagination (search, genre, az-lists): nomor halaman + a.next
//     -> totalPages = nomor terbesar, currentPage = .current
//  b. .hpage / a.r ("Selanjutnya") & a.l ("Sebelumnya"): href berisi
//     ?page=N atau /page/N/ -> nextPage/prevPage, totalPages tidak diketahui
function parsePagination($, expectedPage = null) {
  const pageFromHref = (href) => {
    if (!href) return null;
    const h = String(href);
    const q = h.match(/[?&](?:page|paged)=(\d+)/);
    if (q) return Number(q[1]);
    const p = h.match(/\/page\/(\d+)\//);
    if (p) return Number(p[1]);
    return null;
  };

  const nav = $('.pagination').first();
  const numLinks = [];
  const numMap = new Map();
  nav.find('a[href], span.page-numbers, span[aria-current]').each((_, e) => {
    const $e = $(e);
    const text = cleanText($e.text());
    const href = $e.attr('href') || '';
    let n = pageFromHref(href);
    if (!n && /^\d+$/.test(text)) n = Number(text);
    if (n) {
      numLinks.push(n);
      if (!numMap.has(n)) numMap.set(n, href || null);
    }
  });
  const currentFromText = nav.find('.current, [aria-current="page"]').first().text().trim();
  const nextA = nav.find('a.next').first();
  const prevA = nav.find('a.prev').first();

  let currentPage =
    (currentFromText && /^\d+$/.test(currentFromText) && Number(currentFromText)) ||
    (expectedPage ? Number(expectedPage) : null) ||
    null;
  // Bila current tidak ada di teks tapi ada daftar nomor: pakai expectedPage
  let totalPages = numLinks.length ? Math.max(...numLinks) : null;

  if (nav.length) {
    let nextPage = null;
    let prevPage = null;
    if (nextA.length) {
      nextPage = pageFromHref(nextA.attr('href')) || (currentPage && totalPages && currentPage < totalPages ? currentPage + 1 : null);
    } else if (currentPage && totalPages && currentPage < totalPages) {
      nextPage = currentPage + 1;
    }
    if (prevA.length) {
      prevPage = pageFromHref(prevA.attr('href')) || (currentPage && currentPage > 1 ? currentPage - 1 : null);
    } else if (currentPage && currentPage > 1) {
      prevPage = currentPage - 1;
    }
    return {
      currentPage: currentPage || 1,
      totalPages: totalPages || 1,
      totalItems: null,
      hasNextPage: Boolean(nextPage),
      nextPage,
      prevPage,
      nextHref: nextA.attr('href') || null,
    };
  }

  // Pola .hpage / a.r / a.l
  const nextHref = $('.hpage a.r, a.r').first().attr('href') || null;
  const prevHref = $('.hpage a.l, a.l').first().attr('href') || null;
  let nextPage = pageFromHref(nextHref);
  let prevPage = pageFromHref(prevHref);
  if (!currentPage) {
    if (prevPage) currentPage = prevPage + 1;
    else if (nextPage) currentPage = Math.max(1, nextPage - 1);
    else currentPage = 1;
  }
  if (!nextPage && nextHref) nextPage = currentPage + 1;
  if (!prevPage && prevHref) prevPage = Math.max(1, currentPage - 1);

  return {
    currentPage,
    totalPages: null,
    totalItems: null,
    hasNextPage: Boolean(nextPage),
    nextPage,
    prevPage,
    nextHref,
  };
}

// Potong daftar untuk pagination sisi kita (page/perPage 1-based)
function paginate(list, page = 1, perPage = 20) {
  const p = Math.min(100000, Math.max(1, Math.floor(Number(page)) || 1));
  const pp = Math.min(100, Math.max(1, Math.floor(Number(perPage)) || 20));
  const start = (p - 1) * pp;
  const slice = list.slice(start, start + pp);
  return {
    list: slice,
    page: p,
    perPage: pp,
    totalItems: list.length,
    totalPages: Math.max(1, Math.ceil(list.length / pp)),
    hasNextPage: start + pp < list.length,
    nextPage: start + pp < list.length ? p + 1 : null,
    prevPage: p > 1 ? p - 1 : null,
  };
}

module.exports = {
  cleanText,
  parseRating,
  parseEpisodeCount,
  stripLeadingSymbol,
  pickImage,
  normalizeCard,
  normalizeCards,
  parseInfoBox,
  taxonomyLinks,
  parsePagination,
  parseJsonLd,
  findJsonLd,
  decodeInlineScripts,
  paginate,
};
