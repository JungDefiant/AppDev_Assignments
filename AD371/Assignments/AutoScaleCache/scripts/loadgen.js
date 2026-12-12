#!/usr/bin/env node
'use strict';

/**
 * Load generator built on autocannon. Produces a synthetic traffic spike to
 * drive pod CPU utilization past the HPA target (50%).
 *
 * Phases (default "spike" profile):
 *   1. WARMUP  - low concurrency, lets pods settle
 *   2. SPIKE   - high concurrency for an extended window (this triggers scale-out)
 *   3. COOLDOWN- low concurrency again (HPA scales back down after stabilization)
 *
 * Modes (choose which endpoint mix drives the load):
 *   compute - /api/compute?n=<random unique>  -> always cache MISS + heavy CPU (best HPA trigger)
 *   data    - /api/data/<id in 1..20>         -> small working set, shows HIT ratio climbing
 *   mixed   - 75% compute + 25% data
 *
 * Usage:
 *   node scripts/loadgen.js --target http://localhost:3000 --mode compute
 *   npm run loadgen -- --target http://192.168.49.2:30080 --connections 60 --spike 120
 *
 * Env-var equivalents (all optional): TARGET, MODE, CONNECTIONS, WARMUP, SPIKE, COOLDOWN
 */

const autocannon = require('autocannon');

const USAGE = `Usage: node scripts/loadgen.js [options]
  --target <url>       Base URL of the service (default http://localhost:3000)
  --mode <name>        compute | data | mixed   (default compute)
  --connections <num>  Spike-phase concurrency  (default 50)
  --warmup <sec>       Warm-up phase duration   (default 10)
  --spike <sec>        Spike phase duration     (default 90)
  --cooldown <sec>     Cooldown phase duration  (default 15)`;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--target') args.target = argv[++i];
    else if (a === '--mode') args.mode = argv[++i];
    else if (a === '--connections') args.connections = Number(argv[++i]);
    else if (a === '--warmup') args.warmup = Number(argv[++i]);
    else if (a === '--spike') args.spike = Number(argv[++i]);
    else if (a === '--cooldown') args.cooldown = Number(argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log(USAGE);
      process.exit(0);
    }
  }
  return args;
}

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const args = parseArgs(process.argv.slice(2));
const TARGET = args.target || process.env.TARGET || 'http://localhost:3000';
const MODE = (args.mode || process.env.MODE || 'compute').toLowerCase();
const CONNECTIONS = toInt(args.connections ?? process.env.CONNECTIONS, 200);
const WARMUP_S = toInt(args.warmup ?? process.env.WARMUP, 10);
const SPIKE_S = toInt(args.spike ?? process.env.SPIKE, 90);
const COOLDOWN_S = toInt(args.cooldown ?? process.env.COOLDOWN, 15);

if (!['compute', 'data', 'mixed'].includes(MODE)) {
  console.error(`Unknown mode "${MODE}" (expected compute | data | mixed)\n${USAGE}`);
  process.exit(1);
}
if (!/^https?:\/\//.test(TARGET)) {
  console.error(`Invalid target "${TARGET}" (expected http://host:port)\n${USAGE}`);
  process.exit(1);
}

// --------------------------------------------------------- request factory ---
let counter = 0;
const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

/** Returns a fresh path for each request, honoring the selected mode. */
function nextPath() {
  counter++;
  if (MODE === 'data') {
    // Small working set: after warmup nearly every response should be X-Cache: HIT
    return `/api/data/${1 + (counter % 20)}`;
  }
  if (MODE === 'compute') {
    // Random unique n: always a cache MISS and genuinely CPU-heavy
    return `/api/compute?n=${randInt(6000, 14000)}`;
  }
  // mixed: 1 in 4 requests exercises the data endpoint
  return counter % 4 === 0 ? `/api/data/${1 + (counter % 20)}` : `/api/compute?n=${randInt(6000, 14000)}`;
}

// ------------------------------------------------------------------- runner ---
let currentInstance = null;
process.once('SIGINT', () => {
  if (currentInstance) currentInstance.stop();
  process.exit(0);
});

function runPhase(title, durationSeconds, connections) {
  return new Promise((resolve, reject) => {
    console.log(`\n=== PHASE: ${title} (${durationSeconds}s @ ${connections} connections) ===`);
    const instance = autocannon(
      {
        url: TARGET,
        title,
        connections,
        duration: durationSeconds,
        timeout: 30,
        requests: [
          {
            setupRequest: (request) => {
              request.method = 'GET';
              request.path = nextPath();
              return request;
            }
          }
        ]
      },
      (err, result) => {
        if (err) return reject(err);
        const avg = result.requests.average ?? 0;
        const p50 = result.latency.average ?? '?';
        const p975 = result.latency.p97_5 ?? '?';
        console.log(
          `  ${title}: ${result.requests.total} reqs | ${avg.toFixed(1)} req/s avg | ` +
            `p50 ${p50}ms | p97.5 ${p975}ms | errors ${result.errors} | non-2xx ${result.non2xx}`
        );
        resolve(result);
      }
    );
    currentInstance = instance;
    autocannon.track(instance, { renderProgressBar: false, renderResultsTable: false });
  });
}

async function main() {
  console.log('Load generator configuration:');
  console.log(`  target      : ${TARGET}`);
  console.log(`  mode        : ${MODE}`);
  console.log(`  connections : ${CONNECTIONS} (spike phase)`);
  console.log(`  profile     : warmup ${WARMUP_S}s -> spike ${SPIKE_S}s -> cooldown ${COOLDOWN_S}s`);

  const warmup = await runPhase('warmup', WARMUP_S, Math.max(2, Math.round(CONNECTIONS / 10)));
  const spike = await runPhase('spike', SPIKE_S, CONNECTIONS);
  const cooldown = await runPhase('cooldown', COOLDOWN_S, Math.max(2, Math.round(CONNECTIONS / 10)));

  const totalReqs = warmup.requests.total + spike.requests.total + cooldown.requests.total;
  const totalErrors = warmup.errors + spike.errors + cooldown.errors;
  const non2xx = warmup.non2xx + spike.non2xx + cooldown.non2xx;

  console.log('\n=== SUMMARY ===');
  console.log(`  total requests : ${totalReqs}`);
  console.log(`  errors         : ${totalErrors}`);
  console.log(`  non-2xx        : ${non2xx}`);
  console.log('\nWhile this ran, watch scaling with: kubectl get hpa -w');
  process.exit(totalErrors + non2xx > totalReqs * 0.05 ? 1 : 0); // fail if >5% bad responses
}

main().catch((err) => {
  console.error(`load generator failed: ${err.message}`);
  process.exit(1);
});
