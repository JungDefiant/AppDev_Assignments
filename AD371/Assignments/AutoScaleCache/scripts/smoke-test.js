#!/usr/bin/env node
'use strict';

/**
 * Smoke test: verifies the Cache-Aside behavior end to end.
 *   1. First request for /api/data/42   -> expect X-Cache: MISS (slow)
 *   2. Second request for /api/data/42  -> expect X-Cache: HIT  (fast)
 *   3. Same check for /api/compute?n=20000
 *   4. GET /stats should report hits + misses
 *
 * Usage: npm run smoke   (or: node scripts/smoke-test.js --target http://host:port)
 */

const http = require('node:http');
const https = require('node:https');

const TARGET = (() => {
  const i = process.argv.indexOf('--target');
  return i > -1 ? process.argv[i + 1] : process.env.TARGET || 'http://localhost:3000';
})();

// Plain http request helper (no keep-alive => clean process exit on Windows)
function get(path) {
  return new Promise((resolve, reject) => {
    const client = TARGET.startsWith('https') ? https : http;
    const start = process.hrtime.bigint();
    const req = client.get(`${TARGET}${path}`, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          parsed = { raw: body };
        }
        resolve({
          status: res.statusCode,
          xCache: res.headers['x-cache'],
          ms: Number(process.hrtime.bigint() - start) / 1e6,
          body: parsed
        });
      });
    });
    req.on('error', reject);
  });
}

let failures = 0;
function check(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}  (got: ${actual}, expected: ${expected})`);
  return ok;
}

async function exerciseEndpoint(label, path, expectMissMs, expectHitMs) {
  console.log(`\n--- ${label} ---`);
  const first = await get(path);
  check('first response status is 200', first.status, 200);
  check('first response X-Cache is MISS', first.xCache, 'MISS');
  console.log(`        first response took ${first.ms.toFixed(0)}ms (slow path)`);

  const second = await get(path);
  check('second response status is 200', second.status, 200);
  check('second response X-Cache is HIT', second.xCache, 'HIT');
  console.log(`        second response took ${second.ms.toFixed(0)}ms (cache hit)`);

  check('cache hit was significantly faster', second.ms < first.ms / 2, true);

  if (expectMissMs) check('miss latency in expected slow range', first.ms > expectMissMs, true);
  if (expectHitMs) check('hit latency fast', second.ms < expectHitMs, true);
  return { first, second };
}

// Randomize the keys exercised on each run so the smoke test can be re-run
// immediately (within the 60s TTL) and still observe a genuine MISS.
const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const dataId = randInt(1000, 9999);
const computeN = randInt(15000, 25000);

async function main() {
  console.log(`Smoke testing cache-aside behavior against ${TARGET}`);

  await exerciseEndpoint(`GET /api/data/${dataId}`, `/api/data/${dataId}`, 400, 100);
  await exerciseEndpoint(`GET /api/compute?n=${computeN}`, `/api/compute?n=${computeN}`);

  console.log('\n--- GET /stats ---');
  const stats = await get('/stats');
  console.log(JSON.stringify(stats.body, null, 2));
  check('stats endpoint reports hits', stats.body.cache.hits >= 2, true);
  check('stats endpoint reports misses', stats.body.cache.misses >= 2, true);

  console.log(failures === 0 ? '\nSMOKE TEST PASSED' : `\nSMOKE TEST FAILED (${failures} failed checks)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`smoke test error: ${err.message}`);
  process.exit(1);
});
