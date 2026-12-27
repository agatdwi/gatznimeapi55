const store = new Map();

function cacheGet(key, { allowStale = true } = {}) {
  const hit = store.get(key);
  if (!hit) return null;
  const now = Date.now();
  if (now < hit.expiresAt) return { value: hit.value, fresh: true };
  if (allowStale && now < hit.staleAt) return { value: hit.value, fresh: false };
  store.delete(key);
  return null;
}

function cacheSet(key, value, ttlMs, max = 300) {
  const now = Date.now();
  store.set(key, { value, expiresAt: now + ttlMs, staleAt: now + ttlMs * 3 });
  if (store.size > max) {
    const oldest = [...store.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0];
    if (oldest) store.delete(oldest[0]);
  }
}

function cacheDelete(key) {
  store.delete(key);
}

function cacheClear() {
  store.clear();
}

function cacheStats() {
  return { entries: store.size };
}

module.exports = { cacheGet, cacheSet, cacheDelete, cacheClear, cacheStats };
