/**
 * Document store connection (official MongoDB driver).
 *
 * Works with a local mongod, a Docker container, or MongoDB Atlas —
 * just set MONGODB_URI in .env (see .env.example).
 */
import { MongoClient } from 'mongodb';

const DEFAULT_URI = 'mongodb://localhost:27017';

export async function connectMongo({
  uri = process.env.MONGODB_URI ?? DEFAULT_URI,
  dbName = process.env.MONGODB_DB ?? 'collectibles_inventory',
  timeoutMs = 3000,
} = {}) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: timeoutMs });
  await client.connect(); // fails fast within timeoutMs if the server is down

  const db = client.db(dbName);

  // Indexes (created idempotently on every boot):
  //  - orders.customerId  → "all orders for a customer" lookups
  //  - orders.status      → operational dashboards / filtering
  //  - products.name      → catalog search aid
  //  - customers.email    → uniqueness at the document-store level
  await db.collection('orders').createIndex({ customerId: 1 });
  await db.collection('orders').createIndex({ status: 1 });
  await db.collection('products').createIndex({ name: 1 });
  await db.collection('customers').createIndex({ email: 1 }, { unique: true });

  return { client, db };
}
