import { createCustomerPdf } from "./customer-pdf.mjs";
import { isOrderEmail } from "./order-catalogue.mjs";
import { visibleOrderReference } from "./order-reference.mjs";
import { assertNotificationsAllowed } from "./staging-safety.mjs";

// Build the customer copy independently. Staff messages contain contact details
// and optional order notes, which must never be forwarded or copied to customers.
function customerMessage(order) {
  if (!isOrderEmail(order.email)) throw new Error("Invalid receipt recipient.");
  const reference = visibleOrderReference(order);
  const pdf = createCustomerPdf(order);
  const paid = order.paymentState === "paid";
  const amount = "£" + (order.pricing.total / 100).toFixed(2);
  const date = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeZone: "Europe/London",
  }).format(new Date(order.createdAt));
  const kind = paid ? "receipt" : "order summary";
  return {
    to: [order.email],
    subject: `Café Elite ${kind} #${reference}`,
    text: [
      `Thank you for your order. Your PDF ${kind} is attached.`, "",
      `Order #${reference}`,
      `Collection requested for ${date} at ${order.collectionTime} (London time).`,
      "Café Elite, 33 High Street, Leominster HR6 8LZ",
      paid ? `Paid online: ${amount}.` : `Pay on collection: ${amount}. No online payment has been taken.`,
      "", "Please show your order number when you collect.",
      "For help with your order, call 07423 772364.",
    ].join("\n"),
    attachments: [{
      filename: `Cafe-Elite-${paid ? "receipt" : "order"}-${reference}.pdf`,
      content: pdf.toString("base64"),
    }],
  };
}

export function createOrderMailer({ safety, apiKey, from, staffEmail, fetchImpl = fetch }) {
  async function send(message, key) {
    assertNotificationsAllowed(safety);
    if (!apiKey || !from || !message.to[0]) throw new Error("Order email provider is not configured.");
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ from, ...message }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.id) {
      // Keep any provider messages containing recipient data out of the logs.
      throw new Error(`Order email acceptance unconfirmed (HTTP ${response.status}).`);
    }
  }

  return {
    async notify({ subject, text, idempotencyKey }) {
      // Staff delivery keeps its original recipient, format and retry key.
      const message = { to: [staffEmail], subject, text };
      try { await send(message, idempotencyKey); }
      catch { await send(message, idempotencyKey); }
    },
    async sendCustomerReceipt(order) {
      await send(customerMessage(order), `customer-receipt-${order.id}`);
    },
  };
}
