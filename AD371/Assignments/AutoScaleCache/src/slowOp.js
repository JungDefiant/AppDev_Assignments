'use strict';

/**
 * Simulated expensive operations. These functions run only on a CACHE MISS,
 * which is exactly what makes the Cache-Aside pattern pay off.
 */

const config = require('./config');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Deterministic CPU burn based on a 32-bit FNV-1a style hash loop.
 * Simulates the CPU cost of post-processing/decrypting DB rows.
 */
function burnCpu(seed, iterations) {
  let h = 0x811c9dc5;
  const s = `${seed}:`;
  for (let i = 0; i < iterations; i++) {
    h ^= s.charCodeAt(i % s.length);
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= i & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function isPrime(candidate) {
  if (candidate < 2) return false;
  if (candidate % 2 === 0) return candidate === 2;
  for (let d = 3; d * d <= candidate; d += 2) {
    if (candidate % d === 0) return false;
  }
  return true;
}

/**
 * Simulates a complex DB query: fixed network/query latency (default 500ms)
 * plus a deterministic slice of CPU work for row post-processing.
 */
async function expensiveDataLookup(id) {
  const startedAt = Date.now();
  await sleep(config.slowOpDelayMs);
  const digest = burnCpu(`row-${id}`, 4_000_000);
  return {
    id,
    source: 'database',
    rowDigest: digest,
    dbQueryMs: config.slowOpDelayMs,
    totalMs: Date.now() - startedAt,
    computedAt: new Date().toISOString()
  };
}

/**
 * Genuinely CPU-heavy computation: find the n-th prime and the sum of all
 * primes up to it. Trial division makes this cost tens to hundreds of ms of
 * real CPU, which is what drives pod CPU utilization up and triggers the HPA.
 */
function heavyCompute(n) {
  const startedAt = Date.now();
  let count = 0;
  let candidate = 1;
  let sumOfPrimes = 0;
  while (count < n) {
    candidate++;
    if (isPrime(candidate)) {
      count++;
      sumOfPrimes += candidate;
    }
  }
  return {
    n,
    nthPrime: candidate,
    sumOfPrimes,
    computeMs: Date.now() - startedAt,
    computedAt: new Date().toISOString()
  };
}

module.exports = { expensiveDataLookup, heavyCompute, burnCpu };
