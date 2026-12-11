'use strict';

/* =====================================================================
 * AD371 - SERVICE B: the MODERN MICROSERVICE
 *
 * The Orders domain was EXTRACTED from the monolith (schema v2.0) and
 * the Inventory domain was BUILT HERE from scratch - a brand new
 * capability the monolith never had, enabled by the extraction seam.
 *
 * DATA COEXISTENCE (the important part):
 * During Phase 2 both implementations are alive. This service does NOT
 * read the legacy shared database. In production the orders below
 * would live in this service's own decoupled datastore, kept in sync
 * from the legacy orders table by Debezium change-data-capture over
 * Kafka - NOT by application-level dual writes, which are the classic
 * source of silent divergence between two stores. The seed data in
 * `cdcReplicaStore` stands in for that CDC-fed replica in the
 * prototype. Writes cut over to this service only after parity and
 * CDC-lag checks pass; then the feed is stopped in Phase 3.
 *
 * Routes (behind the gateway):
 *   GET /api/inventory - NEW domain, born post-extraction
 *   GET /api/orders   - migrated domain, schema v2.0 (default route)
 *   GET /health       - liveness probe
 * ===================================================================== */

const http = require('http');
const PORT = 3001;
const SERVICE = 'modern-microservice';

/* Decoupled datastore: this service's OWN persistence, materially
 * identical to the legacy rows (see data-coexistence note above). */
const cdcReplicaStore = {
  orders: [
    {
      orderId: 'ord_5001',
      customerId: 'u_1001',
      status: 'SHIPPED',
      placedAt: '2024-03-12T14:22:07Z',
      currency: 'USD',
      items: [
        { sku: 'SKU-4417', name: 'Steel Ballpoint Pen',  qty: 2, unitPrice: 12.45 },
        { sku: 'SKU-8802', name: 'Leather Notebook A5',   qty: 1, unitPrice: 119.50 }
      ],
      totals: { subtotal: 144.40, tax: 13.00, shipping: 6.50, grandTotal: 163.90 },
      fulfillment: { warehouse: 'WH-EAST', carrier: 'ParcelOne', tracking: '1Z5001AA0192345671' }
    },
    {
      orderId: 'ord_5002',
      customerId: 'u_1002',
      status: 'PROCESSING',
      placedAt: '2024-04-02T09:41:53Z',
      currency: 'USD',
      items: [
        { sku: 'SKU-2231', name: 'Wireless Ergonomic Mouse', qty: 1, unitPrice: 89.50 }
      ],
      totals: { subtotal: 89.50, tax: 8.05, shipping: 0.00, grandTotal: 97.55 },
      fulfillment: { warehouse: 'WH-WEST', carrier: null, tracking: null }
    },
    {
      orderId: 'ord_5003',
      customerId: 'u_1003',
      status: 'DELIVERED',
      placedAt: '2024-05-19T18:07:31Z',
      currency: 'USD',
      items: [
        { sku: 'SKU-4417', name: 'Steel Ballpoint Pen',     qty: 3, unitPrice: 12.45 },
        { sku: 'SKU-5510', name: 'Mechanical Keyboard 87K',  qty: 1, unitPrice: 149.95 },
        { sku: 'SKU-9102', name: 'USB-C 7-in-1 Hub',         qty: 1, unitPrice: 25.00 }
      ],
      totals: { subtotal: 212.30, tax: 19.11, shipping: 9.99, grandTotal: 241.40 },
      fulfillment: { warehouse: 'WH-EAST', carrier: 'ParcelOne', tracking: '1Z5003AA0192348802' }
    }
  ],
  inventory: [
    { sku: 'SKU-4417', name: 'Steel Ballpoint Pen',        warehouse: 'WH-EAST', onHand: 142, reserved: 18, available: 124, reorderThreshold: 40, status: 'IN_STOCK' },
    { sku: 'SKU-8802', name: 'Leather Notebook A5',         warehouse: 'WH-EAST', onHand: 35,  reserved: 12, available: 23,  reorderThreshold: 30, status: 'LOW_STOCK' },
    { sku: 'SKU-5510', name: 'Mechanical Keyboard 87K',     warehouse: 'WH-EAST', onHand: 86,  reserved: 9,  available: 77,  reorderThreshold: 25, status: 'IN_STOCK' },
    { sku: 'SKU-2231', name: 'Wireless Ergonomic Mouse',   warehouse: 'WH-WEST', onHand: 0,   reserved: 0,  available: 0,   reorderThreshold: 15, status: 'BACKORDER' }
  ]
};

function send(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'X-Served-By': SERVICE,
    'X-Schema-Version': '2.0'
  });
  res.end(JSON.stringify(payload));
}

function processTime(t0) {
  return Math.max(1, Date.now() - t0);
}

const server = http.createServer(function (req, res) {
  const path = req.url.split('?')[0];

  if (path === '/health') {
    return send(res, 200, {
      service: SERVICE,
      status: 'UP',
      domains: ['orders (schema 2.0)', 'inventory']
    });
  }
  if (req.method !== 'GET') {
    return send(res, 405, { error: 'METHOD_NOT_ALLOWED', schemaVersion: '2.0' });
  }

  const t0 = Date.now();

  if (path === '/api/orders') {
    return send(res, 200, {
      schemaVersion: '2.0',
      servedBy: SERVICE,
      dataSource: 'decoupled-store (Debezium CDC-fed replica in production)',
      count: cdcReplicaStore.orders.length,
      orders: cdcReplicaStore.orders,
      pagination: { page: 1, perPage: 20, hasMore: false },
      processingTimeMs: processTime(t0)
    });
  }

  if (path === '/api/inventory') {
    return send(res, 200, {
      schemaVersion: '2.0',
      servedBy: SERVICE,
      domain: 'inventory',
      dataSource: 'native to this service (no legacy predecessor)',
      count: cdcReplicaStore.inventory.length,
      inventory: cdcReplicaStore.inventory,
      processingTimeMs: processTime(t0)
    });
  }

  return send(res, 404, {
    error: 'NOT_FOUND',
    schemaVersion: '2.0',
    message: 'route not implemented in the modern service'
  });
});

server.listen(PORT, function () {
  console.log('[' + SERVICE + '] listening on :' + PORT);
});
