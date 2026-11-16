-- ============================================================================
-- AD371 PolyglotInventory — Relational schema (SQLite dialect)
--
-- This file is the single source of truth for the DDL: sql/db.js reads and
-- executes it at startup. PostgreSQL / MySQL translations live in
-- docs/schema-design.md.
--
-- Domain : online store for pop-culture collectibles
-- Shape  : 5 tables normalized to 3NF
--   franchises 1──N products
--   customers  1──N orders
--   orders    1──N order_items N──1 products
-- ============================================================================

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
-- Deleting a franchise cascades to its products.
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

-- Customer orders. Deleting a customer cascades to their order history.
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
    -- A product referenced by historical line items must NOT disappear;
    -- RESTRICT (the default) keeps the audit trail intact.
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

-- Secondary indexes over every foreign key + frequently filtered columns.
CREATE INDEX IF NOT EXISTS idx_products_franchise   ON products(franchise_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer      ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_status        ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order   ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);
