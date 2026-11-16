# Schema Design — Polyglot Inventory (Pop-Culture Collectibles Store)

One domain, two persistence models. The **parent→child pattern** being
compared is **Order → Order Line Items**:

- **Relational (SQL):** `orders` and `order_items` are separate 3NF tables
  linked by a foreign key; reading an order *with* its items takes a JOIN.
- **Document (MongoDB):** line items are an **embedded `items[]` array**
  inside the order document; reading the complete order is **one query**.

---

## 1. Relational model (executed from `docs/schema.sql`)

### Entity-relationship diagram

Standalone source: [`docs/erd.mmd`](erd.mmd) — renders inline below (GitHub/GitLab/VS Code
Mermaid preview); a rendered snapshot is committed at [`docs/erd.svg`](erd.svg)
(regenerate with any Mermaid renderer, e.g. `npx @mermaid-js/mermaid-cli`).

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

Cardinality notation: `||` = exactly one, `o{` = zero-or-many, `|{` =
one-or-many (an order must contain at least one line item). The four
referential-integrity rules (`CASCADE` / `RESTRICT`) are documented in the
matrix below and annotated on the FK attributes above.

### Why this shape (3NF)

- **No repeating groups, no derived data stored** — `order_items` keeps
  quantity and a *price snapshot* (`unit_price`); `line_total` and order
  `total` are computed on read, never stored.
- **Every non-key attribute depends on the key, the whole key, and nothing
  but the key** — franchise data (name, universe) lives only in `franchises`;
  product data only in `products`; an `order_item` is keyed by its own
  surrogate `id` and references exactly one order and one product.
- **Renaming a franchise or product is ONE `UPDATE`** — every order sees the
  new name immediately because nothing is copied.

### Referential-integrity matrix

| Foreign key | Rule | Rationale |
|---|---|---|
| `products.franchise_id → franchises.id` | `ON DELETE CASCADE` | A franchise's products have no meaning without the franchise. |
| `orders.customer_id → customers.id` | `ON DELETE CASCADE` | GDPR-style purge: deleting a customer removes their order history. |
| `order_items.order_id → orders.id` | `ON DELETE CASCADE` | Line items are part of the order; deleting the order deletes them (verified live, verify step 6). |
| `order_items.product_id → products.id` | `ON DELETE RESTRICT` | Historical orders must stay auditable — a referenced product cannot vanish (verified live, verify step 5). |

### Indexes & timestamps

Secondary indexes over every foreign key (`idx_products_franchise`,
`idx_orders_customer`, `idx_order_items_order`, `idx_order_items_product`)
plus `idx_orders_status` for operational filtering; unique constraints on
the natural business keys `franchises.name` and `customers.email`. Every
table carries `created_at` / `updated_at`.

### PostgreSQL translation

```sql
CREATE TABLE franchises (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name       TEXT           NOT NULL UNIQUE,
    universe   TEXT           NOT NULL,
    created_at TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE products (
    id             BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    franchise_id   BIGINT       NOT NULL REFERENCES franchises(id) ON DELETE CASCADE,
    name           TEXT         NOT NULL,
    product_type   TEXT         NOT NULL CHECK (product_type IN
                    ('funko_pop','action_figure','statue','trading_card','lego_set')),
    release_year   INT          CHECK (release_year BETWEEN 1960 AND 2100),
    price          NUMERIC(10,2) NOT NULL CHECK (price >= 0),
    stock_quantity INT          NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE customers (
    id         BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name  TEXT        NOT NULL,
    email      TEXT        NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE orders (
    id          BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id BIGINT      NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    status      TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN
                ('pending','paid','shipped','delivered','cancelled')),
    order_date  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
    id         BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id   BIGINT        NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id BIGINT        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity   INT           NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
    created_at TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX idx_products_franchise   ON products(franchise_id);
CREATE INDEX idx_orders_customer      ON orders(customer_id);
CREATE INDEX idx_orders_status        ON orders(status);
CREATE INDEX idx_order_items_order    ON order_items(order_id);
CREATE INDEX idx_order_items_product  ON order_items(product_id);
```

### MySQL translation (InnoDB)

```sql
CREATE TABLE franchises (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    name       VARCHAR(160) NOT NULL UNIQUE,
    universe   VARCHAR(160) NOT NULL,
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE products (
    id             BIGINT AUTO_INCREMENT PRIMARY KEY,
    franchise_id   BIGINT        NOT NULL,
    name           VARCHAR(200)  NOT NULL,
    product_type   VARCHAR(20)   NOT NULL,
    release_year   SMALLINT,
    price          DECIMAL(10,2) NOT NULL,
    stock_quantity INT           NOT NULL DEFAULT 0,
    created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_products_franchise FOREIGN KEY (franchise_id)
        REFERENCES franchises(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE customers (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    full_name  VARCHAR(160) NOT NULL,
    email      VARCHAR(255) NOT NULL UNIQUE,
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE orders (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    customer_id BIGINT      NOT NULL,
    status      VARCHAR(12) NOT NULL DEFAULT 'pending',
    order_date  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id)
        REFERENCES customers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE order_items (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_id   BIGINT        NOT NULL,
    product_id BIGINT        NOT NULL,
    quantity   INT           NOT NULL,
    unit_price DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_items_order   FOREIGN KEY (order_id)
        REFERENCES orders(id)   ON DELETE CASCADE,
    CONSTRAINT fk_items_product FOREIGN KEY (product_id)
        REFERENCES products(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE INDEX idx_products_franchise ON products(franchise_id);
CREATE INDEX idx_orders_customer     ON orders(customer_id);
CREATE INDEX idx_orders_status       ON orders(status);
CREATE INDEX idx_order_items_order   ON order_items(order_id);
CREATE INDEX idx_order_items_product ON order_items(product_id);
```

## 2. Document model (MongoDB)

### Collections

Only **three** collections — `franchises` from the SQL model disappears,
because franchise data is denormalized directly into product documents.

```
customers  { _id, fullName, email, createdAt, updatedAt }
products   { _id, name, productType, releaseYear, price, stockQuantity,
             franchise /* denormalized name */, createdAt, updatedAt }
orders     { _id, customerId, customerName /* denormalized */, status,
             orderDate, items: [ ...embedded line items... ],
             total, createdAt, updatedAt }
```

### The order document (embedded `items[]` — the whole point)

```json
{
  "_id": ObjectId("6af7a53a4fdbac2783fd5f2e"),
  "customerId": ObjectId("6af7a53a4fdbac2783fd5f2b"),
  "customerName": "Ada Lovelace",
  "status": "pending",
  "orderDate": ISODate("2026-11-14T00:03:06.174Z"),
  "items": [
    {
      "productId": ObjectId("6af7a53a4fdbac2783fd5f24"),
      "name": "Funko Pop! Darth Vader (Glow-in-the-Dark)",
      "franchise": "Star Wars",
      "productType": "funko_pop",
      "quantity": 2,
      "unitPrice": 15.99,
      "lineTotal": 31.98
    },
    {
      "productId": ObjectId("6af7a53a4fdbac2783fd5f25"),
      "name": "LEGO Star Wars Millennium Falcon 75257",
      "franchise": "Star Wars",
      "productType": "lego_set",
      "quantity": 1,
      "unitPrice": 169.99,
      "lineTotal": 169.99
    }
  ],
  "total": 201.97,
  "createdAt": ISODate("2026-11-14T00:03:06.174Z"),
  "updatedAt": ISODate("2026-11-14T00:03:06.174Z")
}
```

### Why embed instead of reference

The dominant read pattern is *"give me this complete order, items included"*
(order confirmation page, packing slip, customer history). Embedding makes
that **one `findOne()` by `_id`** — no joins, no client-side row grouping,
and the document is atomically consistent (an order and its items are always
written together and can never be orphaned).

The embedded `items[]` deliberately **snapshots** mutable catalog data
(`name`, `franchise`, `unitPrice`, `lineTotal`) at purchase time. Prices and
product names change constantly; a historical order must show what the
customer actually paid — exactly like `order_items.unit_price` in the SQL
model. The catalog remains authoritative in `products`.

`total` is stored here (a denormalization) because it is written once and
never recomputed for completed orders — trading a little write-time work for
read-time simplicity.

Indexes (`mongo/db.js`): `orders.customerId`, `orders.status`,
`products.name`, and a **unique** index on `customers.email` — the only
uniqueness the document store can enforce itself.

## 3. Side-by-side trade-offs

| Aspect | Relational (SQL, 3NF) | Document (MongoDB, embedded) |
|---|---|---|
| Read "order + items" | 1 JOIN across 5 tables + app-side grouping | 1 `findOne()` — single document |
| Create order | Transaction: INSERT order + N INSERTs of items | Single `insertOne` |
| Update order status | 1 `UPDATE ... WHERE id = ?` | 1 `findOneAndUpdate` with `$set` |
| Delete order | 1 `DELETE`; DB cascade-removes `order_items` | 1 `deleteOne`; embedded items go with it |
| Referential integrity | DB-enforced FKs (`CASCADE` / `RESTRICT`) | Application-enforced; no cross-document FKs |
| Rename a product/franchise | One `UPDATE`; all history reflects it | Snapshot in past orders stays as-purchased; new orders carry the new name |
| Delete a referenced product | **Blocked** (`ON DELETE RESTRICT`) | Succeeds; historical orders stay readable via snapshot |
| Validation (`CHECK`s, enums, uniqueness) | Declarative, in the schema | App layer + (only) unique indexes |
| Schema evolution | Migrations (`ALTER TABLE`) | Flexible documents; fields can vary per doc |
| Best fit | Complex multi-entity queries, reporting, strict integrity | Read-heavy aggregate reads, flexible/rapidly evolving shape |

### When to pick which (this domain)

- **SQL** is the natural home for the *catalog side* (products, franchises,
  customers) — prices, stock, and identities change and are queried in many
  ad-hoc ways; integrity matters.
- **MongoDB** shines for the *order side* — an order is an aggregate whose
  parts travel together forever. The single-query read is a genuine
  performance and simplicity win at scale.
- Real systems often use **both** (true polyglot persistence): SQL for the
  system-of-record catalog and financial reporting, Mongo for the read-heavy
  order/checkout pipeline — which is exactly why both models are implemented
  here behind one shared repository interface.
