const service = require('../services/gtz.service');

// ---------- validasi input ----------
// Semua query divalidasi di sini: string dibersihkan (trim, batas panjang,
// tanpa kontrol/backslash), angka page/per_page harus bilangan bulat dalam
// rentang masuk akal. Input liar -> 400 dengan pesan jelas, bukan 500/scrape.
function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

function cleanString(value, { max = 200, label = 'Parameter' } = {}) {
  if (value == null) return undefined;
  const s = String(value).trim();
  if (!s) return undefined;
  if (s.length > max || /[\u0000-\u001f\u007f\\]/.test(s)) {
    throw badRequest(`${label} tidak valid`);
  }
  return s;
}

function intQuery(req, name, { def = 1, min = 1, max = 100000, label = name } = {}) {
  const raw = req.query[name];
  if (raw == null || String(raw).trim() === '') return def;
  const s = String(raw).trim();
  if (!/^-?\d+$/.test(s)) throw badRequest(`${label} harus bilangan bulat`);
  const n = Number(s);
  if (n < min || n > max) throw badRequest(`${label} harus antara ${min} sampai ${max}`);
  return n;
}

// ?legacy=1 -> data = bagian lama saja (list/sections) untuk client lama.
// Default sekarang mengirim objek scrape penuh (list/sections + field lain).
const opts = (req) => {
  const resolveRaw = cleanString(req.query.resolve, { max: 16, label: 'resolve' });
  let resolve = false;
  if (resolveRaw) {
    const r = resolveRaw.toLowerCase();
    if (!['0', '1', 'active', 'all', 'true', 'false'].includes(r)) {
      throw badRequest('resolve harus salah satu dari: active, all, 1');
    }
    resolve = r === 'all' ? 'all' : r === '1' || r === 'active' || r === 'true' ? 'active' : false;
  }
  const server = cleanString(req.query.server, { max: 64, label: 'server' });
  if (server && !/^[a-z0-9 _-]+$/i.test(server)) throw badRequest('Nama server tidak valid');
  // genre boleh diulang (?genre=action&genre=fantasy) atau dipisah koma.
  const genreRaw = req.query.genre;
  const genre = Array.isArray(genreRaw)
    ? genreRaw.map((g) => cleanString(g, { max: 40, label: 'genre' })).filter(Boolean).join(',')
    : cleanString(genreRaw, { max: 200, label: 'genre' });
  return {
    force: req.query.force === '1',
    perPage: req.query.per_page == null ? undefined : intQuery(req, 'per_page', { def: 20, min: 1, max: 100, label: 'per_page' }),
    genre: genre || undefined,
    server,
    resolve,
    status: cleanString(req.query.status, { max: 20, label: 'status' })?.toLowerCase(),
    type: cleanString(req.query.type, { max: 20, label: 'type' })?.toLowerCase(),
    sub: cleanString(req.query.sub, { max: 10, label: 'sub' })?.toLowerCase(),
    order: cleanString(req.query.order, { max: 20, label: 'order' })?.toLowerCase(),
    period: cleanString(req.query.period, { max: 10, label: 'period' })?.toLowerCase(),
    show: cleanString(req.query.show, { max: 5, label: 'show' }),
  };
};

function send(req, res, data) {
  const meta = {
    source: data.source,
    page: data.page,
    perPage: data.perPage,
    totalItems: data.totalItems,
    totalPages: data.totalPages,
    hasNextPage: data.hasNextPage,
    nextPage: data.nextPage,
    prevPage: data.prevPage,
    scrapedAt: data.scrapedAt,
    cached: data.cached,
  };
  let payload = data;
  if (req.query.legacy === '1') {
    payload = data.sections || data.list || data;
  }
  res.json({ status: true, data: payload, meta });
}

const wrap = (fn) => async (req, res) => {
  try {
    send(req, res, await fn(req));
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
};

const pageOf = (req) => intQuery(req, 'page', { def: 1, min: 1, max: 100000, label: 'page' });

exports.home = wrap((req) => service.home(pageOf(req), opts(req)));
exports.catalog = wrap((req) => service.catalog(pageOf(req), opts(req)));
exports.ongoing = wrap((req) => service.ongoing(pageOf(req), opts(req)));
exports.popular = wrap((req) => service.popular(pageOf(req), opts(req)));
exports.complete = wrap((req) => service.complete(pageOf(req), opts(req)));
exports.schedule = wrap((req) => service.schedule(opts(req)));
exports.upcoming = wrap((req) => service.upcoming(pageOf(req), opts(req)));
exports.azlists = wrap((req) => {
  const o = opts(req);
  return service.azlists({ show: o.show || null, page: pageOf(req), force: o.force });
});
exports.blog = wrap((req) => service.blog(opts(req)));
exports.blogDetail = wrap((req) => {
  const slug = cleanString(req.params.slug || req.query.slug || req.query.url, { max: 500, label: 'Slug blog' });
  if (!slug) throw badRequest('Slug blog wajib diisi');
  return service.blogDetail(slug, opts(req));
});
for (const kind of ['studio', 'cast', 'director']) {
  exports[kind] = wrap((req) => {
    const slug = cleanString(req.params.slug || req.query.slug || req.query.url, { max: 500, label: `Slug ${kind}` });
    if (!slug) throw badRequest(`Slug ${kind} wajib diisi`);
    return service[kind](slug, req.query.page ? pageOf(req) : undefined, opts(req));
  });
}
exports.season = wrap((req) => {
  const slug = cleanString(req.params.slug || req.query.slug || req.query.url, { max: 500, label: 'Slug season' });
  if (!slug) throw badRequest('Slug season wajib diisi');
  return service.season(slug, opts(req));
});

exports.genres = wrap((req) => {
  const sort = cleanString(req.query.sort, { max: 16, label: 'sort' })?.toLowerCase() || null;
  if (sort && !['az', 'popular', 'ongoing'].includes(sort)) {
    throw badRequest('sort harus salah satu dari: az, popular, ongoing');
  }
  return service.genres({ force: req.query.force === '1', sort });
});
exports.genre = wrap((req) => {
  const slug = cleanString(req.params.slug || req.query.slug || req.query.genre || req.query.name, { max: 80, label: 'genre' });
  if (!slug) throw badRequest('Parameter slug, genre, atau name wajib diisi');
  return service.genre(slug, pageOf(req), opts(req));
});

exports.search = wrap((req) => {
  const q = cleanString(req.query.q, { max: 100, label: 'Kata kunci (q)' });
  if (!q) throw badRequest('Query q wajib diisi');
  const o = opts(req);
  return service.search(q, pageOf(req), { force: o.force, perPage: o.perPage });
});

const targetOf = (req) => cleanString(req.query.url || req.query.slug, { max: 500, label: 'Slug/URL' });

exports.detail = wrap((req) => {
  const target = targetOf(req);
  if (!target) throw badRequest('Parameter url atau slug wajib diisi');
  return service.detail(target, opts(req));
});

exports.episode = wrap((req) => {
  const target = targetOf(req);
  if (!target) throw badRequest('Parameter url atau slug wajib diisi');
  return service.episode(target, opts(req));
});
