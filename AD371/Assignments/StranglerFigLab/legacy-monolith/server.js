'use strict';

/* =====================================================================
 * AD371 - SERVICE A: the LEGACY MONOLITH (simulated)
 *
 * Everything still lives here: user management and order processing
 * share ONE codebase and ONE shared database. We deliberately expose
 * the classic monolith symptoms so the modernized service can be
 * compared against them:
 *
 *   1. A single shared connection pool: every request queues behind
 *      every other request (simulated as a 380-640 ms delay).
 *   2. A legacy wire format: flat pipe-delimited records inside a
 *      snake_case envelope - no nesting, string decimals,
 *      space-separated timestamps, no line-item detail.
 *   3. A slow release cadence baked into one deployable unit: changing
 *      anything means shipping everything.
 *
 * Routes (behind the gateway):
 *   GET /api/users   - legacy user records (NOT yet migrated)
 *   GET /api/orders  - legacy order records (rollback pin only;
 *                      default traffic is served by Service B)
 *   GET /health      - liveness probe (skips the pool delay)
 * ===================================================================== */

const http = require('http');
const PORT = 3000;
const ENGINE = 'MONOLITH-v4.2.1';

/* The shared database: users, catalog and orders physically live in
 * one store inside the monolith process. No domain owns its own data. */
const sharedLegacyDb = {
  users: [
    ['u_1001', 'Alice Henderson', 'alice.henderson@legacycorp.local', 'ACTIVE',    '2019-01-15'],
    ['u_1002', 'Marcus Webb',     'marcus.webb@legacycorp.local',    'ACTIVE',    '2019-06-02'],
    ['u_1003', 'Priya Raman',     'priya.raman@legacycorp.local',    'SUSPENDED', '2020-02-11'],
    ['u_1004', 'Dana Okafor',     'dana.okafor@legacycorp.local',    'ACTIVE',    '2021-09-30']
  ],
  orders: [
    ['ord_5001', 'u_1001', '2024-03-12 14:22:07', 'SHIPPED',    '144.90', 'USD', 'WH-EAST'],
    ['ord_5002', 'u_1002', '2024-04-02 09:41:53', 'PROCESSING',  '89.50', 'USD', 'WH-WEST'],
    ['ord_5003', 'u_1003', '2024-05-19 18:07:31', 'DELIVERED',  '212.30', 'USD', 'WH-EAST']
  ]
};

/* Every request funnels through the one shared connection pool, so a
 * users query can queue behind an order checkout. 380-640 ms - the
 * dashboard makes the contrast with Service B very visible. */
function sharedPoolDelay() {
  return 380 + Math.floor(Math.random() * 260);
}

function flatten(rows) {
  return rows.map(function (r) { return r.join('|'); }).join(';');
}

function send(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'X-Served-By': 'legacy-monolith',
    'X-Engine-Version': ENGINE
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(function (req, res) {
  const path = req.url.split('?')[0];

  if (path === '/health') {
    return send(res, 200, { service: 'legacy-monolith', engine: ENGINE, status: 'UP' });
  }
  if (req.method !== 'GET') {
    return send(res, 405, { status: 'METHOD_NOT_ALLOWED', engine_version: ENGINE });
  }

  setTimeout(function () {
    if (path === '/api/users') {
      return send(res, 200, {
        status: 'OK',
        engine_version: ENGINE,          /* legacy snake_case envelope */
        schema: 'LEGACY_FLAT_PIPE_v1',   /* flat rows, pipe-delimited   */
        legacy_db: 'shared_rdbms',       /* no domain owns its data      */
        record_count: sharedLegacyDb.users.length,
        record_delimiter: '|',
        row_delimiter: ';',
        users: flatten(sharedLegacyDb.users)
      });
    }

    if (path === '/api/orders') {
      return send(res, 200, {
        status: 'OK',
        engine_version: ENGINE,
        schema: 'LEGACY_FLAT_PIPE_v1',
        legacy_db: 'shared_rdbms',
        record_count: sharedLegacyDb.orders.length,
        record_delimiter: '|',
        row_delimiter: ';',
        /* Legacy symptoms on display: string decimals, space-separated
         * timestamps, warehouse bolted into the record, and no line
         * items or totals breakdown at all. */
        orders: flatten(sharedLegacyDb.orders)
      });
    }

    if (path.indexOf('/api/') === 0) {
      return send(res, 404, {
        status: 'NOT_FOUND',
        engine_version: ENGINE,
        message: 'endpoint not implemented inside the monolith'
      });
    }

    return send(res, 404, { status: 'NOT_FOUND', engine_version: ENGINE });
  }, sharedPoolDelay());
});

server.listen(PORT, function () {
  console.log('[legacy-monolith] ' + ENGINE + ' listening on :' + PORT);
});
