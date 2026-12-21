import { randomUUID } from "node:crypto";
import { changeOrder } from "./order-store.mjs";

// Only new orders with an email are queued at insert. A Stripe order becomes
// eligible only when the signed webhook has persisted its paid state.
function due(order, time) {
  if (!order.email || order.status === "cancelled") return false;
  const paid = order.type === "paid-online" && order.paymentState === "paid";
  const collection = order.type === "pay-on-collection" && order.paymentState === "pay_on_collection";
  if (!paid && !collection) return false;
  if (order.customerReceiptStatus === "pending") return true;
  // An interrupted send can be retried with the identical provider key.
  return order.customerReceiptStatus === "sending" && time >= order.customerReceiptRetryAt;
}

export function createReceiptQueue({ store, sendCustomerReceipt, now, log }) {
  async function deliver(id) {
    const token = randomUUID();
    try {
      const order = await changeOrder(store, id, current => {
        const time = now().getTime();
        if (!due(current, time)) return null;
        const started = current.customerReceiptStartedAt ?? time;
        const attempts = current.customerReceiptAttempts ?? 0;
        // Resend retains idempotency keys for 24 hours. Stop well before expiry,
        // even if the service was down when a retry was due.
        if (attempts >= 3 || time - started >= 23 * 3600_000) {
          return { customerReceiptStatus: "failed_uncertain", customerReceiptClaim: null };
        }
        return {
          customerReceiptStatus: "sending", customerReceiptClaim: token,
          customerReceiptStartedAt: started, customerReceiptAttempts: attempts + 1,
          customerReceiptRetryAt: time + [60_000, 300_000, 600_000][attempts],
        };
      });
      if (order.customerReceiptClaim !== token) return;
      let status = "sent";
      try { await sendCustomerReceipt(order); }
      catch {
        log("customer_receipt_delivery_uncertain", id);
        if (order.customerReceiptAttempts < 3) return;
        status = "failed_uncertain";
      }
      await changeOrder(store, id, current => current.customerReceiptClaim === token
        ? { customerReceiptStatus: status, customerReceiptClaim: null } : null);
    } catch { log("customer_receipt_state_unavailable", id); }
  }

  return async function drainReceipts(orders) {
    const time = now().getTime();
    for (const order of orders.filter(item => due(item, time)).slice(0, 20)) {
      await deliver(order.id);
    }
  };
}
