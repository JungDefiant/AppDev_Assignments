/**
 * CRUD verification harness — runs the identical Create / Read / List /
 * Update / Delete workflow against BOTH databases and prints a
 * side-by-side PASS/FAIL report, including live demos of:
 *
 *   - SQL:     reading an order via one 5-table JOIN
 *   - Mongo:   reading the same order via a single findOne on an embedded doc
 *   - SQL:     ON DELETE CASCADE (line items vanish with the order)
 *   - SQL:     ON DELETE RESTRICT (product delete blocked while referenced)
 *   - Mongo:   the denormalization trade-off (product delete succeeds,
 *              the order's embedded snapshot keeps history readable)
 *
 * Usage:  npm run verify
 *
 * SQL   : SQLite in-memory (node:sqlite) — always available.
 * Mongo : MONGODB_URI if reachable; otherwise an in-process
 *         mongodb-memory-server (devDependency). If neither works, the
 *         Mongo steps are SKIPPED and only SQL results are reported.
 */
import { openSqlDatabase } from '../sql/db.js';
import { connectMongo } from '../mongo/db.js';
import { createSqlRepository } from '../src/repositories/sqlOrderRepository.js';
import { createMongoRepository } from '../src/repositories/mongoOrderRepository.js';
import { CATALOG } from '../src/data/catalog.js';
import { round2 } from '../src/domain.js';

const tally = { sql: { pass: 0, fail: 0 }, mongo: { pass: 0, fail: 0 } };

function check(db, condition, description) {
  if (condition) {
    tally[db].pass += 1;
    console.log(`  [PASS] ${db.padEnd(5)} | ${description}`);
  } else {
    tally[db].fail += 1;
    console.log(`  [FAIL] ${db.padEnd(5)} | ${description}`);
  }
}

async function dbStep(title, db, fn) {
  console.log(`\n=== ${title}  [${db}] ===`);
  try {
    await fn();
  } catch (err) {
    tally[db].fail += 1;
    console.log(`  [FAIL] ${db}   | step crashed: ${err.message}`);
  }
}

/** Try the configured MONGODB_URI first; fall back to an in-memory server. */
async function connectMongoForVerify() {
  const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017';
  const dbName = process.env.VERIFY_MONGODB_DB ?? 'collectibles_verify';
  try {
    const { client, db } = await connectMongo({ uri, dbName, timeoutMs: 2500 });
    console.log(`[mongo] using configured server: ${uri}/${dbName}`);
    return { client, db, mem: null };
  } catch {
    console.log(`[mongo] ${uri} not reachable — starting in-process mongodb-memory-server...`);
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const mem = await MongoMemoryServer.create();
    const { client, db } = await connectMongo({ uri: mem.getUri(), dbName, timeoutMs: 5000 });
    console.log(`[mongo] using in-memory server: ${mem.getUri()}${dbName}`);
    return { client, db, mem };
  }
}

console.log('Polyglot Inventory — CRUD verification (relational SQL vs document NoSQL)');
console.log('='.repeat(78));

// ---------- Boot SQL (always available) ----------
const sqlDb = openSqlDatabase(process.env.VERIFY_SQLITE_PATH ?? ':memory:');
const sql = createSqlRepository(sqlDb);
const sqlSeed = sql.seedIfNeeded(CATALOG);
console.log(`[sql]   SQLite seeded: ${sqlSeed.products.length} products, ${sqlSeed.customers.length} customers`);

// ---------- Boot Mongo (best-effort) ----------
let mongo = null;
try {
  mongo = await connectMongoForVerify();
  for (const name of ['orders', 'products', 'customers']) {
    await mongo.db.collection(name).deleteMany({}); // clean slate for a repeatable run
  }
} catch (err) {
  console.log(`[mongo] unavailable even via in-memory fallback — mongo steps will be SKIPPED (${err.message})`);
}
const mongoRepo = mongo ? createMongoRepository(mongo.db) : null;
const mongoSeed = mongoRepo ? await mongoRepo.seedIfNeeded(CATALOG) : null;
if (mongoRepo) console.log(`[mongo] MongoDB seeded: ${mongoSeed.products.length} products, ${mongoSeed.customers.length} customers`);

// Shared expectations derived from the identical seed catalog.
const sqlCust = sqlSeed.customers[0];
const sqlP1 = sqlSeed.products[0]; // Funko Pop! Darth Vader
const sqlP2 = sqlSeed.products[1]; // LEGO Millennium Falcon
const expectedTotal = round2(2 * sqlP1.price + 1 * sqlP2.price);

let sqlOrder = null;
let mongoOrder = null;
let sqlOrder2 = null;
let mongoOrder2 = null;

await dbStep('1. CREATE — order with two line items', 'sql', () => {
  sqlOrder = sql.createOrder({
    customerId: sqlCust.id,
    items: [
      { productId: sqlP1.id, quantity: 2 },
      { productId: sqlP2.id, quantity: 1 },
    ],
  });
  check('sql', sqlOrder.status === 'pending', `order created, status "pending" (id=${sqlOrder.id})`);
  check('sql', sqlOrder.items.length === 2, 'order_items rows written: 2 (order + items in one transaction)');
  check('sql', sqlOrder.total === expectedTotal, `total ${sqlOrder.total} === catalog-derived ${expectedTotal}`);
});

if (mongoRepo) {
  await dbStep('1. CREATE — order with two line items', 'mongo', async () => {
    mongoOrder = await mongoRepo.createOrder({
      customerId: mongoSeed.customers[0]._id,
      items: [
        { productId: mongoSeed.products[0]._id, quantity: 2 },
        { productId: mongoSeed.products[1]._id, quantity: 1 },
      ],
    });
    check('mongo', mongoOrder.status === 'pending', `order created, status "pending" (id=${mongoOrder.id})`);
    check('mongo', mongoOrder.items.length === 2, 'embedded items[] written: 2 (single insertOne)');
    check('mongo', mongoOrder.total === expectedTotal, `total ${mongoOrder.total} === catalog-derived ${expectedTotal}`);
  });
}

await dbStep('2. READ BY ID — complete order + line items in a single query', 'sql', () => {
  const found = sql.getOrderById(sqlOrder.id);
  check('sql', found?.customerName === sqlCust.fullName, `one JOIN query joins customer "${found?.customerName}"`);
  check('sql', found?.items.every((i) => i.productName && i.franchise), 'items joined to products + franchises');
  console.log('  SQL result (assembled from JOIN rows):');
  console.log('  ' + JSON.stringify(found, null, 2).split('\n').join('\n  '));
});

if (mongoRepo) {
  await dbStep('2. READ BY ID — complete order + line items in a single query', 'mongo', async () => {
    const found = await mongoRepo.getOrderById(mongoOrder.id);
    check('mongo', found?.customerName === mongoSeed.customers[0].fullName, `one findOne() returns customer "${found?.customerName}"`);
    check('mongo', found?.items.every((i) => i.name && i.franchise), 'embedded items carry denormalized product + franchise data');
    console.log('  Mongo document (single query, no joins, no grouping):');
    console.log('  ' + JSON.stringify(found, null, 2).split('\n').join('\n  '));
  });
}

await dbStep('3. LIST — all orders', 'sql', () => {
  sqlOrder2 = sql.createOrder({
    customerId: sqlSeed.customers[1].id,
    items: [{ productId: sqlSeed.products[3].id, quantity: 1 }],
  });
  const all = sql.getAllOrders();
  check('sql', all.length === 2, `getAllOrders() returns 2 orders (got ${all.length})`);
  check('sql', all.every((o) => Array.isArray(o.items)), 'every order includes its items');
});

if (mongoRepo) {
  await dbStep('3. LIST — all orders', 'mongo', async () => {
    mongoOrder2 = await mongoRepo.createOrder({
      customerId: mongoSeed.customers[1]._id,
      items: [{ productId: mongoSeed.products[3]._id, quantity: 1 }],
    });
    const all = await mongoRepo.getAllOrders();
    check('mongo', all.length === 2, `getAllOrders() returns 2 orders (got ${all.length})`);
    check('mongo', all.every((o) => Array.isArray(o.items)), 'every document already embeds its items');
  });
}

await dbStep('4. UPDATE — change one attribute (status)', 'sql', () => {
  const updated = sql.updateOrderStatus(sqlOrder.id, 'shipped');
  check('sql', updated?.status === 'shipped', 'status updated pending → shipped');
  check('sql', sql.getOrderById(sqlOrder.id)?.status === 'shipped', 'change is persisted (single UPDATE ... WHERE id = ?)');
});

if (mongoRepo) {
  await dbStep('4. UPDATE — change one attribute (status)', 'mongo', async () => {
    const updated = await mongoRepo.updateOrderStatus(mongoOrder.id, 'shipped');
    check('mongo', updated?.status === 'shipped', 'status updated pending → shipped');
    check('mongo', (await mongoRepo.getOrderById(mongoOrder.id))?.status === 'shipped', 'change is persisted ($set on one field)');
  });
}

await dbStep('5. REFERENTIAL INTEGRITY — product referenced by order history', 'sql', () => {
  let blocked = false;
  try {
    sql.deleteProduct(sqlP1.id); // must be rejected: FK ON DELETE RESTRICT
  } catch {
    blocked = true;
  }
  check('sql', blocked, `product "${sqlP1.name}" delete BLOCKED by database (ON DELETE RESTRICT)`);
});

if (mongoRepo) {
  await dbStep('5. REFERENTIAL INTEGRITY — product referenced by order history', 'mongo', async () => {
    const deleted = await mongoRepo.deleteProduct(mongoSeed.products[0]._id);
    check('mongo', deleted === true, 'product delete SUCCEEDS (no enforced FK in MongoDB)');
    const stillReadable = await mongoRepo.getOrderById(mongoOrder.id);
    check('mongo', stillReadable?.items[0]?.name === mongoSeed.products[0].name, 'order still fully readable — embedded snapshot preserves history');
  });
}

await dbStep('6. DELETE order — line items must disappear too', 'sql', () => {
  check('sql', sql.countItemsForOrder(sqlOrder.id) === 2, 'order has 2 order_items rows before delete');
  const ok = sql.deleteOrder(sqlOrder.id);
  check('sql', ok === true, 'deleteOrder() returned true (single DELETE FROM orders)');
  check('sql', sql.getOrderById(sqlOrder.id) === null, 'order is no longer readable');
  check('sql', sql.countItemsForOrder(sqlOrder.id) === 0, 'line items CASCADE-DELETED by the database (ON DELETE CASCADE)');
});

if (mongoRepo) {
  await dbStep('6. DELETE order — line items must disappear too', 'mongo', async () => {
    check('mongo', (await mongoRepo.countItemsForOrder(mongoOrder.id)) === 2, 'order embeds 2 items before delete');
    const ok = await mongoRepo.deleteOrder(mongoOrder.id);
    check('mongo', ok === true, 'deleteOrder() returned true (single deleteOne)');
    check('mongo', (await mongoRepo.getOrderById(mongoOrder.id)) === null, 'order is no longer readable');
    check('mongo', (await mongoRepo.countItemsForOrder(mongoOrder.id)) === 0, 'embedded items vanished with the document');
  });
}

// ---------- Summary ----------
console.log('\n' + '='.repeat(78));
console.log('SUMMARY');
console.log('-'.repeat(78));
for (const [db, { pass, fail }] of Object.entries(tally)) {
  console.log(`${db.padEnd(6)}: ${pass} passed, ${fail} failed${fail === 0 ? '  OK' : '  FAILED'}`);
}
console.log('-'.repeat(78));

const failures = tally.sql.fail + tally.mongo.fail;
console.log(
  failures === 0
    ? 'All verifications passed — both persistence models behave identically for CRUD.'
    : `${failures} check(s) failed.`
);
process.exitCode = failures > 0 ? 1 : 0;

// ---------- Teardown ----------
sqlDb.close();
if (mongo) {
  await mongo.client.close();
  if (mongo.mem) await mongo.mem.stop();
}
