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
  const m = String(raw).match(/(\d+(?:[.]\d+)?)/);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function parseEpisodeCount(raw) {
  if (!raw) return null;
  const m = String(raw).match(/(\d+)\s*(?:episode|eps?|tamatsuki|ep)/i);
  return m ? Number(m[1]) : null;
}

// Buang emoji/simbol di depan teks quick-info, mis. "📺 TV" -> "TV", "⭐ 8.05" -> "8.05"
function stripLeadingSymbol(raw) {
  return cleanText(String(raw || '').replace(/^[^\p{L}\d]+/u, ''));
}

// Ambil {default,en,jp} dari atribut data-title-* pada elemen judul kartu.
function titlesFrom($el) {
  const host =
    $el.is('[data-title-default]') ? $el : $el.find('[data-title-default]').first();
  return {
    default: host.attr('data-title-default') || null,
    en: host.attr('data-title-en') || null,
    jp: host.attr('data-title-jp') || null,
  };
}

// Satu kartu anime. Menangani 4 bentuk kartu yang benar-benar ada di situs:
//  1. article.animeseries .sera a          (home terbaru, popular tabs, rekomendasi)
//  2. a.as-anime-card                        (katalog /anime/, search, sidebar, jadwal)
//  3. a.gacha-card                           (ongoing-list)
//  4. gabungannya untuk jadwal (as-anime-card + elemen .jr-*)
function normalizeCard($, el) {
  const $el = $(el);
  const $a = $el.is('a') ? $el : $el.find('a[href*="/anime/"]').first();
  const href = $a.attr('href') || $el.attr('href') || null;
  const slug = slugFromHref(href);
  if (!slug) return null;

  const img = $a.find('img').first();
  const titles = titlesFrom($a);
  const title =
    titles.default ||
    cleanText($a.find('.as-anime-title, h3, h2.title, .title').first().text()) ||
    cleanText(img.attr('alt') || '') ||
    cleanText($a.attr('title') || '');
  if (!title) return null;

  // Poster: img dulu, fallback ke CSS var --card-bg-image (sidebar popular)
  let image = img.attr('data-src') || img.attr('src') || img.attr('data-lazy-src') || null;
  if (!image) {
    const style = $a.attr('style') || $el.attr('style') || '';
    const m = style.match(/--card-bg-image:\s*url\(['"]?([^'")]+)['"]?\)/);
    if (m) image = m[1];
  }

  const ratingRaw =
    cleanText($a.find('.as-rating, .kotakscore').first().text()) ||
    cleanText($a.find('.skor-angka').first().text()) ||
    cleanText($a.find('.score .value, .anime-card__score .value').first().text());
  const rating = parseRating(ratingRaw);

  const episodesText = cleanText($a.find('.types.episodes').first().text()) || null;
  const epMatch = episodesText && episodesText.match(/(\d+)/);
  const statusBadge = cleanText($a.find('.types.status').first().text()) || null;

  // gacha-card (ongoing): Ep. <span current>9</span> / <span total>?</span>
  const curEp = $a.find('.current-ep').first().text().trim();
  const totEp = $a.find('.total-ep').first().text().trim();

  const genreFromPills = $a
    .find('.as-genres .as-genre-tag, .jr-genre-pill')
    .map((_, e) => cleanText($(e).text()))
    .get()
    .filter(Boolean);
  const genreFromAttr = ($a.attr('data-genres') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const articleClass = $el.attr('class') || $a.closest('article').attr('class') || '';
  const postMatch = articleClass.match(/\bpost-(\d+)\b/);
  const rarity = (($el.attr('class') || '') + ' ' + ($a.attr('class') || '')).match(/rarity-(\d)/);

  return {
    slug,
    title,
    titleEn: titles.en && titles.en !== titles.default ? titles.en : titles.en || null,
    titleJp: titles.jp || null,
    url: absoluteUrl(href),
    image: absoluteUrl(image),
    rating,
    type: stripLeadingSymbol($a.find('.as-type, .jr-type-badge').first().text()) || null,
    season: stripLeadingSymbol($a.find('.as-season').first().text()) || null,
    status: statusBadge,
    episodesText,
    episodeCount: epMatch ? Number(epMatch[1]) : curEp ? Number(curEp) || null : null,
    totalEpisodes: totEp && totEp !== '?' ? Number(totEp) || null : null,
    completed: episodesText ? /tamat/i.test(episodesText) : null,
    genres: genreFromPills.length ? genreFromPills : genreFromAttr,
    synopsis: cleanText($a.find('.as-synopsis').first().text()) || null,
    seriesId: Number($a.attr('data-series-id')) || (postMatch ? Number(postMatch[1]) : null),
    rarity: rarity ? Number(rarity[1]) : null,
  };
}

function scopeOf($, root) {
  let scope = root ? $(root) : $('body');
  // Fragmen AJAX (cheerio mode non-dokumen) tidak punya <body>;
  // artikel langsung berada di root dokumen.
  if (!scope.length || (root === 'body' && !scope.find('.animeseries, a.as-anime-card, a.gacha-card').length)) {
    scope = $.root();
  }
  return scope;
}

// Jalur cadangan generik: anchor /anime/<slug>/ berisi gambar atau judul.
// Dipakai hanya bila selector utama tidak menemukan apa pun (HTML berubah).
function genericCards($, scope) {
  const seen = new Set();
  const out = [];
  scope.find('a[href*="/anime/"]').each((_, el) => {
    const $el = $(el);
    if ($el.closest('nav, header, footer').length) return;
    const hasVisualOrTitle =
      $el.find('img').length > 0 ||
      $el.find('h2, h3, .as-anime-title, .title, [data-title-default]').length > 0 ||
      Boolean($el.attr('data-title-default'));
    if (!hasVisualOrTitle) return;
    const card = normalizeCard($, el);
    if (!card || seen.has(card.slug)) return;
    seen.add(card.slug);
    out.push(card);
  });
  return out;
}

// Jalur cadangan terakhir: JSON-LD ItemList (schema.org).
// Hanya ItemList yang dipakai agar halaman detail (TVSeries) tidak keliru
// terambil sebagai "daftar rekomendasi" saat markup rekomendasi berubah.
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
    const rating = parseRating(o.aggregateRating?.ratingValue);
    const genres = Array.isArray(o.genre) ? o.genre.map((g) => cleanText(String(g))).filter(Boolean)
      : o.genre ? [cleanText(String(o.genre))] : [];
    seen.add(slug);
    return {
      slug,
      title,
      titleEn: null,
      titleJp: null,
      url: absoluteUrl(url),
      image: absoluteUrl(imageRaw),
      rating,
      type: typeof o['@type'] === 'string' ? o['@type'] : null,
      season: null,
      status: null,
      episodesText: null,
      episodeCount: null,
      totalEpisodes: Number(o.numberOfEpisodes) || null,
      completed: null,
      genres,
      synopsis: cleanText(typeof o.description === 'string' ? o.description : '') || null,
      seriesId: null,
      rarity: null,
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

function normalizeCards($, root) {
  const scope = scopeOf($, root);
  const seen = new Set();
  const out = [];
  scope
    .find('.animeseries, a.as-anime-card, a.gacha-card')
    .each((_, el) => {
      const card = normalizeCard($, el);
      if (!card || seen.has(card.slug)) return;
      seen.add(card.slug);
      out.push(card);
    });
  if (out.length) return out;

  // Selector utama kosong → coba struktur generik di area yang sama,
  // lalu (sebagai jalan terakhir) di seluruh halaman.
  const generic = genericCards($, scope);
  if (generic.length) return generic;
  let bodyGeneric = [];
  try {
    bodyGeneric = genericCards($, $('body').length ? $('body') : $.root());
  } catch { /* abaikan */ }
  if (bodyGeneric.length) return bodyGeneric;
  return cardsFromJsonLd($);
}

// post-id dari class article "post-12345" (dipakai LoadMore home)
function postIdsFrom($, root) {
  const scope = scopeOf($, root);
  const ids = [];
  scope.find('.animeseries').each((_, el) => {
    const m = ($(el).attr('class') || '').match(/\bpost-(\d+)\b/);
    if (m) ids.push(Number(m[1]));
  });
  return ids;
}

// Parse <nav class="pagination"> situs ini:
//  - katalog: ul.ka-pg-list  "Halaman 2 dari 195" + link .ka-pg-btn[href*="/page/"]
//  - search:  div.ka-pg-single "Halaman 1 dari 1 · 16 hasil ditampilkan"
function parsePagination($) {
  const nav = $('nav.pagination').first();
  const text = cleanText(nav.text());
  const numLinks = [];
  nav.find('a[href]').each((_, e) => {
    const h = $(e).attr('href') || '';
    const m = h.match(/\/page\/(\d+)\//) || h.match(/[?&]page=(\d+)/) || h.match(/[?&]paged=(\d+)/);
    if (m) numLinks.push({ page: Number(m[1]), href: h });
  });
  const relNext = $('link[rel="next"]').attr('href') || null;

  const textMatch = text.match(/Halaman\s*(\d+)\s*dari\s*(\d+)/i);
  const countMatch = text.match(/(\d+)\s*hasil/i);
  const currentLink = nav.find('.is-current, [aria-current="page"]').first().text().trim();

  let currentPage = textMatch ? Number(textMatch[1]) : Number(currentLink) || null;
  if (!currentPage && numLinks.length) currentPage = 1;
  let totalPages = textMatch ? Number(textMatch[2]) : numLinks.length ? Math.max(...numLinks.map((n) => n.page)) : currentPage || 1;

  let nextPage = null;
  if (numLinks.length && currentPage) {
    const nx = numLinks.filter((n) => n.page === currentPage + 1)[0];
    nextPage = nx ? nx.page : null;
  }
  if (!nextPage && relNext && currentPage) nextPage = currentPage + 1;
  if (!nextPage && currentPage && totalPages && currentPage < totalPages) nextPage = currentPage + 1;

  // Cadangan bila class nav.pagination berubah: cari link /page/n/ di mana pun.
  if (!numLinks.length) {
    $('a[href]').each((_, e) => {
      const h = $(e).attr('href') || '';
      const m = h.match(/\/page\/(\d+)\//) || h.match(/[?&](?:page|paged)=(\d+)/);
      if (m) numLinks.push({ page: Number(m[1]), href: h });
    });
    if (numLinks.length) {
      totalPages = Math.max(...numLinks.map((n) => n.page));
      if (!nextPage && currentPage < totalPages) nextPage = (currentPage || 1) + 1;
    }
  }

  const prevLink = numLinks.filter((n) => currentPage && n.page === currentPage - 1)[0];
  return {
    currentPage: currentPage || 1,
    totalPages: totalPages || 1,
    totalItems: countMatch ? Number(countMatch[1]) : null,
    hasNextPage: Boolean(nextPage),
    nextPage: nextPage || null,
    prevPage: prevLink ? prevLink.page : currentPage && currentPage > 1 ? currentPage - 1 : null,
  };
}

// Semua node JSON-LD (runtime schema.org di @graph)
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
  normalizeCard,
  normalizeCards,
  postIdsFrom,
  parsePagination,
  parseJsonLd,
  findJsonLd,
  decodeInlineScripts,
  paginate,
};
