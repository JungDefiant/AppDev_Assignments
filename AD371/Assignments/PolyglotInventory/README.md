# PolyglotInventory — Polyglot Persistence: SQL vs NoSQL

AD371 assignment. An inventory backend for an online store selling pop-culture collectibles (Funko Pops, action figures, statues, trading cards, LEGO sets), implemented **twice against two different database paradigms** through one shared interface:

| Backend | Engine | Model | Read "order + items" |
|---|---|---|---|
| `sql` | SQLite via Node's built-in `node:sqlite` | 5 normalized tables (3NF) with FKs, `ON DELETE CASCADE` / `RESTRICT`, timestamps, indexes | 1 JOIN query across 5 tables + row grouping |
| `mongo` | MongoDB (official driver) | Denormalized `orders` docs with an **embedded `items[]` array** | **1 `findOne()` — the whole order in a single query** |

Both repositories expose the identical CRUD interface
(`createOrder`, `getOrderById`, `getAllOrders`, `updateOrderStatus`,
`deleteOrder`, …), so every operation can be compared apples-to-apples.

---

## 1) Domain Description & Schemas

**Domain:** an online store selling pop-culture collectibles. Franchises
(Star Wars, Marvel, Dragon Ball, Pokémon, One Piece) stock a catalog of
products (Funko Pops, action figures, statues, trading cards, LEGO sets);
customers place orders, and each order consists of one or more line items.
The parent→child pattern compared across both paradigms is
**Order → Order line items**:

- **Relational (SQL):** `orders` and `order_items` are separate 3NF tables
  linked by a foreign key; reading an order *with* its items takes a JOIN.
- **Document (NoSQL):** line items are an **embedded `items[]` array** inside
  the order document; reading the complete order is **one query**.

Full design rationale — ERD walkthrough, PostgreSQL / MySQL translations of
the DDL, and the SQL-vs-NoSQL trade-off matrix — lives in
[`docs/schema-design.md`](docs/schema-design.md).

### 1.1 Relational (SQL) model — DDL & ER diagram

Single source of truth: [`docs/schema.sql`](docs/schema.sql) (SQLite
dialect). It is read and executed automatically on every open by `sql/db.js`;
`CREATE TABLE IF NOT EXISTS` makes it idempotent. PostgreSQL / MySQL
translations are in `docs/schema-design.md`.

```sql
-- SQLite only enforces foreign keys when this pragma is on.
PRAGMA foreign_keys = ON;

-- Reference data: the fictional universes we stock collectibles for.
-- name is a natural (business) key, so it is UNIQUE.
CREATE TABLE IF NOT EXISTS franchises (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL UNIQUE,
    universe   TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Catalog of collectibles. 3NF: franchise *data* lives only in franchises;
-- products keeps only the foreign key franchise_id.
CREATE TABLE IF NOT EXISTS products (
    id             INTEGER       PRIMARY KEY AUTOINCREMENT,
    franchise_id   INTEGER       NOT NULL,
    name           TEXT          NOT NULL,
    product_type   TEXT          NOT NULL CHECK (product_type IN
                                 ('funko_pop','action_figure','statue','trading_card','lego_set')),
    release_year   INTEGER       CHECK (release_year IS NULL OR release_year BETWEEN 1960 AND 2100),
    price          NUMERIC(10,2) NOT NULL CHECK (price >= 0),
    stock_quantity INTEGER       NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
    created_at     TEXT          NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT          NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (franchise_id) REFERENCES franchises(id) ON DELETE CASCADE
);

-- Shoppers. email is the natural unique identifier.
CREATE TABLE IF NOT EXISTS customers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name  TEXT    NOT NULL,
    email      TEXT    NOT NULL UNIQUE,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Customer orders.
CREATE TABLE IF NOT EXISTS orders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    status      TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN
                            ('pending','paid','shipped','delivered','cancelled')),
    order_date  TEXT    NOT NULL DEFAULT (datetime('now')),
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
);

-- Order line items. unit_price is a *snapshot* of the product price at
-- purchase time (prices change; historical orders must not).
CREATE TABLE IF NOT EXISTS order_items (
    id         INTEGER       PRIMARY KEY AUTOINCREMENT,
    order_id   INTEGER       NOT NULL,
    product_id INTEGER       NOT NULL,
    quantity   INTEGER       NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
    created_at TEXT          NOT NULL DEFAULT (datetime('now')),
    -- An order's line items are part of the order: deleting the order
    -- removes them automatically.
    FOREIGN KEY (order_id)   REFERENCES orders(id)   ON DELETE CASCADE,
    -- A product referenced by historical line items must NOT disappear.
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

-- Secondary indexes over every foreign key + frequently filtered columns.
CREATE INDEX IF NOT EXISTS idx_products_franchise   ON products(franchise_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer      ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_status        ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order   ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);
```

### Entity-relationship diagram

Mermaid source: [`docs/erd.mmd`](docs/erd.mmd) (a rendered snapshot is
committed as [`docs/erd.svg`](docs/erd.svg)); it renders inline below on
GitHub / VS Code:

```mermaid
erDiagram
    FRANCHISES {
        INTEGER id PK
        TEXT name UK "natural business key"
        TEXT universe
        TEXT created_at "UTC timestamp"
        TEXT updated_at "UTC timestamp"
    }

    PRODUCTS {
        INTEGER id PK
        INTEGER franchise_id FK
        TEXT name
        TEXT product_type "CHECK enum: funko_pop, action_figure, statue, trading_card, lego_set"
        INTEGER release_year "CHECK 1960..2100, nullable"
        NUMERIC(10,2) price "CHECK >= 0"
        INTEGER stock_quantity "CHECK >= 0"
        TEXT created_at "UTC timestamp"
        TEXT updated_at "UTC timestamp"
    }

    CUSTOMERS {
        INTEGER id PK
        TEXT full_name
        TEXT email UK "natural business key"
        TEXT created_at "UTC timestamp"
        TEXT updated_at "UTC timestamp"
    }

    ORDERS {
        INTEGER id PK
        INTEGER customer_id FK "ON DELETE CASCADE"
        TEXT status "CHECK enum: pending, paid, shipped, delivered, cancelled"
        TEXT order_date "UTC timestamp"
        TEXT created_at "UTC timestamp"
        TEXT updated_at "UTC timestamp"
    }

    ORDER_ITEMS {
        INTEGER id PK
        INTEGER order_id FK "ON DELETE CASCADE"
        INTEGER product_id FK "ON DELETE RESTRICT"
        INTEGER quantity "CHECK > 0"
        NUMERIC(10,2) unit_price "snapshot of products.price at purchase time"
        TEXT created_at "UTC timestamp"
    }

    FRANCHISES ||--o{ PRODUCTS : "stocks"
    CUSTOMERS ||--o{ ORDERS : "places"
    ORDERS ||--|{ ORDER_ITEMS : "contains"
    PRODUCTS ||--o{ ORDER_ITEMS : "referenced by"
```

### 1.2 NoSQL (MongoDB) model — document structure & sample payload

Only **three** collections — the SQL model's `franchises` table disappears,
because franchise data is denormalized directly into product documents:

```text
customers   { _id, fullName, email, createdAt, updatedAt }
products    { _id, name, productType, releaseYear, price, stockQuantity,
              franchise /* denormalized name */, createdAt, updatedAt }
orders      { _id, customerId, customerName /* denormalized */, status,
              orderDate, items: [ ...embedded line items... ],
              total, createdAt, updatedAt }
```

Sample `orders` document (the embedded `items[]` is the whole point — one
`findOne()` by `_id` returns the complete order, no joins, no client-side
row grouping):

```json
{
  "_id": { "$oid": "6af7a53a4fdbac2783fd5f2e" },
  "customerId": { "$oid": "6af7a53a4fdbac2783fd5f2b" },
  "customerName": "Ada Lovelace",
  "status": "pending",
  "orderDate": { "$date": "2026-11-14T00:03:06.174Z" },
  "items": [
    {
      "productId": { "$oid": "6af7a53a4fdbac2783fd5f24" },
      "name": "Funko Pop! Darth Vader (Glow-in-the-Dark)",
      "franchise": "Star Wars",
      "productType": "funko_pop",
      "quantity": 2,
      "unitPrice": 15.99,
      "lineTotal": 31.98
    },
    {
      "productId": { "$oid": "6af7a53a4fdbac2783fd5f25" },
      "name": "LEGO Star Wars Millennium Falcon 75257",
      "franchise": "Star Wars",
      "productType": "lego_set",
      "quantity": 1,
      "unitPrice": 169.99,
      "lineTotal": 169.99
    }
  ],
  "total": 201.97,
  "createdAt": { "$date": "2026-11-14T00:03:06.174Z" },
  "updatedAt": { "$date": "2026-11-14T00:03:06.174Z" }
}
```

Design notes:

- Mutable catalog data (`name`, `franchise`, `unitPrice`, `lineTotal`) is
  deliberately **snapshotted** at purchase time — a historical order must
  show what the customer actually paid, mirroring the SQL model's
  `order_items.unit_price`. The catalog remains authoritative in `products`.
- `total` is stored (a conscious denormalization): it is written once and
  never recomputed for completed orders.
- Indexes (`mongo/db.js`, created idempotently on every boot):
  `orders.customerId`, `orders.status`, `products.name`, and a **unique**
  index on `customers.email` — the only uniqueness the document store can
  enforce itself.

---

## 2) Prerequisites & Setup Guide

### Requirements

- **Node.js >= 22.5** — the SQL driver is built in via `node:sqlite`;
  nothing to install for the relational side.
- **npm** — ships with Node.
- **MongoDB 6/7** — local `mongod`, Docker, or Atlas.

### Step 1 — Install dependencies

```bash
cd AD371/Assignments/PolyglotInventory
npm install
```

Runtime dependencies: `mongodb` (official driver) only. Dev dependency:
`mongodb-memory-server` (used solely by the verify script's fallback).

### Step 2 — Launch the database instances

- **SQL (SQLite):** nothing to launch — the relational store is an embedded
  file, auto-created at `SQLITE_PATH` (default `./data/inventory.db`; use
  `:memory:` for an ephemeral store). Because the SQL side needs no server,
  this project does not require `docker-compose`; only MongoDB runs
  externally.
- **MongoDB** — pick one:
  - local install: `mongod` listening on port 27017
  - Docker: `docker run -d --name polyglot-mongo -p 27017:27017 mongo:7`
  - MongoDB Atlas: paste the connection string into `MONGODB_URI`

  `npm run verify` automatically falls back to an in-process
  [`mongodb-memory-server`](https://npmjs.com/package/mongodb-memory-server)
  if no MongoDB server is reachable, so it works on a clean machine. The
  API server does **not** fall back — `/api/mongo/*` returns `503` until a
  server is reachable.

### Step 3 — Configure (optional)

```bash
cp .env.example .env   # defaults work with no .env at all
```

| Variable | Default | Meaning |
|---|---|---|
| `SQLITE_PATH` | `./data/inventory.db` | SQLite file (`:memory:` for ephemeral) |
| `MONGODB_URI` | `mongodb://localhost:27017` | mongod / Docker / Atlas URI |
| `MONGODB_DB` | `collectibles_inventory` | database name |
| `PORT` | `3000` | HTTP API port |

`data/` is gitignored — delete it to reset the SQL store.

### Step 4 — Migrations & seeds (automatic)

- **Migrations:** `sql/db.js` reads and executes `docs/schema.sql` on every
  open; `CREATE TABLE IF NOT EXISTS` makes it idempotent, so there is no
  separate migration CLI to run. `mongo/db.js` creates the Mongo indexes
  idempotently at connect time.
- **Seeds:** both stores are seeded with the identical demo catalog from
  `src/data/catalog.js` (5 franchises, 7 products, 3 customers) whenever
  they are found empty.

### Step 5 — Run the CRUD verification harness

```bash
npm run verify
```

Runs Create / Read / List / Update / Delete against **both** databases and
prints a side-by-side PASS/FAIL report (exit code non-zero on any failure).
What it proves:

- **Create** — identical order (2 line items) in both stores; totals
  computed from the same catalog match exactly.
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

### Step 6 — Start the app

```bash
npm start        # REST API on http://localhost:3000
npm run dev      # same, with file-watch / auto-restart
```

`GET http://localhost:3000/health` reports which backends are up.

### REST API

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

### Project structure

```text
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

---

## 3) AI Disclosure & Prompt Appendix

### AI tool(s) used

GLM 5.3 hosted on GreenPT, via Cline

### Exact prompts submitted

<details>

Act as a senior database architect. I am designing a backend feature for an Inventory System for an online store selling pop culture collectables.

I need to implement polyglot persistence to compare relational (SQL) and non-relational (NoSQL) modeling:

    Relational Schema (PostgreSQL/MySQL/SQLite):

   - Create normalized (3NF) tables with primary keys, foreign keys, timestamps, and indexes.

   - Ensure proper referential integrity (e.g., ON DELETE CASCADE).

    NoSQL Schema (MongoDB/Document Store):

   - Design an idiomatic document model for the exact same domain.

   - Optimize for reading a complete project with its associated tasks in a single query (denormalized or embedded array).

    Working Application / CRUD Service (Node.js, Python, or Go):

   - Implement basic CRUD endpoints/methods for both databases:

     * Create a record/document

     * Read by ID and list all records

     * Update an attribute

     * Delete a record

    A minimal frontend or test script to execute and verify these operations against both databases.

Provide the SQL DDL statements, NoSQL schema/JSON structure, database connection logic, and CRUD controller code.

Create the project folder in the AD371\Assignments path.

</details>

### Summary: what the AI produced correctly vs. manual patches

*SQL Referential Integrity: Did the AI define actual foreign key constraints (REFERENCES) or did it just create loose integer/UUID columns without enforcement? Are proper foreign key indexes and cascade rules defined?*

Yes, the AI defined real foreign key constraints connecting products to franchises and orders to customers. Each of the foreign keys are explicitly written with the CASCADE keyword and uses foreign key indices.


*NoSQL Anti-Patterns: Did the AI design the NoSQL database as identical separate collections with relational ObjectId foreign keys requiring multiple round-trip queries, or did it leverage document embedding/denormalization to match application read patterns?*

The AI designed the NoSQL database to utilize denormalization to match the application read patterns. There are no identical collections with foreign keys.


*SQL Injection & Parameterization: Did the AI concatenate raw user strings into SQL queries (e.g., f"SELECT * FROM users WHERE id = '{user_id}'"), or did it use parameterized queries / prepared statements / safe ORM bindings?*

The AI only concatenates raw strings to form parameters for prepared statements using DatabaseSync. The raw strings are not used directly to perform SQL queries.


*ID & Primary Key Generation: Did the AI handle UUID vs. Auto-Incrementing integer IDs safely across distributed boundaries?*

Yes, the AI handled UUID's/auto-incrementing across boundaries. Every SQL schema uses a primary key autoincrement and the MongoDB ObjectIds are generated uniquely for each entry. The IDs are never distributed between the databases. 


---

## 4) QA Test Summary

- [x] 1. Relational (SQL) CRUD & Integrity Tests:
  - [x] Create & Read: Successfully insert a parent and related child record (e.g., Project and Task); verify that relational joins retrieve the complete joined dataset.
  - [x] Update: Update a record attribute and verify data reflects immediately in subsequent reads.
  - [x] Delete & Cascade: Delete a parent record and verify that child records either cascade-delete or restrict deletion according to foreign key rules.
  - [x] Negative Constraint Test: Attempt to insert an orphaned record with an invalid foreign key ID and verify the database rejects the insert with a constraint error.

- [x] 2. NoSQL CRUD & Document Tests:
  - [x] Create & Read: Insert a complete document; verify that retrieving the document requires a single query without manual multi-collection joins.
  - [x] Update: Perform an atomic update on an embedded field or push a new sub-item into an embedded array.
  - [x] Delete: Remove a document and verify clean state cleanup.

- [x] 3. Browser Console & Terminal Health:
  - [x] Terminal/console logs show parameterized queries executing without runtime database driver warnings or connection leaks.
