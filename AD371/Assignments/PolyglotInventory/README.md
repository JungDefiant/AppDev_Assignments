# PolyglotInventory — Polyglot Persistence: SQL vs NoSQL

AD371 assignment. An inventory backend for an online store selling pop-culture
collectibles (Funko Pops, action figures, statues, trading cards, LEGO sets),
implemented **twice against two different database paradigms** through one
shared interface:

| Backend | Engine | Model | Read "order + items" |
|---|---|---|---|
| `sql` | SQLite via Node's built-in `node:sqlite` | 5 normalized tables (3NF) with FKs, `ON DELETE CASCADE` / `RESTRICT`, timestamps, indexes | 1 JOIN query across 5 tables + row grouping |
| `mongo` | MongoDB (official driver) | Denormalized `orders` docs with an **embedded `items[]` array** | **1 `findOne()` — the whole order in a single query** |

Both repositories expose the identical CRUD interface
(`createOrder`, `getOrderById`, `getAllOrders`, `updateOrderStatus`,
`deleteOrder`, …), so every operation can be compared apples-to-apples.

## Quick start

```bash
cd AD371/Assignments/PolyglotInventory
npm install
cp .env.example .env        # optional — defaults work with no .env

npm run verify              # runs CRUD against BOTH databases + PASS/FAIL report
npm start                   # REST API on http://localhost:3000
```

Requirements: Node >= 22.5 (`node:sqlite` is built in — no SQL driver install).

**MongoDB**: the verify script and server use `MONGODB_URI` (default
`mongodb://localhost:27017`). If no MongoDB server is reachable, the verify
script automatically falls back to an in-process
[`mongodb-memory-server`](https://npmjs.com/package/mongodb-memory-server)
(devDependency), so `npm run verify` works on a clean machine. The API server
does not fall back — point `MONGODB_URI` at a local `mongod`, Docker
(`docker run -d -p 27017:27017 mongo:7`), or MongoDB Atlas.

## REST API

`GET /health` reports which backends are up.

| Method | Route | Operation (both `sql` and `mongo`) |
|---|---|---|
| GET | `/api/:db/products` | list catalog products |
| GET | `/api/:db/customers` | list customers |
| POST | `/api/:db/orders` | **Create** an order + line items |
| GET | `/api/:db/orders` | **List** all orders |
| GET | `/api/:db/orders/:id` | **Read** one order + items (SQL: JOIN; Mongo: single doc) |
| PATCH | `/api/:db/orders/:id` | **Update** the `status` attribute |
| DELETE | `/api/:db/orders/:id` | **Delete** order (SQL cascades `order_items`) |

SQL order ids are integers (`1`); Mongo order ids are 24-char ObjectId hex
strings. SQL product/customer ids are integers; Mongo ones are ObjectId hex
strings (grab them from the list endpoints).

```bash
# health
curl http://localhost:3000/health

# --- SQL side ---
curl http://localhost:3000/api/sql/products
curl -X POST http://localhost:3000/api/sql/orders \
  -H "Content-Type: application/json" \
  -d '{"customerId":1,"items":[{"productId":1,"quantity":2},{"productId":5,"quantity":1}]}'
curl http://localhost:3000/api/sql/orders/1
curl -X PATCH http://localhost:3000/api/sql/orders/1 \
  -H "Content-Type: application/json" -d '{"status":"shipped"}'
curl -X DELETE http://localhost:3000/api/sql/orders/1

# --- Mongo side (use ids returned by the list endpoints) ---
curl http://localhost:3000/api/mongo/products
curl -X POST http://localhost:3000/api/mongo/orders \
  -H "Content-Type: application/json" \
  -d '{"customerId":"<customerObjectId>","items":[{"productId":"<productObjectId>","quantity":2}]}'
curl http://localhost:3000/api/mongo/orders/<orderObjectId>
curl -X PATCH http://localhost:3000/api/mongo/orders/<orderObjectId> \
  -H "Content-Type: application/json" -d '{"status":"paid"}'
curl -X DELETE http://localhost:3000/api/mongo/orders/<orderObjectId>
```

## What `npm run verify` proves

- **Create** — identical order (2 line items) in both stores; totals computed
  from the same catalog match exactly.
- **Read by ID** — SQL assembles the order via one 5-table JOIN; Mongo gets
  the identical structure with a single `findOne()` (the embedded-array win).
- **List** — both return all orders with items included.
- **Update** — single-attribute status update persisted in both.
- **Referential integrity** — SQL *blocks* deleting a product referenced by
  order history (`ON DELETE RESTRICT`); Mongo allows the delete, and the
  order's embedded snapshot still renders the historical order — the
  denormalization trade-off demonstrated live.
- **Delete** — SQL removes the order's line items via `ON DELETE CASCADE`;
  Mongo's embedded items vanish with the document.

Exit code is non-zero if any check fails.

## Project structure

```
PolyglotInventory/
├── docs/erd.mmd                     # ERD as Mermaid (renders in VS Code / GitHub)
├── docs/erd.svg                     # rendered snapshot of the ERD
├── docs/schema.sql                  # SQL DDL (executed by sql/db.js at boot)
├── docs/schema-design.md            # design doc: ERD + Postgres/MySQL DDL + Mongo model + trade-offs
├── sql/db.js                        # SQLite connection + DDL bootstrap (node:sqlite)
├── mongo/db.js                      # MongoDB connection + index bootstrap
├── src/
│   ├── domain.js                    # shared statuses/types/rules
│   ├── errors.js                    # ValidationError / NotFoundError
│   ├── data/catalog.js              # identical seed data for both stores
│   ├── server.js                    # zero-dependency HTTP REST API
│   └── repositories/
│       ├── sqlOrderRepository.js    # CRUD — relational model
│       └── mongoOrderRepository.js  # CRUD — document model (same interface)
└── scripts/verify-crud.js           # executable CRUD verification harness
```

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `SQLITE_PATH` | `./data/inventory.db` | SQLite file (`:memory:` for ephemeral) |
| `MONGODB_URI` | `mongodb://localhost:27017` | mongod / Docker / Atlas URI |
| `MONGODB_DB` | `collectibles_inventory` | database name |
| `PORT` | `3000` | HTTP API port |

`data/` is gitignored — delete it to reset the SQL store.

See `docs/schema-design.md` for the full schema rationale (with the ERD in
Mermaid — `docs/erd.mmd`), the PostgreSQL / MySQL translations of the DDL,
and the SQL-vs-NoSQL trade-off analysis.
