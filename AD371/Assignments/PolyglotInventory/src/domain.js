/**
 * Shared domain constants and rules used by BOTH persistence backends.
 * In the relational model these rules are additionally enforced by SQL CHECK
 * constraints; in MongoDB they are enforced at the application layer,
 * which is a classic polyglot-persistence trade-off.
 */

export const ORDER_STATUSES = ['pending', 'paid', 'shipped', 'delivered', 'cancelled'];

export const PRODUCT_TYPES = ['funko_pop', 'action_figure', 'statue', 'trading_card', 'lego_set'];

export function isValidStatus(status) {
  return typeof status === 'string' && ORDER_STATUSES.includes(status);
}

export function round2(value) {
  return Math.round(value * 100) / 100;
}
