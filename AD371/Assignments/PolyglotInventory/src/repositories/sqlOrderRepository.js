/**
 * SQL (relational) repository — CRUD for orders + order_items against the
 * normalized SQLite schema in docs/schema.sql.
 *
 * Exposes exactly the same interface as mongoOrderRepository.js so the two
 * persistence models can be compared apples-to-apples.
 *
 * Key contrast with the document model:
 *   - Reading an order WITH its line items requires a JOIN across five tables
 *     (orders → customers, order_items → products → franchises), then row
 *     grouping in application code.
 *   - Writing an order is a multi-statement transaction across orders +
 *     order_items.
 *   - Referential integrity is enforced by the database itself (FKs).
 */
import { ORDER_STATUSES, isValidStatus, round2 } from '../domain.js';
import { ValidationError, NotFoundError } from '../errors.js';

/**
 * The "read an order together with all of its line items" query.
 * Relational approach: one JOIN across five tables; rows are grouped into
 * order objects in JS afterwards.
 */
const ORDER_WITH_ITEMS_SQL = `
  SELECT
    o.id          AS order_id,
    o.status      AS status,
    o.order_date  AS order_date,
    o.created_at  AS order_created_at,
    o.updated_at  AS order_updated_at,
    c.id          AS customer_id,
    c.full_name   AS customer_name,
    oi.id         AS item_id,
    oi.product_id AS product_id,
    p.name        AS product_name,
    f.name        AS franchise_name,
    oi.quantity   AS quantity,
    oi.unit_price AS unit_price
  FROM orders o
  JOIN customers c         ON c.id = o.customer_id
  LEFT JOIN order_items oi ON oi.order_id = o.id
  LEFT JOIN products p     ON p.id = oi.product_id
  LEFT JOIN franchises f   ON f.id = p.franchise_id
`;

function groupOrderRows(rows) {
  const orders = new Map();
  for (const row of rows) {
    let order = orders.get(row.order_id);
    if (!order) {
      order = {
        id: row.order_id,
        customerId: row.customer_id,
        customerName: row.customer_name,
        status: row.status,
        orderDate: row.order_date,
        createdAt: row.order_created_at,
        updatedAt: row.order_updated_at,
        items: [],
        total: 0,
      };
      orders.set(row.order_id, order);
    }
    if (row.item_id != null) {
      const lineTotal = round2(row.quantity * row.unit_price);
      order.items.push({
        id: row.item_id,
        productId: row.product_id,
        productName: row.product_name,
        franchise: row.franchise_name,
        quantity: row.quantity,
        unitPrice: row.unit_price,
        lineTotal,
      });
      order.total = round2(order.total + lineTotal);
    }
  }
  return [...orders.values()];
}

/**
 * Binds a repository to a node:sqlite DatabaseSync handle.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createSqlRepository(db) {
  // All statements are parameterized — no SQL injection surface.
  const insertFranchise = db.prepare('INSERT INTO franchises (name, universe) VALUES (?, ?)');
  const insertProduct = db.prepare(
    'INSERT INTO products (franchise_id, name, product_type, release_year, price, stock_quantity) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertCustomer = db.prepare('INSERT INTO customers (full_name, email) VALUES (?, ?)');
  const insertOrder = db.prepare('INSERT INTO orders (customer_id) VALUES (?)');
  const insertItem = db.prepare('INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (?, ?, ?, ?)');
  const selectCustomer = db.prepare('SELECT id, full_name FROM customers WHERE id = ?');
  const selectOrderExists = db.prepare('SELECT id FROM orders WHERE id = ?');
  const selectProductWithFranchise = db.prepare(
    `SELECT p.id, p.name, p.price, f.name AS franchise
     FROM products p JOIN franchises f ON f.id = p.franchise_id
     WHERE p.id = ?`
  );
  const selectOrdersById = db.prepare(`${ORDER_WITH_ITEMS_SQL} WHERE o.id = ? ORDER BY o.id, oi.id`);
  const selectAllOrders = db.prepare(`${ORDER_WITH_ITEMS_SQL} ORDER BY o.id, oi.id`);
  const updateOrderStmt = db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?");
  const deleteOrderStmt = db.prepare('DELETE FROM orders WHERE id = ?');
  const deleteProductStmt = db.prepare('DELETE FROM products WHERE id = ?');
  const countFranchises = db.prepare('SELECT COUNT(*) AS n FROM franchises');
  const countItems = db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE order_id = ?');

  /** Idempotent seed; returns the seeded rows for callers to reference. */
  function seedIfNeeded(catalog) {
    if (countFranchises.get().n === 0) {
      db.exec('BEGIN'); // seed atomically — all-or-nothing
      try {
        const franchiseIds = new Map();
        for (const f of catalog.franchises) {
          franchiseIds.set(f.name, Number(insertFranchise.run(f.name, f.universe).lastInsertRowid));
        }
        for (const p of catalog.products) {
          insertProduct.run(
            franchiseIds.get(p.franchise),
            p.name,
            p.productType,
            p.releaseYear,
            p.price,
            p.stockQuantity
          );
        }
        for (const c of catalog.customers) {
          insertCustomer.run(c.fullName, c.email);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
    return seedRefs();
  }

  function seedRefs() {
    const customers = db
      .prepare('SELECT id, full_name, email FROM customers ORDER BY id')
      .all()
      .map((c) => ({ id: c.id, fullName: c.full_name, email: c.email }));
    const products = db
      .prepare(
        `SELECT p.id, p.name, p.price, p.product_type, f.name AS franchise
         FROM products p JOIN franchises f ON f.id = p.franchise_id
         ORDER BY p.id`
      )
      .all()
      .map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        productType: p.product_type,
        franchise: p.franchise,
      }));
    return { customers, products };
  }

  /**
   * CREATE — an order plus its line items, written atomically.
   * unit_price is snapshotted from products at insert time.
   */
  function createOrder({ customerId, items }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('order must contain at least one item');
    }
    const customer = selectCustomer.get(Number(customerId));
    if (!customer) throw new NotFoundError(`customer ${customerId} not found`);

    // Resolve + validate everything BEFORE opening the transaction.
    const resolved = items.map((item) => {
      const productId = Number(item.productId);
      const product = Number.isInteger(productId) ? selectProductWithFranchise.get(productId) : undefined;
      if (!product) throw new NotFoundError(`product ${item.productId} not found`);
      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new ValidationError(`invalid quantity ${item.quantity} for product ${productId}`);
      }
      return { product, quantity };
    });

    db.exec('BEGIN');
    let orderId;
    try {
      orderId = Number(insertOrder.run(Number(customerId)).lastInsertRowid);
      for (const { product, quantity } of resolved) {
        insertItem.run(orderId, product.id, quantity, product.price);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return getOrderById(orderId);
  }

  /** READ one order with its items in a single JOIN query (null if missing). */
  function getOrderById(id) {
    const orderId = Number(id);
    if (!Number.isInteger(orderId)) return null;
    const rows = selectOrdersById.all(orderId);
    return rows.length > 0 ? groupOrderRows(rows)[0] : null;
  }

  /** LIST all orders with their items. */
  function getAllOrders() {
    return groupOrderRows(selectAllOrders.all());
  }

  /** UPDATE a single attribute (status) on an order. */
  function updateOrderStatus(id, status) {
    if (!isValidStatus(status)) {
      throw new ValidationError(`status must be one of: ${ORDER_STATUSES.join(', ')}`);
    }
    const orderId = Number(id);
    if (!Number.isInteger(orderId) || !selectOrderExists.get(orderId)) return null;
    updateOrderStmt.run(status, orderId);
    return getOrderById(orderId);
  }

  /** DELETE an order; order_items rows vanish via ON DELETE CASCADE. */
  function deleteOrder(id) {
    const orderId = Number(id);
    if (!Number.isInteger(orderId) || !selectOrderExists.get(orderId)) return false;
    deleteOrderStmt.run(orderId);
    return true;
  }

  /**
   * Deleting a product still referenced by order_items violates the
   * ON DELETE RESTRICT foreign key — the database throws. Used by the
   * verification harness to prove referential integrity is DB-enforced.
   */
  function deleteProduct(id) {
    const productId = Number(id);
    if (!Number.isInteger(productId)) return false;
    const result = deleteProductStmt.run(productId); // throws on FK RESTRICT
    return result.changes > 0;
  }

  /** Number of order_items rows belonging to an order (cascade proof). */
  function countItemsForOrder(id) {
    return countItems.get(Number(id)).n;
  }

  function listProducts() {
    return seedRefs().products;
  }

  function listCustomers() {
    return seedRefs().customers;
  }

  return {
    db, // exposed for ad-hoc verification queries only
    seedIfNeeded,
    createOrder,
    getOrderById,
    getAllOrders,
    updateOrderStatus,
    deleteOrder,
    deleteProduct,
    countItemsForOrder,
    listProducts,
    listCustomers,
  };
}
