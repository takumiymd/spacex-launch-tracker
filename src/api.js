// Launch Library 2 (The Space Devs) client with a localStorage cache.
//
// The production host (ll.thespacedevs.com) allows only ~15 anonymous
// requests/hour. Two mitigations:
//   1. Responses are cached in localStorage and reused inside the TTL;
//      stale cache is served if every fetch fails.
//   2. lldev.thespacedevs.com — the official development mirror (same API,
//      daily-refreshed data, relaxed rate limits) — is used as a fallback
//      when production is throttled, and used first during local dev so
//      iterating never burns the production quota.

const PROD = 'https://ll.thespacedevs.com/2.2.0';
const MIRROR = 'https://lldev.thespacedevs.com/2.2.0';
const CACHE_KEY = 'slt-cache-v1';
export const CACHE_TTL = 15 * 60 * 1000;

function readCache() {
  try {
    const data = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (!data || !Array.isArray(data.upcoming) || !Array.isArray(data.past)) return null;
    return data;
  } catch {
    return null;
  }
}

function writeCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // Quota errors just mean the next load hits the network again.
  }
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`API responded ${res.status}`);
  return res.json();
}

async function fetchPair(base) {
  const [upcoming, past] = await Promise.all([
    fetchJson(`${base}/launch/upcoming/?search=SpaceX&limit=30&hide_recent_previous=true`),
    fetchJson(`${base}/launch/previous/?search=SpaceX&limit=100`),
  ]);
  return { upcoming: upcoming.results ?? [], past: past.results ?? [] };
}

export async function loadLaunches({ force = false } = {}) {
  const cached = readCache();
  if (!force && cached && Date.now() - cached.ts < CACHE_TTL) {
    return { ...cached, source: 'cache' };
  }

  const hosts = import.meta.env.DEV
    ? [[MIRROR, 'mirror'], [PROD, 'live']]
    : [[PROD, 'live'], [MIRROR, 'mirror']];

  let lastErr;
  for (const [base, source] of hosts) {
    try {
      const pair = await fetchPair(base);
      const data = { ...pair, ts: Date.now() };
      writeCache(data);
      return { ...data, source };
    } catch (err) {
      lastErr = err;
    }
  }

  if (cached) return { ...cached, source: 'stale' };
  throw lastErr;
}
