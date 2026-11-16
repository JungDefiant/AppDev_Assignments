/**
 * MongoDB (document) repository — CRUD for orders against the denormalized
 * document model described in docs/schema-design.md.
 *
 * Exposes exactly the same interface as sqlOrderRepository.js.
 *
 * Key contrast with the relational model:
 *   - Reading an order WITH its line items is a SINGLE findOne() on the
 *     orders collection — line items are embedded in the order document,
 *     with product name / franchise / unit price snapshotted at write time.
 *   - Writing an order is a single insertOne (one document).
 *   - No cross-document referential integrity: validity is checked at the
 *     application layer, and the embedded snapshot keeps historical orders
 *     readable even if a product later disappears.
 */
import { ObjectId } from 'mongodb';
import { ORDER_STATUSES, isValidStatus, round2 } from '../domain.js';
import { ValidationError, NotFoundError } from '../errors.js';

/** Accepts ObjectId instances or 24-char hex strings; anything else → null. */
function toObjectId(id) {
  if (id instanceof ObjectId) return id;
  if (typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id)) return new ObjectId(id);
  return null;
}

/**
 * Shapes a stored document for API responses: `_id` becomes `id`, embedded
 * items are passed through as stored.
 */
function present(doc) {
  if (!doc) return null;
  return {
    id: doc._id,
    customerId: doc.customerId,
    customerName: doc.customerName,
    status: doc.status,
    orderDate: doc.orderDate,
    items: doc.items,
    total: doc.total,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Binds a repository to a MongoDB database handle from mongo/db.js.
 * @param {import('mongodb').Db} db
 */
export function createMongoRepository(db) {
  const ordersCol = () => db.collection('orders');
  const productsCol = () => db.collection('products');
  const customersCol = () => db.collection('customers');

  /** Idempotent seed; returns the inserted docs for callers to reference. */
  async function seedIfNeeded(catalog) {
    if ((await productsCol().countDocuments()) === 0) {
      await productsCol().insertMany(
        catalog.products.map((p) => ({
          name: p.name,
          productType: p.productType,
          releaseYear: p.releaseYear,
          price: p.price,
          stockQuantity: p.stockQuantity,
          franchise: p.franchise, // denormalized from the franchise entity
          createdAt: new Date(),
          updatedAt: new Date(),
        }))
      );
      await customersCol().insertMany(
        catalog.customers.map((c) => ({
          fullName: c.fullName,
          email: c.email,
          createdAt: new Date(),
          updatedAt: new Date(),
        }))
      );
    }
    return seedRefs();
  }

  async function seedRefs() {
    const customers = await customersCol()
      .find({}, { projection: { fullName: 1, email: 1 } })
      .sort({ _id: 1 })
      .toArray();
    const products = await productsCol()
      .find({}, { projection: { name: 1, price: 1, productType: 1, franchise: 1 } })
      .sort({ _id: 1 })
      .toArray();
    return { customers, products };
  }

  /**
   * CREATE — resolves customer + products from their collections, snapshots
   * the mutable catalog data into the embedded items[], and inserts ONE
   * complete order document.
   */
  async function createOrder({ customerId, items }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('order must contain at least one item');
    }
    const customerOid = toObjectId(customerId);
    const customer = customerOid ? await customersCol().findOne({ _id: customerOid }) : null;
    if (!customer) throw new NotFoundError(`customer ${customerId} not found`);

    const productOids = items.map((item) => {
      const oid = toObjectId(item.productId);
      if (!oid) throw new ValidationError(`invalid productId: ${item.productId}`);
      return oid;
    });
    const products = await productsCol().find({ _id: { $in: productOids } }).toArray();
    const byId = new Map(products.map((p) => [String(p._id), p]));

    const orderItems = items.map((item) => {
      const product = byId.get(String(toObjectId(item.productId)));
      if (!product) throw new NotFoundError(`product ${item.productId} not found`);
      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new ValidationError(`invalid quantity ${item.quantity} for product ${item.productId}`);
      }
      const unitPrice = product.price; // snapshot at purchase time
      return {
        productId: product._id,
        name: product.name,         // denormalized
        franchise: product.franchise, // denormalized
        productType: product.productType, // denormalized
        quantity,
        unitPrice,
        lineTotal: round2(quantity * unitPrice),
      };
    });

    const now = new Date();
    const result = await ordersCol().insertOne({
      customerId: customer._id,
      customerName: customer.fullName, // denormalized
      status: 'pending',
      orderDate: now,
      items: orderItems, // ← the embedded array
      total: round2(orderItems.reduce((sum, i) => sum + i.lineTotal, 0)),
      createdAt: now,
      updatedAt: now,
    });
    return getOrderById(result.insertedId);
  }

  /** READ — one findOne(): the complete order + embedded items in ONE query. */
  async function getOrderById(id) {
    const oid = toObjectId(id);
    if (!oid) return null;
    return present(await ordersCol().findOne({ _id: oid }));
  }

  /** LIST all orders (items embedded in each document). */
  async function getAllOrders() {
    const docs = await ordersCol().find().sort({ _id: 1 }).toArray();
    return docs.map(present);
  }

  /** UPDATE a single attribute (status) — one atomic in-place update. */
  async function updateOrderStatus(id, status) {
    if (!isValidStatus(status)) {
      throw new ValidationError(`status must be one of: ${ORDER_STATUSES.join(', ')}`);
    }
    const oid = toObjectId(id);
    if (!oid) return null;
    const doc = await ordersCol().findOneAndUpdate(
      { _id: oid },
      { $set: { status, updatedAt: new Date() } },
      { returnDocument: 'after' }
    );
    return present(doc);
  }

  /** DELETE an order — the embedded items go with the document. */
  async function deleteOrder(id) {
    const oid = toObjectId(id);
    if (!oid) return false;
    const result = await ordersCol().deleteOne({ _id: oid });
    return result.deletedCount > 0;
  }

  /**
   * MongoDB has no enforced FK: deleting a product succeeds even when an
   * order references it. The order's embedded snapshot keeps the historical
   * order fully readable — the denormalization trade-off demonstrated live.
   */
  async function deleteProduct(id) {
    const oid = toObjectId(id);
    if (!oid) return false;
    const result = await productsCol().deleteOne({ _id: oid });
    return result.deletedCount > 0;
  }

  /** Embedded items count for an order (0 once the document is gone). */
  async function countItemsForOrder(id) {
    const oid = toObjectId(id);
    if (!oid) return 0;
    const doc = await ordersCol().findOne({ _id: oid }, { projection: { items: 1 } });
    return doc ? doc.items.length : 0;
  }

  async function listProducts() {
    return productsCol().find({}, { projection: { name: 1, price: 1, productType: 1, franchise: 1 } }).sort({ _id: 1 }).toArray();
  }

  async function listCustomers() {
    return customersCol().find({}, { projection: { fullName: 1, email: 1 } }).sort({ _id: 1 }).toArray();
  }

  return {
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
