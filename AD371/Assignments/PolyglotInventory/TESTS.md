# PolyglotInventory — Test Checklist

Manual + scripted verification checklist for the polyglot persistence backend
(normalized **SQLite** relational model vs. denormalized **MongoDB** document
model). Work through each checkbox in order and tick it off only when the
check passes on your machine.

---

## How to run the tests

All commands are run from the project root:

```bash
cd AD371/Assignments/PolyglotInventory
npm install                 # one-time (mongodb driver + mongodb-memory-server)
```

| Purpose | Command |
|---|---|
| Full scripted CRUD + integrity verification (SQL **and** Mongo, PASS/FAIL report, non-zero exit on failure) | `npm run verify` |
| Start the REST API for manual HTTP tests (http://localhost:3000) | `npm start` |
| Start API with auto-reload during development | `npm run dev` |
| Reset the SQL store between runs | delete the `data/inventory.db` file (`data/` is gitignored) |

Requirements: **Node >= 22.5** (`node:sqlite` is built in — no SQL driver to
install). MongoDB is optional for `npm run verify`: if no server is reachable
at `MONGODB_URI` (default `mongodb://localhost:27017`), the script falls back
to an in-process `mongodb-memory-server`. The API server does **not** fall
back — start `mongod`, Docker (`docker run -d -p 27017:27017 mongo:7`), or
point `MONGODB_URI` at Atlas for the `/api/mongo/*` routes.

---

## 1. Relational (SQL) CRUD & Integrity Tests

Parent/child pairs in the schema: `customers 1──N orders 1──N order_items`,
`franchises 1──N products`, `products 1──N order_items`.

Primary command: `npm run verify` (SQL section). Follow along in its output —
the harness prints the actual joined order JSON so you can eyeball it.

- [ ] **1.1 Create & Read (join)** — `npm run verify` → steps *"1. CREATE"* +
  *"2. READ BY ID"* `[sql]`: inserting an order (parent) writes 2
  `order_items` rows (children) in one transaction, and `getOrderById()`
  re-assembles the **complete joined dataset** (customer name, product names,
  franchises, quantities, unit prices, totals) from a single 5-table `JOIN`
  (`orders → customers`, `order_items → products → franchises`). Confirm the
  printed order object contains `customerName` plus 2 fully populated
  `items[]` entries.
- [ ] **1.2 Update** — `npm run verify` → step *"4. UPDATE"* `[sql]`:
  `updateOrderStatus(id, 'shipped')` changes one attribute via a single
  parameterized `UPDATE orders SET status = ? WHERE id = ?`, and the
  immediately following `getOrderById()` read reflects `status: "shipped"`.
- [ ] **1.3 Delete & Cascade / Restrict** — `npm run verify` → steps
  *"5. REFERENTIAL INTEGRITY"* and *"6. DELETE"* `[sql]`:
  - *RESTRICT*: deleting a product still referenced by `order_items` is
    **blocked by the database** (`FOREIGN KEY … ON DELETE RESTRICT` throws).
  - *CASCADE*: `deleteOrder(id)` runs one `DELETE FROM orders`; the
    `order_items` rows vanish automatically via `ON DELETE CASCADE`
    (`countItemsForOrder` returns 0 afterward, and the order is no longer
    readable).
- [ ] **1.4 Negative Constraint Test (orphaned insert)** — the DB itself must
  reject a child row pointing at a non-existent parent FK. Run against a
  throwaway in-memory database that boots the real DDL:

  ```bash
  node --no-warnings --input-type=module -e "import { openSqlDatabase } from './sql/db.js'; const db = openSqlDatabase(':memory:'); try { db.exec(\"INSERT INTO orders (customer_id) VALUES (99999)\"); console.log('FAIL — orphaned insert was accepted'); } catch (err) { console.log('PASS — database rejected the orphan:', err.message); }"
  ```

  Expected: `PASS — database rejected the orphan: FOREIGN KEY constraint failed`
  (SQLite error code `SQLITE_CONSTRAINT_FOREIGNKEY`). Note: through
  the application/API layer this surfaces earlier as a
  `404 customer … not found` — the raw-SQL test above proves the constraint
  is **database-enforced**, not just app-enforced (`PRAGMA foreign_keys = ON`
  is set in `docs/schema.sql` / `sql/db.js`).

---

## 2. NoSQL CRUD & Document Tests

The Mongo model is a denormalized `orders` document with an **embedded
`items[]` array** (product name, franchise, price snapshotted at write time).

Primary command: `npm run verify` (Mongo section — runs automatically, with
in-memory-server fallback).

- [ ] **2.1 Create & Read (single query, no joins)** — `npm run verify` →
  steps *"1. CREATE"* and *"2. READ BY ID"* `[mongo]`: one `insertOne` writes
  the complete document, and `getOrderById()` retrieves the **whole order —
  customer, items, totals — with a single `findOne()`**. No manual
  multi-collection joins/`$lookup` are involved; the printed Mongo document
  must match the SQL order's shape (`customerName`, 2 items, identical total).
- [ ] **2.2 Update (atomic)** — `npm run verify` → step *"4. UPDATE"*
  `[mongo]`: `updateOrderStatus` uses `findOneAndUpdate` with an atomic
  `$set: { status, updatedAt }` on a document field; the subsequent
  `getOrderById` read shows the persisted change. (Embedded-array writes
  follow the same operator pattern — e.g. a `$push` onto `items[]` — as
  documented in `src/repositories/mongoOrderRepository.js` and
  `docs/schema-design.md`.)
- [ ] **2.3 Delete (clean cleanup)** — `npm run verify` → step
  *"6. DELETE"* `[mongo]`: one `deleteOne` removes the document; the
  immediately following read returns `null` and `countItemsForOrder` is 0 —
  the embedded items are gone with the document, leaving no orphaned
  sub-records to clean up. (Contrast demo in step *5*: because Mongo has no
  enforced FK, a referenced *product* can be deleted and the order's embedded
  snapshot still renders history — the denormalization trade-off.)

---

## 3. UI & Responsive Design

- [ ] **N/A — PolyglotInventory is a backend-only JSON REST API**
  (zero-dependency `node:http` server in `src/server.js`); no frontend,
  templates, or static UI exist in this repo. If a frontend is added later,
  test: data tables/forms render cleanly at desktop (≥1024 px) and mobile
  (~375 px) viewports, and forms handle empty inputs and long text strings
  without UI clipping.

---

## 4. Browser Console & Terminal Health

Start the API first: `npm start` (leave it running in one terminal; run the
curl commands from another).

### 4.1 HTTP status codes (DevTools Network tab or `curl -i`)

Open the API in a browser (e.g. http://localhost:3000/api/sql/orders) and
watch the Network tab, or check the status line with
`curl -s -o /dev/null -w "%{http_code}\n" <url>`.

- [ ] **200 OK** — reads/lists: `curl -i http://localhost:3000/health`,
  `curl -i http://localhost:3000/api/sql/orders`,
  `curl -i http://localhost:3000/api/mongo/orders` (requires a reachable
  MongoDB; otherwise this route returns 503 by design).
- [ ] **201 Created** — create an order:
  ```bash
  curl -i -X POST http://localhost:3000/api/sql/orders -H "Content-Type: application/json" \
    -d '{"customerId":1,"items":[{"productId":1,"quantity":2},{"productId":5,"quantity":1}]}'
  ```
  (repeat for `/api/mongo/orders` using ObjectId hex ids from
  `GET /api/mongo/products` and `GET /api/mongo/customers`).
- [ ] **400 Bad Request** — malformed input: invalid JSON body
  (`-d '{not json'`), invalid status value
  (`PATCH …/orders/1 -d '{"status":"warp-speed"}'`), or PATCH without a
  `status` field (`-d '{}'`).
- [ ] **404 Not Found** — missing resources / unknown routes:
  `curl -i http://localhost:3000/api/sql/orders/999999`,
  `curl -i http://localhost:3000/api/sql/products/42`,
  `curl -i http://localhost:3000/nope`.
- [ ] **204 No Content** — delete, then confirm the follow-up GET is 404:
  ```bash
  curl -i -X DELETE http://localhost:3000/api/sql/orders/1
  curl -i http://localhost:3000/api/sql/orders/1   # expect 404
  ```

### 4.2 Terminal / console health

- [ ] **No driver warnings or connection leaks** — during `npm run verify`
  and while exercising `npm start`, the terminal shows the PASS/FAIL lines
  (and Mongo connection log lines like `[mongo] connected: …`) **without**
  Node runtime deprecation/driver warnings and without an unexpected
  `[mongo] connection closed` during operation. The verify harness closes
  every handle in teardown (`sqlDb.close()`, `client.close()`, `mem.stop()`)
  — the process must exit on its own (no hanging handle).
- [ ] **Parameterized queries only** — both repositories use prepared
  statements exclusively (see the `db.prepare(...)` calls in
  `src/repositories/sqlOrderRepository.js` and the driver's filter objects in
  `src/repositories/mongoOrderRepository.js`); no string-concatenated SQL
  exists anywhere in the codebase. Verify by inspection and confirm the
  400/404 error paths above return clean JSON errors (an injection attempt
  such as `-d '{"customerId":"1 OR 1=1","items":[]}'` must be rejected, not
  executed).



