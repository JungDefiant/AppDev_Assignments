/**
 * Zero-dependency REST API exposing the SAME CRUD operations against BOTH
 * persistence backends. Node's built-in http module only — no Express.
 *
 * Routes ( :db = "sql" | "mongo" ):
 *   GET    /health
 *   GET    /api/:db/products            list catalog products
 *   GET    /api/:db/customers           list customers
 *   POST   /api/:db/orders               create an order (with line items)
 *   GET    /api/:db/orders              list all orders
 *   GET    /api/:db/orders/:id           read one order + items
 *   PATCH  /api/:db/orders/:id           update the status attribute
 *   DELETE /api/:db/orders/:id           delete an order (cascades items)
 *
 * SQL order ids are integers; Mongo order ids are 24-char ObjectId hex
 * strings. Mongo endpoints return 503 if no MongoDB server is reachable.
 */
import { createServer } from 'node:http';
import { openSqlDatabase } from '../sql/db.js';
import { connectMongo } from '../mongo/db.js';
import { createSqlRepository } from './repositories/sqlOrderRepository.js';
import { createMongoRepository } from './repositories/mongoOrderRepository.js';
import { CATALOG } from './data/catalog.js';
import { ValidationError, NotFoundError } from './errors.js';

const PORT = Number(process.env.PORT ?? 3000);

// ---- Boot: always bring up SQL, bring up Mongo best-effort ---------------
const sqlRepo = createSqlRepository(openSqlDatabase());
sqlRepo.seedIfNeeded(CATALOG);

let mongoRepo = null;
try {
  const { client, db } = await connectMongo();
  mongoRepo = createMongoRepository(db);
  await mongoRepo.seedIfNeeded(CATALOG);
  console.log(`[mongo] connected: ${process.env.MONGODB_URI ?? 'mongodb://localhost:27017'} / ${process.env.MONGODB_DB ?? 'collectibles_inventory'}`);
  // Keep the handle alive for the process lifetime.
  client.on('close', () => console.warn('[mongo] connection closed'));
} catch (err) {
  console.warn(`[mongo] unavailable (${err.message}) — /api/mongo/* endpoints will return 503`);
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new ValidationError('request body too large'));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ValidationError('request body must be valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  const json = (status, body) => {
    const payload = body === undefined ? '' : JSON.stringify(body, null, 2);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(payload);
  };

  try {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    const parts = url.pathname.split('/').filter(Boolean);

    if (req.method === 'GET' && url.pathname === '/health') {
      return json(200, { status: 'ok', sql: 'up', mongo: mongoRepo ? 'up' : 'down' });
    }

    if (parts[0] === 'api' && (parts[1] === 'sql' || parts[1] === 'mongo') && parts.length <= 4) {
      const repo = parts[1] === 'sql' ? sqlRepo : mongoRepo;
      if (!repo) {
        return json(503, { error: 'MongoDB is not available. Start mongod (or set MONGODB_URI) and restart.' });
      }
      const resource = parts[2];
      const id = parts[3];

      if (resource === 'products' && req.method === 'GET' && !id) return json(200, await repo.listProducts());
      if (resource === 'customers' && req.method === 'GET' && !id) return json(200, await repo.listCustomers());

      if (resource === 'orders') {
        if (req.method === 'POST' && !id) {
          const body = await readBody(req);
          return json(201, await repo.createOrder(body));
        }
        if (req.method === 'GET' && !id) return json(200, await repo.getAllOrders());
        if (req.method === 'GET' && id) {
          const order = await repo.getOrderById(id);
          return order ? json(200, order) : json(404, { error: `order ${id} not found` });
        }
        if (req.method === 'PATCH' && id) {
          const body = await readBody(req);
          if (body.status === undefined) {
            return json(400, { error: 'PATCH expects {"status": "<pending|paid|shipped|delivered|cancelled>"}' });
          }
          const order = await repo.updateOrderStatus(id, body.status);
          return order ? json(200, order) : json(404, { error: `order ${id} not found` });
        }
        if (req.method === 'DELETE' && id) {
          const ok = await repo.deleteOrder(id);
          if (ok) {
            res.writeHead(204);
            return res.end();
          }
          return json(404, { error: `order ${id} not found` });
        }
      }
    }

    return json(404, { error: 'not found', routes: 'GET /health, /api/{sql|mongo}/{products|customers|orders}[/:id]' });
  } catch (err) {
    if (err instanceof ValidationError) return json(err.status, { error: err.message });
    if (err instanceof NotFoundError) return json(err.status, { error: err.message });
    console.error('[server] unhandled error:', err);
    return json(500, { error: 'internal server error' });
  }
});

server.listen(PORT, () => {
  console.log(`Polyglot Inventory API listening on http://localhost:${PORT}`);
  console.log(`  SQL   (SQLite)   : http://localhost:${PORT}/api/sql/orders`);
  console.log(`  NoSQL (MongoDB)  : http://localhost:${PORT}/api/mongo/orders`);
});
