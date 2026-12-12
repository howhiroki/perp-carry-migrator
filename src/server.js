// Web UI server: static page + /api/rates aggregation proxy.
// Zero dependencies, Node >= 20.
//
//   node src/server.js          -> http://localhost:3000
//   PORT=8080 node src/server.js
//
// /api/rates fetches Jupiter borrow, Phoenix funding, and CoinGecko
// context server-side (keeps COINGECKO_API_KEY out of the browser),
// caches for 60s, and isolates failures per source: one dead API
// degrades its panel, never the page. Stale cache is served with a
// `stale: true` flag when a refresh fails.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { fetchJupiterRates } from './jupiter.js';
import { fetchPhoenixFunding } from './phoenix.js';
import { fetchSpot, fetchPhoenixVenueContext } from './coingecko.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.PORT || 3000;
const CACHE_MS = 60_000;

// Only these files are served. math.js/config.js are shared with the
// browser so the UI runs the exact same math the tests cover.
const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['public/index.html', 'text/html; charset=utf-8'],
  '/src/math.js': ['src/math.js', 'text/javascript; charset=utf-8'],
  '/src/config.js': ['src/config.js', 'text/javascript; charset=utf-8'],
  '/rates-client.js': ['public/rates-client.js', 'text/javascript; charset=utf-8'],
};

let cache = null; // { at, payload }

async function fetchRates() {
  const sources = {
    jupiter: fetchJupiterRates,
    phoenix: fetchPhoenixFunding,
    spot: fetchSpot,
    phoenixVenue: fetchPhoenixVenueContext,
  };
  const settled = await Promise.allSettled(
    Object.entries(sources).map(async ([name, fn]) => [name, await fn()]),
  );
  const payload = { fetchedAt: new Date().toISOString(), stale: false, errors: {} };
  settled.forEach((result, i) => {
    const name = Object.keys(sources)[i];
    if (result.status === 'fulfilled') payload[name] = result.value[1];
    else payload.errors[name] = String(result.reason?.message || result.reason);
  });
  // Phoenix funding history is 168 points/asset; the UI only needs the
  // last 48h for its sparkline. Trim to keep the payload small.
  if (payload.phoenix) {
    for (const s of Object.values(payload.phoenix)) s.history = s.history.slice(-48);
  }
  return payload;
}

async function getRates() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.payload;
  const payload = await fetchRates();
  const anyData = ['jupiter', 'phoenix', 'spot'].some((k) => payload[k]);
  if (anyData) {
    // Keep last-good values for any source that just failed.
    if (cache) {
      for (const k of ['jupiter', 'phoenix', 'spot', 'phoenixVenue']) {
        if (!payload[k] && cache.payload[k]) {
          payload[k] = cache.payload[k];
          payload.stale = true;
        }
      }
    }
    cache = { at: Date.now(), payload };
    return payload;
  }
  if (cache) return { ...cache.payload, stale: true, errors: payload.errors };
  return payload; // nothing at all: page shows per-source errors
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/rates') {
      const payload = await getRates();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
      return;
    }
    const entry = STATIC[url.pathname];
    if (entry) {
      const body = await readFile(join(ROOT, entry[0]));
      res.writeHead(200, { 'Content-Type': entry[1] });
      res.end(body);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(err?.message || err) }));
  }
});

server.listen(PORT, () => {
  console.log(`Perp Carry Migrator: http://localhost:${PORT}`);
  console.log(
    process.env.COINGECKO_API_KEY
      ? 'CoinGecko: Analyst key set (Pro host)'
      : 'CoinGecko: keyless mode (set COINGECKO_API_KEY to use the Analyst key)',
  );
});
